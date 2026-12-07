import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import {
  adminLogin,
  agentFor,
  drain,
  flushRedis,
  loginAs,
  payListingFee,
  resetDb,
  seedDemo,
  createTestApp,
  type Agent,
  type TestCtx,
} from './helpers';
import { DEFAULT_LISTING_FEE, listingFeeAmountTiyn, requiredDocTypes, type AssetCategory } from '@jso/shared';
import { DEMO_CADASTRAL } from '../src/seed/demo-lots';

const CARD = {
  category: 'APARTMENT',
  city: 'Алматы',
  addressFull: 'Алматы, ул. Абая 150, кв. 42',
  addressPublic: 'Бостандыкский р-н, ул. Абая',
  attrs: { cadastralNumber: '20:316:100:200', areaM2: '61,2', rooms: 2, floor: 4, floorsTotal: 12 },
  proposedBaseTenge: '31000000',
  selfAdvertising: false,
  sourceLang: 'ru',
  title: 'Двухкомнатная квартира на Абая',
  description: 'Квартира с ремонтом, два балкона, школа и парк рядом. Документы готовы.',
};
/** The test flat with another cadastral number (another asset). */
const flat = (cadastralNumber: string) => ({ ...CARD, attrs: { ...CARD.attrs, cadastralNumber } });
const TEXTS = {
  ru: { title: 'Двухкомнатная квартира на Абая', description: 'Квартира с ремонтом, два балкона.' },
  kk: { title: 'Абай даңғылындағы екі бөлмелі пәтер', description: 'Жөнделген пәтер, екі балкон.' },
  en: { title: 'Two-room flat on Abai Ave', description: 'Renovated flat with two balconies.' },
  'zh-Hans': { title: '阿拜大街两居室', description: '精装修，两个阳台。' },
};

