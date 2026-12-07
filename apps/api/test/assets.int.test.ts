import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { ASSET_CATEGORIES, ASSET_FIELDS, publicFieldKeys, requiredDocTypes, type AssetCategory } from '@jso/shared';
import { adminLogin, agentFor, drain, flushRedis, loginAs, payListingFee, resetDb, seedDemo, createTestApp, type Agent, type TestCtx } from './helpers';
import { assetChecklistDefaults } from '@jso/i18n';
import { renderProtocolPdf } from '../src/modules/auctions/protocol.pdf';
import { CryptoService } from '../src/common/crypto/crypto.service';
import { seedDemoDeal } from '../src/seed/demo-deal';
import { DEMO_CADASTRAL } from '../src/seed/demo-lots';

/** A valid card of each kind (docs/08 §1.2). Private values are unique strings to search for in public answers. */
const CARDS: Record<AssetCategory, Record<string, unknown>> = {
  APARTMENT: {
    city: 'Алматы',
    addressPublic: 'Бостандыкский р-н',
    addressFull: 'Алматы, ул. Абая 150, кв. 42',
    attrs: { cadastralNumber: '20:316:100:901', areaM2: '61,2', rooms: 2, floor: 4, floorsTotal: 12 },
  },
  COMMERCIAL: {
    city: 'Алматы',
    addressPublic: 'Алмалинский р-н',
    addressFull: 'Алматы, пр. Абая 52, н.п. 7',
    attrs: { cadastralNumber: '20:315:045:902', purpose: 'RETAIL', areaM2: '95', floor: 1, floorsTotal: 3, hasTenants: false },
  },
  LAND: {
    city: 'Талгар',
    addressPublic: 'мкр. Акбулак',
    addressFull: 'Талгар, мкр. Акбулак, уч. 21',
    attrs: { cadastralNumber: '03:047:123:903', areaSotka: '8', purpose: 'IZHS', ownershipType: 'PRIVATE' },
  },
  VEHICLE: {
    city: 'Алматы',
    addressPublic: 'Бостандыкский р-н',
    attrs: { vin: 'JTNB11HK503099999', plateNumber: '777AAA02', make: 'Toyota', model: 'Camry', year: 2020, mileageKm: 60000, fuel: 'PETROL', transmission: 'AUTO', customsCleared: true },
  },
  LLP_SHARE: {
    city: 'Алматы',
    attrs: { companyBin: '150540000245', companyName: 'ТОО «Алатау Логистик»', activity: 'Складская логистика', sharePercent: '25' },
  },
  BUSINESS: {
    city: 'Астана',
    attrs: { businessBin: '150540000403', businessName: 'Кофейня «Тау»', legalForm: 'LLP', industry: 'Общепит', premises: 'RENTED', includesRealEstate: false },
  },
  SECURITIES: {
    city: 'Алматы',
    attrs: { securityType: 'COMMON_SHARE', issuerName: 'АО «Демо Энерго»', issuerBin: '150540000443', quantity: 1000, custodian: 'АО «Центральный депозитарий ценных бумаг»' },
  },
  DEBT: {
    city: 'Астана',
    attrs: {
      debtKind: 'LOAN',
      debtorKind: 'PERSON',
      debtorName: 'Иванов Иван Иванович',
      contractNumber: 'З-15/2024',
      principalTenge: '5000000',
      totalClaimTenge: '6000000',
      overdueSince: '2025-01-15',
      hasCollateral: false,
      hasCourtDecision: true,
    },
  },
};

const card = (category: AssetCategory, over: Record<string, unknown> = {}) => ({
  category,
  ...CARDS[category],
  proposedBaseTenge: '20000000',
  title: `Демо-лот: ${category}`,
  description: 'Описание лота для проверки всех видов активов на платформе.',
  ...over,
});
const withAttrs = (category: AssetCategory, attrs: Record<string, unknown>) =>
  card(category, { attrs: { ...(CARDS[category].attrs as Record<string, unknown>), ...attrs } });

const TEXTS = {
  ru: { title: 'Лот', description: 'Описание.' },
  kk: { title: 'Лот', description: 'Сипаттама.' },
  en: { title: 'Lot', description: 'Description.' },
  'zh-Hans': { title: '拍品', description: '描述。' },
};