describe('stage 3: lots, moderation, publication, catalog', () => {
  let ctx: TestCtx;
  let ids: Record<string, string>;
  let jpeg: Buffer;
  beforeAll(async () => {
    ctx = await createTestApp();
    jpeg = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#3366aa' } })
      .jpeg()
      .toBuffer();
  });
  afterAll(async () => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx);
    await flushRedis(ctx);
    ids = await seedDemo(ctx);
  });

  const seller = () => loginAs(ctx, '880808400000', '+77000000010');
  const admin = () => adminLogin(ctx, '850515400002');

  async function upload(a: Agent, kind: string, body: Buffer, name: string) {
    const r = await a.agent
      .post('/api/v1/files')
      .set('X-CSRF-Token', a.csrf())
      .field('kind', kind)
      .attach('file', body, name)
      .expect(201);
    return r.body.id as string;
  }

  async function readyLot(a: Agent, card: { category: string } & Record<string, unknown> = CARD, checkSteps = true, payFee = true) {
    const lot = await a.post('/api/v1/seller/lots', card).expect(201);
    expect(lot.body.status).toBe('DRAFT');
    if (checkSteps)
      await a
        .post(`/api/v1/seller/lots/${lot.body.id}/submit`)
        .expect(400)
        .expect((r) => expect(r.body.code).toBe('LOT_PHOTOS_REQUIRED'));
    await a
      .post(`/api/v1/seller/lots/${lot.body.id}/files`, { fileId: await upload(a, 'PHOTO', jpeg, 'p.jpg') })
      .expect(201);
    const required = requiredDocTypes(card.category as AssetCategory);
    if (checkSteps)
      await a
        .post(`/api/v1/seller/lots/${lot.body.id}/submit`)
        .expect(400)
        .expect((r) => expect(r.body).toMatchObject({ code: 'LOT_DOCUMENTS_REQUIRED', details: { missing: required } }));
    for (const docType of required)
      await a
        .post(`/api/v1/seller/lots/${lot.body.id}/files`, {
          fileId: await upload(a, 'OWNERSHIP_DOC', Buffer.from('%PDF-1.4\n%%EOF\n'), `${docType}.pdf`),
          docType,
        })
        .expect(201);
    // The last step before moderation: the seller's entry fee (docs/08 §2).
    if (checkSteps)
      await a
        .post(`/api/v1/seller/lots/${lot.body.id}/submit`)
        .expect(400)
        .expect((r) =>
          expect(r.body).toMatchObject({
            code: 'LISTING_FEE_REQUIRED',
            details: { amountTiyn: Number(listingFeeAmountTiyn(card.category as AssetCategory, DEFAULT_LISTING_FEE)), status: 'NONE' },
          }),
        );
    if (payFee) await payListingFee(a, lot.body.id);
    return lot.body.id as string;
  }

  async function prepareForPublish(adm: Agent, lotId: string) {
    const v = await adm.get(`/api/v1/admin/lots/${lotId}`).expect(200);
    const items = Object.fromEntries((v.body.checklist as Array<{ id: string }>).map((c) => [c.id, true]));
    await adm.put(`/api/v1/admin/lots/${lotId}/checklist`, { items }).expect(200);
    await adm.put(`/api/v1/admin/lots/${lotId}/translations`, TEXTS).expect(200);
  }

  const schedule = () => {
    const startsAt = new Date(ctx.clock.now().getTime() + 2 * 86_400_000);
    return {
      startsAt: startsAt.toISOString(),
      firstBidDeadlineAt: new Date(startsAt.getTime() + 30 * 60_000).toISOString(),
    };
  };

  it('«Готово»: seller creates a flat → admin publishes at 30 000 000 → catalog shows 15 900 000 and every user is notified', async () => {
    const s = await seller();
    const lotId = await readyLot(s);
    const sub = await s.post(`/api/v1/seller/lots/${lotId}/submit`).expect(200);
    expect(sub.body.status).toBe('SUBMITTED');
    await s
      .patch(`/api/v1/seller/lots/${lotId}`, { title: 'Новое название квартиры' })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('LOT_NOT_EDITABLE'));

    const adm = await admin();
    const queue = await adm.get('/api/v1/admin/moderation').expect(200);
    expect(queue.body.map((x: { id: string }) => x.id)).toContain(lotId);
    // oldest first; the seeded lot waits 2 h and is not overdue yet
    expect(queue.body[0].overdue).toBe(false);
    ctx.clock.advance(7 * 3_600_000);
    const later = (await adm.get('/api/v1/admin/moderation').expect(200)).body as Array<{
      id: string;
      overdue: boolean;
    }>;
    expect(later[0].overdue).toBe(true); // seeded: 9 h > 8 h SLA
    expect(later.find((x) => x.id === lotId)!.overdue).toBe(false);

    // needs changes → seller edits → resubmits
    await adm
      .post(`/api/v1/admin/lots/${lotId}/needs-changes`, { reason: 'Добавьте фото кухни' })
      .expect(200);
    const mine = await s.get(`/api/v1/seller/lots/${lotId}`).expect(200);
    expect(mine.body).toMatchObject({ status: 'NEEDS_CHANGES', rejectionReason: 'Добавьте фото кухни' });
    await s
      .post(`/api/v1/seller/lots/${lotId}/files`, { fileId: await upload(s, 'PHOTO', jpeg, 'kitchen.jpg') })
      .expect(201);
    await s.post(`/api/v1/seller/lots/${lotId}/submit`).expect(200);

    const sched = schedule();
    const publishBody = {
      approvedBaseTenge: '30000000',
      selfAdvertising: false,
      visibleFields: ['city', 'addressPublic', 'areaM2', 'rooms', 'floor', 'floorsTotal'],
      ...sched,
    };
    await adm
      .post(`/api/v1/admin/lots/${lotId}/publish`, publishBody)
      .expect(400)
      .expect((r) => expect(r.body.code).toBe('CHECKLIST_INCOMPLETE'));
    await prepareForPublish(adm, lotId);
    await adm
      .post(`/api/v1/admin/lots/${lotId}/publish`, {
        ...publishBody,
        startsAt: new Date(ctx.clock.now().getTime() - 1000).toISOString(),
      })
      .expect(400)
      .expect((r) => expect(r.body.code).toBe('START_IN_PAST'));
    const pub = await adm.post(`/api/v1/admin/lots/${lotId}/publish`, publishBody).expect(200);
    expect(pub.body).toMatchObject({
      status: 'PUBLISHED',
      approvedBaseTenge: 30_000_000,
      startPriceTenge: 15_900_000,
      depositTiyn: 159_000_000,
      feePercentBp: 500,
    });
    expect(pub.body.auction).toMatchObject({
      status: 'SCHEDULED',
      startPriceTenge: 15_900_000,
      startsAt: sched.startsAt,
    });
    // publishing twice is refused by the state machine
    await adm.post(`/api/v1/admin/lots/${lotId}/publish`, publishBody).expect(409);

    const guest = agentFor(ctx);
    const cat = await guest.get('/api/v1/lots?lang=ru').expect(200);
    // the demo seed already has one published flat (stage 4), this one is the second
    expect(cat.body.total).toBe(2);
    expect(cat.body.items.find((x: { id: string }) => x.id === lotId)).toMatchObject({
      id: lotId,
      startPriceTenge: 15_900_000,
      depositTiyn: 159_000_000,
      category: 'APARTMENT',
      city: 'Алматы',
      attrs: { areaM2: '61.20', rooms: 2, floor: 4, floorsTotal: 12 },
    });
    expect(cat.body.items.find((x: { id: string }) => x.id === lotId).cover.url).toContain('/api/v1/files/');

    await drain(ctx);
    const active = await ctx.prisma.user.count({ where: { status: { not: 'BANNED' } } });
    expect(await ctx.prisma.notification.count({ where: { type: 'AUCTION_SCHEDULED_DUTCH', lotId } })).toBe(active);
    await drain(ctx); // idempotent
    expect(await ctx.prisma.notification.count({ where: { type: 'AUCTION_SCHEDULED_DUTCH', lotId } })).toBe(active);
    const n = await (
      await loginAs(ctx, '930909300005', '+77000000021')
    )
      .get('/api/v1/me/notifications')
      .expect(200);
    expect(n.body.items.some((x: { type: string }) => x.type === 'AUCTION_SCHEDULED_DUTCH')).toBe(true);
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'LOT_PUBLISHED', targetId: lotId } })).toBe(
      1,
    );
  });

  it('AT25: the published card is served in 4 languages with the same price and deadline; private fields never leak', async () => {
    const s = await seller();
    const lotId = await readyLot(s);
    await s.post(`/api/v1/seller/lots/${lotId}/submit`).expect(200);
    const adm = await admin();
    await prepareForPublish(adm, lotId);
    await adm
      .post(`/api/v1/admin/lots/${lotId}/publish`, {
        approvedBaseTenge: '30000000',
        selfAdvertising: true,
        visibleFields: ['city', 'rooms', 'areaM2'],
        ...schedule(),
      })
      .expect(200);
    const guest = agentFor(ctx);
    const cards = await Promise.all(
      ['ru', 'kk', 'en', 'zh-Hans'].map((l) => guest.get(`/api/v1/lots/${lotId}?lang=${l}`).expect(200)),
    );
    expect(cards.map((c) => c.body.title)).toEqual([
      TEXTS.ru.title,
      TEXTS.kk.title,
      TEXTS.en.title,
      TEXTS['zh-Hans'].title,
    ]);
    expect(
      new Set(
        cards.map(
          (c) => `${c.body.startPriceTenge}|${c.body.auction.startsAt}|${c.body.auction.firstBidDeadlineAt}`,
        ),
      ).size,
    ).toBe(1);
    const body = JSON.stringify(cards[0].body);
    expect(body).not.toContain('ул. Абая 150');
    expect(body).not.toContain('20:316:100:200');
    expect(cards[0].body.addressPublic).toBeNull(); // hidden by the admin
    expect(cards[0].body.attrs).toEqual({ rooms: 2, areaM2: '61.20' }); // floor hidden, cadastral number private
    // AT39: the 2% choice is hidden (pricing.selfAdsEnabled = false): the flag is ignored, one 5% fee
    const view = (await adm.get(`/api/v1/admin/lots/${lotId}`).expect(200)).body;
    expect(view).toMatchObject({ feePercentBp: 500, selfAdvertising: false, pricing: { selfAdsEnabled: false } });
    // editing translations after publication bumps the card version
    await adm
      .put(`/api/v1/admin/lots/${lotId}/translations`, {
        ...TEXTS,
        en: { title: 'Two-room flat, Abai', description: 'Renovated.' },
      })
      .expect(200);
    expect((await guest.get(`/api/v1/lots/${lotId}?lang=en`).expect(200)).body).toMatchObject({
      title: 'Two-room flat, Abai',
      cardVersion: 2,
    });
  });

  it('AT23: an active quarantine blocks the flat (by cadastral number); an expired one does not; the attempt is audited', async () => {
    const s = await seller();
    const blocked = await readyLot(s, flat(DEMO_CADASTRAL.quarantined), false);
    const r = await s.post(`/api/v1/seller/lots/${blocked}/submit`).expect(409);
    expect(r.body.code).toBe('ASSET_QUARANTINED');
    expect(r.body.details.until).toMatch(/\d{2}\.\d{2}\.\d{4}/);
    expect(
      await ctx.prisma.auditEvent.count({
        where: { action: 'LOT_SUBMIT_REFUSED_QUARANTINE', targetId: blocked },
      }),
    ).toBe(1);
    const ok = await readyLot(s, flat(DEMO_CADASTRAL.quarantineExpired));
    await s.post(`/api/v1/seller/lots/${ok}/submit`).expect(200);
    // re-listing reuses the same asset; a second active lot for the same flat is refused (before the entry fee is asked for)
    const dup = await readyLot(s, flat(DEMO_CADASTRAL.quarantineExpired), false, false);
    await s
      .post(`/api/v1/seller/lots/${dup}/submit`)
      .expect(409)
      .expect((x) => expect(x.body.code).toBe('ASSET_HAS_ACTIVE_LOT'));
    const assets = await ctx.prisma.lot.findMany({
      where: { id: { in: [ok, dup] } },
      select: { assetId: true },
    });
    expect(new Set(assets.map((a) => a.assetId)).size).toBe(1);
    // quarantine is checked again at publication (e.g. it started after submission)
    const adm = await admin();
    await prepareForPublish(adm, ok);
    const asset = await ctx.prisma.asset.findUniqueOrThrow({ where: { id: assets[0].assetId } });
    await ctx.prisma.quarantine.create({
      data: {
        assetId: asset.id,
        registryKey: asset.registryKey,
        reason: 'test',
        startsAt: ctx.clock.now(),
        endsAt: new Date(ctx.clock.now().getTime() + 86_400_000),
      },
    });
    await adm
      .post(`/api/v1/admin/lots/${ok}/publish`, {
        approvedBaseTenge: '30000000',
        selfAdvertising: false,
        visibleFields: ['city'],
        ...schedule(),
      })
      .expect(409);
    ctx.clock.advance(2 * 86_400_000);
    await (
      await admin()
    )
      .post(`/api/v1/admin/lots/${ok}/publish`, {
        approvedBaseTenge: '30000000',
        selfAdvertising: false,
        visibleFields: ['city'],
        ...schedule(),
      })
      .expect(200);
  });

  it('AT24: documents and drafts are private; guests see only the public card', async () => {
    const s = await seller();
    const lotId = await readyLot(s);
    const mine = await s.get(`/api/v1/seller/lots/${lotId}`).expect(200);
    const doc = mine.body.files.find((f: { kind: string }) => f.kind === 'OWNERSHIP_DOC');
    const photo = mine.body.files.find((f: { kind: string }) => f.kind === 'PHOTO');
    await s.agent.get(doc.url).expect(200);
    ctx.clock.advance(61_000);
    const other = await loginAs(ctx, '930909300005', '+77000000021');
    await other.get(`/api/v1/files/${doc.id}/url`).expect(404);
    await other.get(`/api/v1/seller/lots/${lotId}`).expect(404);
    await other.post(`/api/v1/seller/lots/${lotId}/files`, { fileId: doc.id }).expect(404);
    await agentFor(ctx).get(`/api/v1/files/${doc.id}/url`).expect(404);
    await agentFor(ctx).get(`/api/v1/lots/${lotId}`).expect(404); // draft is not public
    await agentFor(ctx).get(photo.url).expect(200);
    // another user cannot attach the seller's file to their own lot
    const own = await other
      .post('/api/v1/seller/lots', flat('20:316:100:201'))
      .expect(201);
    await other.post(`/api/v1/seller/lots/${own.body.id}/files`, { fileId: photo.id }).expect(404);
    // user session does not open admin routes
    await s.get('/api/v1/admin/moderation').expect(401);
  });

  it('AT03: seller asks to withdraw before the first bid; admin withdraws with a reason; a lot with bids cannot be withdrawn', async () => {
    const s = await seller();
    const adm = await admin();
    const publishOne = async (cad: string) => {
      const id = await readyLot(s, flat(cad));
      await s.post(`/api/v1/seller/lots/${id}/submit`).expect(200);
      await prepareForPublish(adm, id);
      await adm
        .post(`/api/v1/admin/lots/${id}/publish`, {
          approvedBaseTenge: '30000000',
          selfAdvertising: false,
          visibleFields: ['city'],
          ...schedule(),
        })
        .expect(200);
      return id;
    };
    const lotId = await publishOne('20:316:100:300');
    await s
      .post(`/api/v1/seller/lots/${lotId}/withdraw-request`, { reason: 'Передумал продавать' })
      .expect(200);
    await s.post(`/api/v1/seller/lots/${lotId}/withdraw-request`, { reason: 'Ещё раз' }).expect(409);
    const list = await adm.get('/api/v1/admin/lots?status=PUBLISHED').expect(200);
    expect(list.body.find((l: { id: string }) => l.id === lotId).withdrawRequestedAt).toBeTruthy();
    const w = await adm
      .post(`/api/v1/admin/lots/${lotId}/withdraw`, { reason: 'Просьба продавца до первой заявки' })
      .expect(200);
    expect(w.body.status).toBe('WITHDRAWN');
    expect(w.body.auction).toMatchObject({
      status: 'WITHDRAWN',
      cancelReason: 'Просьба продавца до первой заявки',
    });
    const audit = await ctx.prisma.auditEvent.findFirstOrThrow({
      where: { action: 'LOT_WITHDRAWN', targetId: lotId },
    });
    expect(audit.reason).toBe('Просьба продавца до первой заявки');
    const left = (await agentFor(ctx).get('/api/v1/lots').expect(200)).body;
    expect(left.total).toBe(1); // only the seeded demo flat stays in the catalog
    expect(left.items.some((x: { id: string }) => x.id === lotId)).toBe(false);
    expect((await agentFor(ctx).get(`/api/v1/lots/${lotId}`).expect(200)).body.status).toBe('WITHDRAWN');
    await adm.post(`/api/v1/admin/lots/${lotId}/withdraw`, { reason: 'повтор' }).expect(409);

    const withBid = await publishOne('20:316:100:301');
    await ctx.prisma.auction.update({ where: { lotId: withBid }, data: { bidsCount: 1 } });
    await adm
      .post(`/api/v1/admin/lots/${withBid}/withdraw`, { reason: 'Просьба продавца' })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('AUCTION_HAS_BIDS'));
  });

  it('frozen seller cannot create lots; company director lists for the company', async () => {
    await ctx.prisma.user.update({
      where: { id: ids.seller },
      data: { status: 'FROZEN', frozenReason: 'Молчание по сделке' },
    });
    const s = await seller();
    await s
      .post('/api/v1/seller/lots', CARD)
      .expect(403)
      .expect((r) => expect(r.body.code).toBe('ACCOUNT_FROZEN'));
    ctx.clock.advance(61_000);
    const d = await loginAs(ctx, '910707300003', '+77000000011');
    const me = await d.get('/api/v1/me').expect(200);
    await d.post('/api/v1/me/acting-subject', { subject: me.body.organizations[0].id }).expect(200);
    const lot = await d
      .post('/api/v1/seller/lots', flat('20:316:100:400'))
      .expect(201);
    expect((await ctx.prisma.lot.findUniqueOrThrow({ where: { id: lot.body.id } })).sellerOrgId).toBe(
      me.body.organizations[0].id,
    );
  });

  it('calendar lists scheduled auctions in a range', async () => {
    const s = await seller();
    const adm = await admin();
    const id = await readyLot(s);
    await s.post(`/api/v1/seller/lots/${id}/submit`).expect(200);
    await prepareForPublish(adm, id);
    const sched = schedule();
    await adm
      .post(`/api/v1/admin/lots/${id}/publish`, {
        approvedBaseTenge: '30000000',
        selfAdvertising: false,
        visibleFields: ['city'],
        ...sched,
      })
      .expect(200);
    const from = new Date(ctx.clock.now().getTime()).toISOString();
    const to = new Date(ctx.clock.now().getTime() + 7 * 86_400_000).toISOString();
    const cal = await adm.get(`/api/v1/admin/calendar?from=${from}&to=${to}`).expect(200);
    expect(cal.body).toHaveLength(2); // this lot and the seeded demo flat
    expect(cal.body.find((x: { lotId: string }) => x.lotId === id)).toMatchObject({ lotId: id, startsAt: sched.startsAt, startPriceTenge: 15_900_000 });
  });
});