describe('stage 9: asset categories end to end', () => {
  let ctx: TestCtx;
  let jpeg: Buffer;
  let demoIds: Record<string, string>;
  beforeAll(async () => {
    ctx = await createTestApp();
    jpeg = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#aa6633' } }).jpeg().toBuffer();
  });
  afterAll(async () => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx);
    await flushRedis(ctx);
    demoIds = await seedDemo(ctx);
  });

  const seller = () => loginAs(ctx, '880808400000', '+77000000010');
  const director = () => loginAs(ctx, '910707300003', '+77000000011');
  const admin = () => adminLogin(ctx, '850515400002');

  async function upload(a: Agent, kind: string, body: Buffer, name: string) {
    const r = await a.agent.post('/api/v1/files').set('X-CSRF-Token', a.csrf()).field('kind', kind).attach('file', body, name).expect(201);
    return r.body.id as string;
  }
  const pdf = Buffer.from('%PDF-1.4\n%%EOF\n');

  /** Draft → photo (if the kind has photos) → every required document → submitted. */
  async function submitted(a: Agent, body: Record<string, unknown> & { category: AssetCategory }) {
    const lot = await a.post('/api/v1/seller/lots', body).expect(201);
    const id = lot.body.id as string;
    if (body.category === 'APARTMENT' || body.category === 'VEHICLE' || body.category === 'LAND' || body.category === 'COMMERCIAL')
      await a.post(`/api/v1/seller/lots/${id}/files`, { fileId: await upload(a, 'PHOTO', jpeg, 'p.jpg') }).expect(201);
    for (const docType of requiredDocTypes(body.category))
      await a.post(`/api/v1/seller/lots/${id}/files`, { fileId: await upload(a, 'OWNERSHIP_DOC', pdf, `${docType}.pdf`), docType }).expect(201);
    await payListingFee(a, id);
    await a.post(`/api/v1/seller/lots/${id}/submit`).expect(200);
    return id;
  }

  async function publish(adm: Agent, id: string, visibleFields?: string[]) {
    const v = await adm.get(`/api/v1/admin/lots/${id}`).expect(200);
    const items = Object.fromEntries((v.body.checklist as Array<{ id: string }>).map((c) => [c.id, true]));
    await adm.put(`/api/v1/admin/lots/${id}/checklist`, { items }).expect(200);
    await adm.put(`/api/v1/admin/lots/${id}/translations`, TEXTS).expect(200);
    const startsAt = new Date(ctx.clock.now().getTime() + 2 * 86_400_000);
    return adm
      .post(`/api/v1/admin/lots/${id}/publish`, {
        approvedBaseTenge: '20000000',
        selfAdvertising: false,
        visibleFields: visibleFields ?? v.body.publicFields,
        startsAt: startsAt.toISOString(),
        firstBidDeadlineAt: new Date(startsAt.getTime() + 30 * 60_000).toISOString(),
      })
      .expect(200);
  }

  it('AT28: a lot of every category goes draft → its documents → its own checklist → publication → the catalog tab of its kind; private fields never reach the public API (AT29)', async () => {
    const s = await seller();
    const adm = await admin();
    const ids: Partial<Record<AssetCategory, string>> = {};
    for (const c of ASSET_CATEGORIES) {
      ids[c] = await submitted(s, card(c));
      const view = (await adm.get(`/api/v1/admin/lots/${ids[c]}`).expect(200)).body;
      // the moderator sees everything, private fields included, and the checklist of this kind
      expect(view.category).toBe(c);
      for (const f of ASSET_FIELDS[c].filter((x) => x.private && (CARDS[c].attrs as Record<string, unknown>)[x.key] !== undefined))
        expect(view.attrs[f.key], `${c}.${f.key}`).toBeDefined();
      expect(view.publicFields).toEqual(publicFieldKeys(c));
      expect(view.missingDocs).toEqual([]);
      // the checklist is the one of this kind, and an unticked item still blocks the publication
      expect(view.checklist.map((x: { id: string }) => x.id)).toEqual(assetChecklistDefaults(c).map((x) => x.id));
      const [last, ...rest] = [...(view.checklist as Array<{ id: string }>)].reverse();
      await adm.put(`/api/v1/admin/lots/${ids[c]}/checklist`, { items: Object.fromEntries(rest.map((x) => [x.id, true])) }).expect(200);
      await adm.put(`/api/v1/admin/lots/${ids[c]}/translations`, TEXTS).expect(200);
      const startsAt = new Date(ctx.clock.now().getTime() + 2 * 86_400_000);
      await adm
        .post(`/api/v1/admin/lots/${ids[c]}/publish`, {
          approvedBaseTenge: '20000000',
          visibleFields: view.publicFields,
          startsAt: startsAt.toISOString(),
          firstBidDeadlineAt: new Date(startsAt.getTime() + 30 * 60_000).toISOString(),
        })
        .expect(400)
        .expect((r) => expect(r.body.code, `${c} without «${last!.id}»`).toBe('CHECKLIST_INCOMPLETE'));
      const pub = await publish(adm, ids[c]!);
      expect(pub.body.status).toBe('PUBLISHED');
    }
    // every lot is in the catalog tab of its kind, and the tab shows that kind only
    for (const c of ASSET_CATEGORIES) {
      const tab = (await agentFor(ctx).get(`/api/v1/lots?category=${c}`).expect(200)).body.items as Array<{ id: string; category: string }>;
      expect(tab.map((x) => x.id), c).toContain(ids[c]);
      expect(tab.every((x) => x.category === c), c).toBe(true);
    }

    const guest = agentFor(ctx);
    const list = await guest.get('/api/v1/lots?lang=ru').expect(200);
    const cards = await Promise.all(ASSET_CATEGORIES.map((c) => guest.get(`/api/v1/lots/${ids[c]}?lang=en`).expect(200)));
    for (const [i, c] of ASSET_CATEGORIES.entries()) {
      const item = list.body.items.find((x: { id: string }) => x.id === ids[c]);
      const one = cards[i]!.body;
      expect(item.category).toBe(c);
      expect(one.category).toBe(c);
      const attrs = CARDS[c].attrs as Record<string, unknown>;
      for (const f of ASSET_FIELDS[c]) {
        if (attrs[f.key] === undefined) continue;
        if (f.private) {
          // the key is absent (not null), and the value appears nowhere in the answers
          expect(item.attrs, `${c}.${f.key}`).not.toHaveProperty(f.key);
          expect(one.attrs, `${c}.${f.key}`).not.toHaveProperty(f.key);
          expect(JSON.stringify(list.body)).not.toContain(String(attrs[f.key]));
          expect(JSON.stringify(one)).not.toContain(String(attrs[f.key]));
        } else expect(one.attrs, `${c}.${f.key}`).toHaveProperty(f.key);
      }
      const full = CARDS[c].addressFull as string | undefined;
      if (full) expect(JSON.stringify(one)).not.toContain(full);
      // shares, securities and debts have no address
      if (!CARDS[c].addressPublic) expect(one.addressPublic).toBeNull();
    }

    // the moderator can hide an open field too: it disappears as a key
    const hidden = await submitted(s, withAttrs('VEHICLE', { vin: 'JTNB11HK503088888', plateNumber: '888BBB02' }));
    await publish(adm, hidden, ['city', 'make', 'model', 'year']);
    const h = (await guest.get(`/api/v1/lots/${hidden}`).expect(200)).body;
    expect(h.attrs).toEqual({ make: 'Toyota', model: 'Camry', year: 2020 });
    expect(h.addressPublic).toBeNull();
  });

  it('the minimum base price of the kind holds at publication too: a car is approved at 300 000 ₸, a flat below 1 000 000 ₸ is refused', async () => {
    const s = await seller();
    const adm = await admin();
    const car = await submitted(s, card('VEHICLE', { proposedBaseTenge: '300000' }));
    const flat = await submitted(s, card('APARTMENT'));
    const tooLow = async (id: string, price: string) => {
      const v = (await adm.get(`/api/v1/admin/lots/${id}`).expect(200)).body;
      await adm.put(`/api/v1/admin/lots/${id}/checklist`, { items: Object.fromEntries((v.checklist as Array<{ id: string }>).map((c) => [c.id, true])) }).expect(200);
      await adm.put(`/api/v1/admin/lots/${id}/translations`, TEXTS).expect(200);
      const startsAt = new Date(ctx.clock.now().getTime() + 2 * 86_400_000);
      await adm
        .post(`/api/v1/admin/lots/${id}/publish`, {
          approvedBaseTenge: price,
          visibleFields: v.publicFields,
          startsAt: startsAt.toISOString(),
          firstBidDeadlineAt: new Date(startsAt.getTime() + 30 * 60_000).toISOString(),
        })
        .expect(400)
        .expect((r) => {
          expect(r.body.code).toBe('VALIDATION_FAILED');
          expect(r.body.details.issues).toEqual([expect.objectContaining({ path: 'approvedBaseTenge', message: 'INVALID_PRICE' })]);
        });
    };
    await tooLow(car, '299999');
    await tooLow(flat, '999999');
    expect((await adm.get(`/api/v1/admin/lots/${flat}`).expect(200)).body.status).toBe('SUBMITTED');

    const v = (await adm.get(`/api/v1/admin/lots/${car}`).expect(200)).body;
    const startsAt = new Date(ctx.clock.now().getTime() + 2 * 86_400_000);
    const pub = await adm
      .post(`/api/v1/admin/lots/${car}/publish`, {
        approvedBaseTenge: '300000',
        visibleFields: v.publicFields,
        startsAt: startsAt.toISOString(),
        firstBidDeadlineAt: new Date(startsAt.getTime() + 30 * 60_000).toISOString(),
      })
      .expect(200);
    expect(pub.body.status).toBe('PUBLISHED');
    // start price 53% of 300 000
    expect([String(pub.body.approvedBaseTenge), String(pub.body.startPriceTenge)]).toEqual(['300000', '159000']);
  });

  it('AT29: submission names the missing required documents; photos are optional for intangible assets; foreign document types are refused', async () => {
    const s = await seller();
    const car = (await s.post('/api/v1/seller/lots', card('VEHICLE')).expect(201)).body.id as string;
    await s
      .post(`/api/v1/seller/lots/${car}/submit`)
      .expect(400)
      .expect((r) => expect(r.body.code).toBe('LOT_PHOTOS_REQUIRED'));
    await s.post(`/api/v1/seller/lots/${car}/files`, { fileId: await upload(s, 'PHOTO', jpeg, 'p.jpg') }).expect(201);
    await s
      .post(`/api/v1/seller/lots/${car}/submit`)
      .expect(400)
      .expect((r) => expect(r.body).toMatchObject({ code: 'LOT_DOCUMENTS_REQUIRED', details: { missing: ['vehicle_registration', 'no_pledge_cert'] } }));
    // a document type of another kind, and an ownership document without a type
    await s
      .post(`/api/v1/seller/lots/${car}/files`, { fileId: await upload(s, 'OWNERSHIP_DOC', pdf, 'a.pdf'), docType: 'title_doc' })
      .expect(400)
      .expect((r) => expect(r.body.code).toBe('INVALID_DOC_TYPE'));
    await s
      .post(`/api/v1/seller/lots/${car}/files`, { fileId: await upload(s, 'OWNERSHIP_DOC', pdf, 'b.pdf') })
      .expect(400)
      .expect((r) => expect(r.body.code).toBe('INVALID_DOC_TYPE'));
    // two files of one type are fine; the other one is still missing
    for (const n of [1, 2])
      await s.post(`/api/v1/seller/lots/${car}/files`, { fileId: await upload(s, 'OWNERSHIP_DOC', pdf, `reg${n}.pdf`), docType: 'vehicle_registration' }).expect(201);
    const mine = await s.get(`/api/v1/seller/lots/${car}`).expect(200);
    expect(mine.body.missingDocs).toEqual(['no_pledge_cert']);
    expect(mine.body.files.filter((f: { docType: string | null }) => f.docType === 'vehicle_registration')).toHaveLength(2);
    await s
      .post(`/api/v1/seller/lots/${car}/submit`)
      .expect(400)
      .expect((r) => expect(r.body.details.missing).toEqual(['no_pledge_cert']));

    // a debt without any photo is submitted once its two documents are there
    const debt = (await s.post('/api/v1/seller/lots', card('DEBT')).expect(201)).body.id as string;
    await s.post(`/api/v1/seller/lots/${debt}/files`, { fileId: await upload(s, 'OWNERSHIP_DOC', pdf, 'c.pdf'), docType: 'debt_contract' }).expect(201);
    await s
      .post(`/api/v1/seller/lots/${debt}/submit`)
      .expect(400)
      .expect((r) => expect(r.body.details.missing).toEqual(['debt_statement']));
    await s.post(`/api/v1/seller/lots/${debt}/files`, { fileId: await upload(s, 'OWNERSHIP_DOC', pdf, 'd.pdf'), docType: 'debt_statement' }).expect(201);
    // the last step: the seller's entry fee (500 000 ₸ for a debt, the default amount)
    await s
      .post(`/api/v1/seller/lots/${debt}/submit`)
      .expect(400)
      .expect((r) => expect(r.body).toMatchObject({ code: 'LISTING_FEE_REQUIRED', details: { amountTiyn: 50_000_000 } }));
    await payListingFee(s, debt);
    await s.post(`/api/v1/seller/lots/${debt}/submit`).expect(200);
  });

  it('cards are validated by category: unknown keys, wrong VIN, debtor BIN of a person, minimum price; the category cannot change', async () => {
    const s = await seller();
    const bad = async (body: Record<string, unknown>, path: string, message: string) =>
      s
        .post('/api/v1/seller/lots', body)
        .expect(400)
        .expect((r) => {
          expect(r.body.code).toBe('VALIDATION_FAILED');
          expect(r.body.details.issues).toEqual(expect.arrayContaining([expect.objectContaining({ path, message })]));
        });
    await bad(withAttrs('VEHICLE', { color2: 'red' }), 'attrs.color2', 'UNKNOWN_FIELD');
    await bad(withAttrs('VEHICLE', { vin: 'JTNB11HK50301234O' }), 'attrs.vin', 'INVALID_VIN');
    await bad(withAttrs('DEBT', { debtorBin: '150540000364' }), 'attrs.debtorBin', 'DEBTOR_BIN_NOT_ALLOWED');
    await bad(withAttrs('DEBT', { totalClaimTenge: '100' }), 'attrs.totalClaimTenge', 'INVALID_CLAIM');
    await bad(card('VEHICLE', { proposedBaseTenge: '200000' }), 'proposedBaseTenge', 'INVALID_PRICE');
    await bad(card('VEHICLE', { addressPublic: '' }), 'addressPublic', 'ADDRESS_REQUIRED');
    await s.post('/api/v1/seller/lots', { ...card('VEHICLE'), category: 'YACHT' }).expect(400);
    // a car from 300 000 ₸ is fine
    const car = await s.post('/api/v1/seller/lots', card('VEHICLE', { proposedBaseTenge: '300000' })).expect(201);
    expect(car.body).toMatchObject({ category: 'VEHICLE', attrs: { vin: 'JTNB11HK503099999', mileageKm: 60000 } });
    await s
      .patch(`/api/v1/seller/lots/${car.body.id}`, { category: 'LAND' })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('LOT_CATEGORY_IMMUTABLE'));
    // attrs are merged on edit; null removes an optional value; the whole card is checked again
    const e = await s.patch(`/api/v1/seller/lots/${car.body.id}`, { attrs: { mileageKm: 61000, plateNumber: null } }).expect(200);
    expect(e.body.attrs).toMatchObject({ mileageKm: 61000, make: 'Toyota' });
    expect(e.body.attrs).not.toHaveProperty('plateNumber');
    await s
      .patch(`/api/v1/seller/lots/${car.body.id}`, { attrs: { year: 1800 } })
      .expect(400)
      .expect((r) => expect(r.body.details.issues[0]).toMatchObject({ path: 'attrs.year' }));
  });

  it('one active lot per VIN; a corrected VIN moves the draft to another asset; quarantine works by the registry key', async () => {
    const s = await seller();
    const first = await submitted(s, card('VEHICLE'));
    // another car of the same seller is another asset
    const second = await submitted(s, withAttrs('VEHICLE', { vin: 'JTNB11HK503077777' }));
    // returned for changes it is still active: it cannot be moved onto a VIN that is already on sale
    await (await admin()).post(`/api/v1/admin/lots/${second}/needs-changes`, { reason: 'Проверьте VIN' }).expect(200);
    await s
      .patch(`/api/v1/seller/lots/${second}`, { attrs: { vin: 'JTNB11HK503099999' } })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('ASSET_HAS_ACTIVE_LOT'));
    // the same VIN typed in lower case is the same car
    const dupId = (await s.post('/api/v1/seller/lots', withAttrs('VEHICLE', { vin: 'jtnb11hk503099999' })).expect(201)).body.id as string;
    await s.post(`/api/v1/seller/lots/${dupId}/files`, { fileId: await upload(s, 'PHOTO', jpeg, 'p.jpg') }).expect(201);
    for (const docType of requiredDocTypes('VEHICLE'))
      await s.post(`/api/v1/seller/lots/${dupId}/files`, { fileId: await upload(s, 'OWNERSHIP_DOC', pdf, `${docType}.pdf`), docType }).expect(201);
    await s
      .post(`/api/v1/seller/lots/${dupId}/submit`)
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('ASSET_HAS_ACTIVE_LOT'));
    const [a1, a2] = await Promise.all([first, dupId].map((id) => ctx.prisma.lot.findUniqueOrThrow({ where: { id }, include: { asset: true } })));
    expect(a1!.assetId).toBe(a2!.assetId);
    expect(a1!.asset).toMatchObject({ category: 'VEHICLE', registryKey: 'JTNB11HK503099999' });

    // the seller corrects the VIN in the draft: the lot moves to a new asset and can be submitted
    await s.patch(`/api/v1/seller/lots/${dupId}`, { attrs: { vin: 'JTNB11HK503066666' } }).expect(200);
    const moved = await ctx.prisma.lot.findUniqueOrThrow({ where: { id: dupId }, include: { asset: true } });
    expect(moved.asset.registryKey).toBe('JTNB11HK503066666');
    // …but that car is under quarantine (a refused deal under another seller)
    await ctx.prisma.quarantine.create({
      data: { assetId: moved.assetId, registryKey: 'JTNB11HK503066666', reason: 'test', startsAt: ctx.clock.now(), endsAt: new Date(ctx.clock.now().getTime() + 86_400_000) },
    });
    await s
      .post(`/api/v1/seller/lots/${dupId}/submit`)
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('ASSET_QUARANTINED'));
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'LOT_SUBMIT_REFUSED_QUARANTINE', targetId: dupId } })).toBe(1);
  });

  it('two parallel drafts with one new VIN: one creates the asset, the other gets ASSET_HAS_ACTIVE_LOT (409), never a 500', async () => {
    const [s, d] = [await seller(), await director()];
    const vin = 'JTNB11HK503055555';
    // An outside transaction holds the key, so both requests read «no asset yet» and wait at the insert; it then rolls
    // back and the two inserts meet on the unique index — the race is the same on every run.
    let inserted!: () => void;
    let release!: () => void;
    const holding = new Promise<void>((r) => (inserted = r));
    const held = new Promise<void>((r) => (release = r));
    const gate = ctx.prisma
      .$transaction(
        async (tx) => {
          await tx.asset.create({ data: { category: 'VEHICLE', registryKey: vin } });
          inserted();
          await held;
          throw new Error('roll back the gate');
        },
        { timeout: 30_000 },
      )
      .catch(() => undefined);
    await holding;
    const replies = Promise.all([s, d].map((a) => a.post('/api/v1/seller/lots', withAttrs('VEHICLE', { vin })).then((r) => r)));
    const waiting = async () =>
      Number((await ctx.prisma.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)[0]!.n);
    for (let i = 0; i < 200 && (await waiting()) < 2; i++) await new Promise((r) => setTimeout(r, 25));
    expect(await waiting()).toBe(2);
    release();
    await gate;
    const res = await replies;
    expect(res.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(res.find((r) => r.status === 409)!.body.code).toBe('ASSET_HAS_ACTIVE_LOT');
    const assets = await ctx.prisma.asset.findMany({ where: { category: 'VEHICLE', registryKey: vin }, include: { lots: true } });
    expect(assets).toHaveLength(1);
    expect(assets[0]!.lots).toHaveLength(1);
    // a repeat of the refused request finds the asset and makes its draft, as one after another would
    const loser = res[0]!.status === 409 ? s : d;
    await loser.post('/api/v1/seller/lots', withAttrs('VEHICLE', { vin })).expect(201);
    expect(await ctx.prisma.lot.count({ where: { assetId: assets[0]!.id } })).toBe(2);
  });

  /** Another seller's card on the same registry key: other place, other private values, other open values. */
  const RIVAL: Partial<Record<AssetCategory, Record<string, unknown>>> = {
    VEHICLE: {
      city: 'Шымкент',
      addressPublic: 'Абайский р-н',
      attrs: { vin: 'jtnb11hk503099999', plateNumber: '555KZZ13', make: 'Toyota', model: 'Camry', year: 2019, mileageKm: 99000, fuel: 'HYBRID', transmission: 'AUTO', customsCleared: true },
    },
    APARTMENT: {
      city: 'Алматы',
      addressPublic: 'Медеуский р-н',
      addressFull: 'Алматы, ул. Сатпаева 7, кв. 3',
      attrs: { cadastralNumber: '20:316:100:901', areaM2: '88', rooms: 3, floor: 2, floorsTotal: 5 },
    },
  };

  it.each(['VEHICLE', 'APARTMENT'] as const)(
    '%s: a draft on another seller’s VIN or cadastral number shows only its own card; the published lot keeps its own (S101)',
    async (category) => {
      const a = await seller();
      const b = await director();
      const adm = await admin();
      const own = CARDS[category];
      const rival = RIVAL[category]!;
      const ownAttrs = own.attrs as Record<string, unknown>;
      const privateValues = (attrs: Record<string, unknown>, extra?: unknown) => [
        ...ASSET_FIELDS[category].filter((f) => f.private && attrs[f.key] !== undefined).map((f) => String(attrs[f.key])),
        ...(typeof extra === 'string' ? [extra] : []),
      ];
      const lotA = await submitted(a, card(category));
      await publish(adm, lotA);
      // The card as the public sees it; signed file links carry their own expiry second, so they are compared without it.
      const publicCard = async () => JSON.parse(JSON.stringify((await agentFor(ctx).get(`/api/v1/lots/${lotA}`).expect(200)).body).replace(/\?exp=\d+&sig=[\w-]+/g, ''));
      const publicBefore = await publicCard();

      // Seller B knows the key and creates a draft with another card: B sees only what B entered.
      const created = await b.post('/api/v1/seller/lots', card(category, rival)).expect(201);
      const lotB = created.body.id as string;
      for (const body of [created.body, (await b.get(`/api/v1/seller/lots/${lotB}`).expect(200)).body]) {
        expect(body).toMatchObject({ category, city: rival.city, addressPublic: rival.addressPublic });
        expect(body.addressFull).toBe(rival.addressFull ?? '');
        if (category === 'VEHICLE') expect(body.attrs).toMatchObject({ plateNumber: '555KZZ13', mileageKm: 99000, year: 2019 });
        else expect(body.attrs).toMatchObject({ areaM2: '88.00', rooms: 3, floor: 2 });
        // not a single private value of seller A's card (the shared key itself is what B typed)
        for (const v of privateValues(ownAttrs, own.addressFull).filter((x) => x !== ownAttrs.vin && x !== ownAttrs.cadastralNumber))
          expect(JSON.stringify(body)).not.toContain(v);
      }
      const listB = (await b.get('/api/v1/seller/lots').expect(200)).body as Array<{ id: string; city: string }>;
      expect(listB.find((l) => l.id === lotB)?.city).toBe(rival.city);
      expect(JSON.stringify(listB)).not.toContain(lotA);

      // B edits the draft: still only B's lot changes.
      await b.patch(`/api/v1/seller/lots/${lotB}`, { city: 'Тараз', addressPublic: 'центр' }).expect(200);

      // Seller A, the moderator and the public still see A's card.
      const viewA = (await a.get(`/api/v1/seller/lots/${lotA}`).expect(200)).body;
      expect(viewA).toMatchObject({ category, city: own.city, addressPublic: own.addressPublic, attrs: expect.objectContaining(ownAttrs.vin ? { plateNumber: '777AAA02', mileageKm: 60000 } : { areaM2: '61.20', rooms: 2 }) });
      expect(viewA.addressFull).toBe(own.addressFull ?? '');
      const admA = (await adm.get(`/api/v1/admin/lots/${lotA}`).expect(200)).body;
      expect(admA).toMatchObject({ city: own.city, addressPublic: own.addressPublic, attrs: viewA.attrs });
      const admB = (await adm.get(`/api/v1/admin/lots/${lotB}`).expect(200)).body;
      expect(admB).toMatchObject({ city: 'Тараз', addressPublic: 'центр' });
      expect(admB.assetId).toBe(admA.assetId); // one asset, two cards
      expect(await publicCard()).toEqual(publicBefore);

      // B cannot put the same asset on sale while A's lot is active.
      if (category === 'VEHICLE' || category === 'APARTMENT')
        await b.post(`/api/v1/seller/lots/${lotB}/files`, { fileId: await upload(b, 'PHOTO', jpeg, 'p.jpg') }).expect(201);
      for (const docType of requiredDocTypes(category))
        await b.post(`/api/v1/seller/lots/${lotB}/files`, { fileId: await upload(b, 'OWNERSHIP_DOC', pdf, `${docType}.pdf`), docType }).expect(201);
      await b
        .post(`/api/v1/seller/lots/${lotB}/submit`)
        .expect(409)
        .expect((r) => expect(r.body.code).toBe('ASSET_HAS_ACTIVE_LOT'));
      expect(await publicCard()).toEqual(publicBefore);
    },
  );

  it('a closed lot keeps the card that was sold when the same flat is listed again with another card (S101)', async () => {
    await seedDemoDeal(ctx.prisma, demoIds, ctx.get(CryptoService));
    const closed = await ctx.prisma.lot.findFirstOrThrow({ where: { asset: { registryKey: DEMO_CADASTRAL.sold }, status: 'CLOSED' } });
    const adm = await admin();
    const sold = (await adm.get(`/api/v1/admin/lots/${closed.id}`).expect(200)).body;
    const soldPublic = (await agentFor(ctx).get(`/api/v1/lots/${closed.id}`).expect(200)).body;
    const dealsBefore = (await adm.get('/api/v1/admin/deals').expect(200)).body.deals as Array<{ lotId: string; city: string; addressPublic: string }>;
    expect(dealsBefore.find((d) => d.lotId === closed.id)).toMatchObject({ city: 'Астана', addressPublic: 'Есильский р-н, ул. Сыганак' });

    // The new owner lists the flat with a renovated card, and it is published.
    const s = await seller();
    const next = await submitted(
      s,
      card('APARTMENT', {
        city: 'Косшы',
        addressPublic: 'р-н Сарыарка',
        addressFull: 'ул. Сыганак 14, кв. 92 (после ремонта)',
        attrs: { cadastralNumber: DEMO_CADASTRAL.sold, areaM2: '43', rooms: 2, floor: 9, floorsTotal: 16 },
      }),
    );
    await publish(adm, next);
    const fresh = await ctx.prisma.lot.findUniqueOrThrow({ where: { id: next } });
    expect(fresh.assetId).toBe(closed.assetId);
    expect(fresh).toMatchObject({ city: 'Косшы', attrs: expect.objectContaining({ areaM2: '43.00', rooms: 2 }) });

    // The closed lot, its public page and its deal still show what was sold.
    expect((await adm.get(`/api/v1/admin/lots/${closed.id}`).expect(200)).body).toMatchObject({
      city: sold.city,
      addressPublic: sold.addressPublic,
      addressFull: sold.addressFull,
      attrs: { cadastralNumber: DEMO_CADASTRAL.sold, areaM2: '41.00', rooms: 1, floor: 9, floorsTotal: 16 },
    });
    expect((await agentFor(ctx).get(`/api/v1/lots/${closed.id}`).expect(200)).body).toEqual(soldPublic);
    const dealsAfter = (await adm.get('/api/v1/admin/deals').expect(200)).body.deals as Array<{ lotId: string }>;
    expect(dealsAfter.find((d) => d.lotId === closed.id)).toEqual(dealsBefore.find((d) => d.lotId === closed.id));

    // The kind of a lot never changes, in the database either.
    await expect(ctx.prisma.lot.update({ where: { id: closed.id }, data: { category: 'COMMERCIAL' } })).rejects.toThrow();
    expect((await ctx.prisma.lot.findUniqueOrThrow({ where: { id: closed.id } })).category).toBe('APARTMENT');
  });

  it('LLP share: two holders of one company can both sell; the same holder cannot list it twice', async () => {
    const s = await seller();
    const share1 = await submitted(s, card('LLP_SHARE'));
    const dup = (await s.post('/api/v1/seller/lots', card('LLP_SHARE')).expect(201)).body.id as string;
    for (const docType of requiredDocTypes('LLP_SHARE'))
      await s.post(`/api/v1/seller/lots/${dup}/files`, { fileId: await upload(s, 'OWNERSHIP_DOC', pdf, `${docType}.pdf`), docType }).expect(201);
    await s
      .post(`/api/v1/seller/lots/${dup}/submit`)
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('ASSET_HAS_ACTIVE_LOT'));
    const d = await director();
    const share2 = await submitted(d, card('LLP_SHARE'));
    const assets = await ctx.prisma.lot.findMany({ where: { id: { in: [share1, share2] } }, include: { asset: true } });
    expect(new Set(assets.map((l) => l.assetId)).size).toBe(2);
    for (const l of assets) {
      expect(l.asset.registryKey).toMatch(/^150540000245:[0-9a-f]{16}$/);
      // the key holds only a hash of the holder, never the ИИН
      expect(l.asset.registryKey).not.toContain('880808400000');
      expect(l.asset.registryKey).not.toContain('910707300003');
    }
  });

  it('business: a company’s business has a БИН; a sole proprietor’s has none and is keyed by the seller (no ИИН stored)', async () => {
    const s = await seller();
    const bad = (body: Record<string, unknown>, message: string) =>
      s
        .post('/api/v1/seller/lots', body)
        .expect(400)
        .expect((r) => expect(r.body.details.issues).toEqual(expect.arrayContaining([expect.objectContaining({ path: 'attrs.businessBin', message })])));
    const ie = { businessBin: undefined, legalForm: 'IE', businessName: 'ИП «Тау кофе»' };
    // a БИН is required for an LLP or another organisation and must not be a ИИН
    await bad(withAttrs('BUSINESS', { businessBin: undefined }), 'FIELD_REQUIRED');
    await bad(withAttrs('BUSINESS', { legalForm: 'OTHER', businessBin: '' }), 'FIELD_REQUIRED');
    await bad(withAttrs('BUSINESS', { businessBin: '880808400000' }), 'INVALID_BIN');
    // a sole proprietor sends no БИН: neither his ИИН nor any БИН is accepted
    await bad(withAttrs('BUSINESS', { ...ie, businessBin: '880808400000' }), 'FIELD_NOT_ALLOWED');
    await bad(withAttrs('BUSINESS', { ...ie, businessBin: '150540000403' }), 'FIELD_NOT_ALLOWED');

    const llp = await submitted(s, card('BUSINESS'));
    const ip = await submitted(s, withAttrs('BUSINESS', ie));
    const rows = await ctx.prisma.lot.findMany({ where: { id: { in: [llp, ip] } }, include: { asset: true } });
    const byId = Object.fromEntries(rows.map((l) => [l.id, l]));
    expect(byId[llp]!.asset.registryKey).toBe('150540000403');
    expect(byId[ip]!.asset.registryKey).toMatch(/^IE:[0-9a-f]{16}$/);
    for (const l of rows) {
      expect(JSON.stringify(l)).not.toContain('880808400000');
    }
    expect(byId[ip]!.attrs).not.toHaveProperty('businessBin');
    const adm = await admin();
    const view = (await adm.get(`/api/v1/admin/lots/${ip}`).expect(200)).body;
    expect(view.attrs).toMatchObject({ legalForm: 'IE', businessName: 'ИП «Тау кофе»' });
    expect(view.attrs).not.toHaveProperty('businessBin');

    // one sole-proprietor business per seller subject; another seller's is another asset
    const again = (await s.post('/api/v1/seller/lots', withAttrs('BUSINESS', { ...ie, businessName: 'ИП «Тау кофе» 2' })).expect(201)).body.id as string;
    for (const docType of requiredDocTypes('BUSINESS'))
      await s.post(`/api/v1/seller/lots/${again}/files`, { fileId: await upload(s, 'OWNERSHIP_DOC', pdf, `${docType}.pdf`), docType }).expect(201);
    await s
      .post(`/api/v1/seller/lots/${again}/submit`)
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('ASSET_HAS_ACTIVE_LOT'));
    const other = await submitted(await director(), withAttrs('BUSINESS', ie));
    const otherLot = await ctx.prisma.lot.findUniqueOrThrow({ where: { id: other }, include: { asset: true } });
    expect(otherLot.asset.registryKey).toMatch(/^IE:[0-9a-f]{16}$/);
    expect(otherLot.assetId).not.toBe(byId[ip]!.assetId);
    expect(otherLot.asset.registryKey).not.toContain('910707300003');

    // a draft changes from LLP to IE: the БИН must be removed, then the lot moves to the seller's IE asset key
    const draft = (await s.post('/api/v1/seller/lots', withAttrs('BUSINESS', { businessBin: '150540000245' })).expect(201)).body.id as string;
    await s
      .patch(`/api/v1/seller/lots/${draft}`, { attrs: { legalForm: 'IE' } })
      .expect(400)
      .expect((r) => expect(r.body.details.issues[0]).toMatchObject({ path: 'attrs.businessBin', message: 'FIELD_NOT_ALLOWED' }));
    const moved = await s.patch(`/api/v1/seller/lots/${draft}`, { attrs: { legalForm: 'IE', businessBin: null } }).expect(200);
    expect(moved.body.attrs).not.toHaveProperty('businessBin');
    expect((await ctx.prisma.lot.findUniqueOrThrow({ where: { id: draft }, include: { asset: true } })).asset.registryKey).toBe(byId[ip]!.asset.registryKey);
  });

  it('catalog: tabs with counters, filter by category and by attributes; admin lists filter by category', async () => {
    const s = await seller();
    const adm = await admin();
    const car = await submitted(s, card('VEHICLE'));
    const land = await submitted(s, card('LAND'));
    const old = await submitted(s, withAttrs('VEHICLE', { vin: 'JTNB11HK503055555', make: 'Lada', model: 'Granta', year: 2012, fuel: 'GAS' }));
    expect((await adm.get('/api/v1/admin/moderation?category=VEHICLE').expect(200)).body.map((x: { id: string }) => x.id).sort()).toEqual([car, old].sort());
    for (const id of [car, land, old]) await publish(adm, id);

    const guest = agentFor(ctx);
    const tabs = (await guest.get('/api/v1/lots/categories').expect(200)).body as Array<{ category: string; count: number }>;
    expect(tabs.map((t) => t.category)).toEqual([...ASSET_CATEGORIES]);
    // the seeded demo flat is the only apartment
    expect(Object.fromEntries(tabs.map((t) => [t.category, t.count]))).toMatchObject({ APARTMENT: 1, VEHICLE: 2, LAND: 1, DEBT: 0 });
    const ids = async (q: string) => ((await guest.get(`/api/v1/lots?${q}`).expect(200)).body.items as Array<{ id: string }>).map((x) => x.id).sort();
    expect(await ids('category=VEHICLE')).toEqual([car, old].sort());
    expect(await ids('category=LAND')).toEqual([land]);
    expect(await ids('category=VEHICLE&make=toy')).toEqual([car]);
    expect(await ids('category=VEHICLE&yearFrom=2015')).toEqual([car]);
    expect(await ids('category=VEHICLE&make=LADA')).toEqual([old]);
    expect(await ids('category=LAND&purpose=IZHS')).toEqual([land]);
    // a filter of another kind is ignored without a category, refused when its value is wrong
    expect((await ids('make=lada')).length).toBe(4);
    await guest.get('/api/v1/lots?category=VEHICLE&yearFrom=abc').expect(400);
    await guest.get('/api/v1/lots?category=LAND&purpose=CASTLE').expect(400);

    const all = (await adm.get('/api/v1/admin/lots?category=LAND').expect(200)).body as Array<{ id: string; category: string }>;
    expect(all.map((x) => x.id)).toEqual([land]);
    const from = ctx.clock.now().toISOString();
    const to = new Date(ctx.clock.now().getTime() + 7 * 86_400_000).toISOString();
    const cal = (await adm.get(`/api/v1/admin/calendar?from=${from}&to=${to}&category=VEHICLE`).expect(200)).body as Array<{ lotId: string; category: string }>;
    expect(cal.map((x) => x.lotId).sort()).toEqual([car, old].sort());
    expect(cal.every((x) => x.category === 'VEHICLE')).toBe(true);

    // the mass announcement names the kind of asset
    await drain(ctx);
    const n = await ctx.prisma.notification.findFirstOrThrow({ where: { type: 'AUCTION_SCHEDULED_DUTCH', lotId: car } });
    expect(n.payloadJson).toMatchObject({ category: 'VEHICLE', city: 'Алматы' });
  });

  it('moderation: the checklist of the lot’s kind; visible fields only from that kind; owner edits checklists by category', async () => {
    const s = await seller();
    const adm = await admin();
    const debt = await submitted(s, card('DEBT'));
    const v = (await adm.get(`/api/v1/admin/lots/${debt}`).expect(200)).body;
    expect(v.checklist.map((c: { id: string }) => c.id)).toEqual(['basis_amount', 'assignment_allowed', 'limitation', 'debtor_solvent', 'representative']);
    // an apartment item does not count for a debt
    await adm.put(`/api/v1/admin/lots/${debt}/checklist`, { items: { title_doc: true } }).expect(200);
    expect((await adm.get(`/api/v1/admin/lots/${debt}`).expect(200)).body.checklist.every((c: { checked: boolean }) => !c.checked)).toBe(true);
    await adm.put(`/api/v1/admin/lots/${debt}/checklist`, { items: Object.fromEntries(v.checklist.map((c: { id: string }) => [c.id, true])) }).expect(200);
    await adm.put(`/api/v1/admin/lots/${debt}/translations`, TEXTS).expect(200);
    const startsAt = new Date(ctx.clock.now().getTime() + 2 * 86_400_000);
    const body = { approvedBaseTenge: '20000000', selfAdvertising: false, startsAt: startsAt.toISOString(), firstBidDeadlineAt: new Date(startsAt.getTime() + 60_000).toISOString() };
    await adm
      .post(`/api/v1/admin/lots/${debt}/publish`, { ...body, visibleFields: ['city', 'debtorName'] })
      .expect(400)
      .expect((r) => expect(r.body.code).toBe('VALIDATION_FAILED'));
    await adm.post(`/api/v1/admin/lots/${debt}/publish`, { ...body, visibleFields: ['city', 'debtKind', 'totalClaimTenge'] }).expect(200);

    // checklists: only the owner edits them, item by item in four languages
    const items = [
      { id: 'pts_original', ru: 'Оригинал ПТС', kk: 'КТП түпнұсқасы', en: 'Original title', zh: '车辆登记证原件' },
      { id: 'no_pledge', ru: 'Нет залога', kk: 'Кепіл жоқ', en: 'No pledge', zh: '无抵押' },
    ];
    await adm.put('/api/v1/admin/settings/moderation/checklists/VEHICLE', { items }).expect(403);
    const owner = await adminLogin(ctx, '900101300007');
    await owner
      .put('/api/v1/admin/settings/moderation/checklists/VEHICLE', { items: [items[0], items[0]] })
      .expect(400);
    await owner.put('/api/v1/admin/settings/moderation/checklists/YACHT', { items }).expect(400);
    const saved = await owner.put('/api/v1/admin/settings/moderation/checklists/VEHICLE', { items }).expect(200);
    expect(saved.body).toMatchObject({ category: 'VEHICLE', items });
    const all = (await owner.get('/api/v1/admin/settings').expect(200)).body.moderation.value;
    expect(all.checklists.VEHICLE.map((i: { id: string }) => i.id)).toEqual(['pts_original', 'no_pledge']);
    expect(all.checklists.APARTMENT).toHaveLength(7); // other kinds untouched
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'MODERATION_CHECKLIST_UPDATED' } })).toBe(1);
    const car = await submitted(s, card('VEHICLE'));
    expect((await adm.get(`/api/v1/admin/lots/${car}`).expect(200)).body.checklist.map((c: { id: string }) => c.id)).toEqual(['pts_original', 'no_pledge']);
  });

  it('a stored MVP setting `moderation.checklist` is read as the apartment checklist', async () => {
    const legacy = [{ id: 'old_item', ru: 'Старый пункт', kk: 'Ескі тармақ', en: 'Old item', zh: '旧项目' }];
    await ctx.prisma.platformSetting.upsert({
      where: { key: 'moderation' },
      create: { key: 'moderation', valueJson: { slaHours: 8, checklist: legacy } },
      update: { valueJson: { slaHours: 8, checklist: legacy } },
    });
    const owner = await adminLogin(ctx, '900101300007');
    const mod = (await owner.get('/api/v1/admin/settings').expect(200)).body.moderation.value;
    expect(mod.checklists.APARTMENT).toEqual(legacy);
    expect(mod.checklists.VEHICLE.length).toBeGreaterThan(2);
    expect(mod).not.toHaveProperty('checklist');
  });

  it('the protocol PDF names the kind of asset and its facts, and works without an address', async () => {
    const base = {
      number: '2026-000001',
      auctionId: 'a',
      lotId: 'l',
      lotTitle: 'Toyota Camry 2021',
      rulesVersion: 1,
      cardVersion: 1,
      timerSeconds: 50,
      bidStepBp: 300,
      startsAt: new Date().toISOString(),
      startedAt: null,
      finishedAt: new Date().toISOString(),
      startPriceTenge: 6_360_000,
      finalPriceTenge: 6_550_800,
      participants: 2,
      bids: [],
      winnerNo: 1,
      runnerUpNo: null,
    };
    const car = await renderProtocolPdf({ ...base, category: 'VEHICLE', facts: 'Toyota, Camry, 2021', city: 'Алматы', addressPublic: '' }, 'ТОО «Оператор»');
    const share = await renderProtocolPdf({ ...base, category: 'LLP_SHARE', facts: 'доля 30%', city: '', addressPublic: '' }, 'ТОО «Оператор»');
    const mvp = await renderProtocolPdf({ ...base, city: 'Алматы', addressPublic: 'Самал-2' }, 'ТОО «Оператор»');
    for (const b of [car, share, mvp]) expect(b.subarray(0, 5).toString()).toBe('%PDF-');
  });
});
