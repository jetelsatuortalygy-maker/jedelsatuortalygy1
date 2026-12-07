import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { ASSET_DOCS } from '@jso/shared';
import { adminLogin, agentFor, drain, flushRedis, lastCode, loginAs, mvpAuction, mvpSettings, payListingFee, resetDb, seedDemo, createTestApp, type Agent, type TestCtx } from './helpers';
import { AuctionEngine } from '../src/modules/auctions/auction.engine';
import { LedgerService } from '../src/modules/ledger/ledger.service';
import { CryptoService } from '../src/common/crypto/crypto.service';
import { DEMO_BANK, DEMO_ORG } from '../src/seed/demo-accounts';
import { DEMO_CADASTRAL } from '../src/seed/demo-lots';
import { simulatedName } from '../src/providers/identity/simulator.fixtures';

/** Stage 12 — banks (docs/08 §4, guide stage-12-banks §7). */
const BANK = ['860606400019', '+77000000013'] as const;
const SELLER = ['880808400000', '+77000000010'] as const;
const DIRECTOR = ['910707300003', '+77000000011'] as const;
const B1 = ['930909300005', '+77000000021'] as const;
const B4 = ['990101300013', '+77000000024'] as const;
const LICENSE = DEMO_BANK.licenseNo;
const BASE = 20_000_000;
const FEE_TIYN = 50_000_000;

let cad = 0;
/** A pledged flat: a fresh cadastral number every time (one active lot per asset). */
const flat = (over: Record<string, unknown> = {}) => ({
  category: 'APARTMENT',
  city: 'Алматы',
  addressPublic: 'Бостандыкский р-н',
  addressFull: 'Алматы, ул. Тимирязева 42, кв. 17',
  attrs: { cadastralNumber: `20:316:400:${String(100 + ++cad).padStart(3, '0')}`, areaM2: '54,3', rooms: 2, floor: 5, floorsTotal: 9 },
  proposedBaseTenge: String(BASE),
  title: 'Двухкомнатная квартира, Тимирязева',
  description: 'Квартира в хорошем состоянии, документы в порядке.',
  ...over,
});
const TEXTS = {
  ru: { title: 'Квартира', description: 'Описание.' },
  kk: { title: 'Пәтер', description: 'Сипаттама.' },
  en: { title: 'Flat', description: 'Description.' },
  'zh-Hans': { title: '公寓', description: '描述。' },
};
const PLEDGE_DOCS = ['pledge_agreement', 'enforcement_basis', 'default_notice'];

describe('stage 12: banks', () => {
  let ctx: TestCtx;
  let ids: Record<string, string>;
  let jpeg: Buffer;
  let fp = 0;
  const pdf = Buffer.from('%PDF-1.4\n%%EOF\n');

  beforeAll(async () => {
    ctx = await createTestApp();
    jpeg = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#335577' } }).jpeg().toBuffer();
  });
  afterAll(async () => ctx.close());
  beforeEach(async () => {
    ctx.clock.reset();
    await resetDb(ctx);
    await flushRedis(ctx);
    ids = await seedDemo(ctx);
    await mvpSettings(ctx);
  });

  const key = () => ({ 'Idempotency-Key': randomUUID() });
  /** Every sign-in uses a new device and waits out the SMS resend interval. */
  const login = (who: readonly [string, string]) => {
    ctx.clock.advance(61_000);
    return loginAs(ctx, who[0], who[1], `fp-bank-${++fp}`);
  };
  const admin = () => adminLogin(ctx, '850515400002');
  const ledger = () => ctx.get(LedgerService);
  const del = (a: Agent, url: string, body: unknown) => a.agent.delete(url).set('X-CSRF-Token', a.csrf()).send(body as object);

  async function upload(a: Agent, kind: string, body: Buffer, name: string) {
    const r = await a.agent.post('/api/v1/files').set('X-CSRF-Token', a.csrf()).field('kind', kind).attach('file', body, name).expect(201);
    return r.body.id as string;
  }

  /** The employee adds the bank by its БИН as the director (simulator fixture), asking for the bank status. */
  async function addBank(employee: Agent): Promise<string> {
    const r = await employee.post('/api/v1/organizations', { bin: DEMO_BANK.bin, bank: true }).expect(201);
    expect(r.body).toMatchObject({ name: DEMO_BANK.name, role: 'DIRECTOR', status: 'ACTIVE', kind: 'COMPANY', bankRequested: true });
    return r.body.organizationId as string;
  }
  const accredit = (adm: Agent, orgId: string) => adm.post(`/api/v1/admin/organizations/${orgId}/bank`, { licenseNo: LICENSE, reason: 'Лицензия проверена в реестре АРРФР' });
  const actAs = (a: Agent, subject: string) => a.post('/api/v1/me/acting-subject', { subject }).expect(200);

  /** A bank employee acting for an accredited bank. */
  async function bankReady(): Promise<{ employee: Agent; orgId: string; adm: Agent }> {
    const employee = await login(BANK);
    const orgId = await addBank(employee);
    const adm = await admin();
    await accredit(adm, orgId).expect(200);
    await actAs(employee, orgId);
    return { employee, orgId, adm };
  }

  /** Draft → photo → the category's ★ documents (+ the given ones) → sent. Returns the lot id. */
  async function submitted(a: Agent, body: Record<string, unknown>, extraDocs: string[], opts: { pay?: boolean } = {}) {
    const id = (await a.post('/api/v1/seller/lots', body).expect(201)).body.id as string;
    await a.post(`/api/v1/seller/lots/${id}/files`, { fileId: await upload(a, 'PHOTO', jpeg, 'p.jpg') }).expect(201);
    for (const docType of [...ASSET_DOCS.APARTMENT.filter((d) => d.required).map((d) => d.type), ...extraDocs])
      await a.post(`/api/v1/seller/lots/${id}/files`, { fileId: await upload(a, 'OWNERSHIP_DOC', pdf, `${docType}.pdf`), docType }).expect(201);
    if (opts.pay) await payListingFee(a, id);
    await a.post(`/api/v1/seller/lots/${id}/submit`).expect(200);
    return id;
  }

  /** The moderator ticks every item (category + basis), adds the translations and publishes in two days. */
  async function publish(adm: Agent, id: string) {
    const v = (await adm.get(`/api/v1/admin/lots/${id}`).expect(200)).body;
    const all = [...v.checklist, ...v.saleBasisChecklist] as Array<{ id: string }>;
    await adm.put(`/api/v1/admin/lots/${id}/checklist`, { items: Object.fromEntries(all.map((c) => [c.id, true])) }).expect(200);
    await adm.put(`/api/v1/admin/lots/${id}/translations`, TEXTS).expect(200);
    const startsAt = new Date(ctx.clock.now().getTime() + 2 * 86_400_000);
    return adm
      .post(`/api/v1/admin/lots/${id}/publish`, {
        approvedBaseTenge: String(BASE),
        selfAdvertising: false,
        visibleFields: v.publicFields,
        startsAt: startsAt.toISOString(),
        firstBidDeadlineAt: new Date(startsAt.getTime() + 30 * 60_000).toISOString(),
      })
      .expect(200);
  }

  it('AT38: the employee adds the bank, the admin accredits it, a pledged flat goes without the entry fee, needs its own documents and checklist, and is shown with the bank badge and filter', async () => {
    const employee = await login(BANK);
    const orgId = await addBank(employee);
    let me = (await employee.get('/api/v1/me').expect(200)).body;
    expect(me.organizations).toEqual([expect.objectContaining({ id: orgId, kind: 'COMPANY', bankRequested: true, role: 'DIRECTOR', status: 'ACTIVE' })]);
    await actAs(employee, orgId);
    // Not accredited yet: the bank bases are refused by the server, whatever the client shows.
    expect((await employee.post('/api/v1/seller/lots', flat({ saleBasis: 'PLEDGE' })).expect(403)).body).toMatchObject({ code: 'SALE_BASIS_NOT_ALLOWED', details: { saleBasis: 'PLEDGE' } });

    // The admin sees the request in the «Банки» tab and accredits the organization.
    const adm = await admin();
    const requested = (await adm.get('/api/v1/admin/organizations?kind=BANK_REQUESTED').expect(200)).body;
    expect(requested.items).toEqual([expect.objectContaining({ id: orgId, kind: 'COMPANY', name: DEMO_BANK.name })]);
    expect(requested.items[0].bankRequestedAt).not.toBeNull();
    expect((await adm.post(`/api/v1/admin/organizations/${orgId}/bank`, { licenseNo: LICENSE }).expect(400)).body.code).toBe('VALIDATION_FAILED');
    const card = (await accredit(adm, orgId).expect(200)).body;
    expect(card).toMatchObject({ id: orgId, kind: 'BANK', bankRequestedAt: null, bank: { licenseNo: LICENSE, accreditedBy: expect.any(String) } });
    expect((await accredit(adm, orgId).expect(409)).body.code).toBe('ORG_ALREADY_BANK');
    expect((await adm.get('/api/v1/admin/organizations?kind=BANK_REQUESTED').expect(200)).body.items).toEqual([]);
    expect((await adm.get('/api/v1/admin/organizations?kind=BANK').expect(200)).body.items.map((o: { id: string }) => o.id)).toEqual([orgId]);
    const audit = await ctx.prisma.auditEvent.findFirstOrThrow({ where: { action: 'ORG_BANK_ACCREDITED', targetId: orgId } });
    expect(audit).toMatchObject({ actorUserId: ids.admin1, reason: 'Лицензия проверена в реестре АРРФР' });
    await drain(ctx);
    const notes = (await employee.get('/api/v1/me/notifications').expect(200)).body.items as Array<{ type: string }>;
    expect(notes.some((n) => n.type === 'BANK_ACCREDITED')).toBe(true);
    me = (await employee.get('/api/v1/me').expect(200)).body;
    expect(me.organizations[0]).toMatchObject({ kind: 'BANK', bankRequested: false });

    // A pledged flat: the pledge documents are added to the list; no entry fee is asked.
    const draft = (await employee.post('/api/v1/seller/lots', flat({ saleBasis: 'PLEDGE' })).expect(201)).body;
    expect(draft).toMatchObject({ saleBasis: 'PLEDGE', sellerOrgId: orgId });
    expect(draft.docTypes.map((d: { type: string }) => d.type)).toEqual(expect.arrayContaining([...PLEDGE_DOCS, 'valuation_report', 'title_doc']));
    const id = draft.id as string;
    const fee0 = (await employee.get(`/api/v1/lots/${id}/listing-fee`).expect(200)).body;
    expect(fee0).toMatchObject({ required: false, payable: false, status: 'NONE', amountTiyn: 0, waiveReason: 'BANK' });
    await employee.post(`/api/v1/seller/lots/${id}/files`, { fileId: await upload(employee, 'PHOTO', jpeg, 'p.jpg') }).expect(201);
    for (const d of ASSET_DOCS.APARTMENT.filter((x) => x.required))
      await employee.post(`/api/v1/seller/lots/${id}/files`, { fileId: await upload(employee, 'OWNERSHIP_DOC', pdf, 'a.pdf'), docType: d.type }).expect(201);
    expect((await employee.post(`/api/v1/seller/lots/${id}/submit`).expect(400)).body).toMatchObject({ code: 'LOT_DOCUMENTS_REQUIRED', details: { missing: PLEDGE_DOCS } });
    for (const docType of PLEDGE_DOCS)
      await employee.post(`/api/v1/seller/lots/${id}/files`, { fileId: await upload(employee, 'OWNERSHIP_DOC', pdf, `${docType}.pdf`), docType }).expect(201);
    expect((await employee.post(`/api/v1/seller/lots/${id}/submit`).expect(200)).body.status).toBe('SUBMITTED');
    const fee = await ctx.prisma.listingFee.findFirstOrThrow({ where: { lotId: id } });
    expect(fee).toMatchObject({ status: 'WAIVED', waiveReason: 'BANK', amountTiyn: 0n, userId: ids.bank });
    expect(await ctx.prisma.payment.count({ where: { listingFeeId: fee.id } })).toBe(0);
    expect(await ctx.prisma.journalEntry.count({ where: { refId: fee.id } })).toBe(0);

    // Moderation: the bank filter of the queue, the basis block, publication needs the basis items too.
    const queue = (await adm.get('/api/v1/admin/moderation?bankOnly=true').expect(200)).body;
    const queueIds = (Array.isArray(queue) ? queue : queue.items).map((l: { id: string }) => l.id);
    expect(queueIds).toEqual([id]);
    const full = (await adm.get('/api/v1/admin/moderation').expect(200)).body;
    expect((Array.isArray(full) ? full : full.items).length).toBeGreaterThan(1);
    const view = (await adm.get(`/api/v1/admin/lots/${id}`).expect(200)).body;
    expect(view).toMatchObject({ saleBasis: 'PLEDGE', missingDocs: [], seller: { org: { id: orgId, kind: 'BANK', bankLicenseNo: LICENSE } } });
    expect(view.saleBasisChecklist.map((c: { id: string; checked: boolean }) => [c.id, c.checked])).toEqual([
      ['basis_bank_right', false],
      ['basis_pledgor_notified', false],
    ]);
    expect(view.listingFee).toMatchObject({ status: 'WAIVED', waiveReason: 'BANK' });
    const own = Object.fromEntries((view.checklist as Array<{ id: string }>).map((c) => [c.id, true]));
    await adm.put(`/api/v1/admin/lots/${id}/checklist`, { items: own }).expect(200);
    await adm.put(`/api/v1/admin/lots/${id}/translations`, TEXTS).expect(200);
    const startsAt = new Date(ctx.clock.now().getTime() + 2 * 86_400_000);
    const body = { approvedBaseTenge: String(BASE), selfAdvertising: false, visibleFields: view.publicFields, startsAt: startsAt.toISOString(), firstBidDeadlineAt: new Date(startsAt.getTime() + 30 * 60_000).toISOString() };
    expect((await adm.post(`/api/v1/admin/lots/${id}/publish`, body).expect(400)).body).toMatchObject({ code: 'CHECKLIST_INCOMPLETE', details: { missing: ['basis_bank_right', 'basis_pledgor_notified'] } });
    expect((await publish(adm, id)).body.status).toBe('PUBLISHED');

    // Catalog: the badge with the bank's name (public), the filter; the employee's name never appears.
    const guest = agentFor(ctx);
    const banks = (await guest.get('/api/v1/lots?bankOnly=true').expect(200)).body;
    expect(banks.items.map((l: { id: string }) => l.id)).toEqual([id]);
    expect(banks.items[0]).toMatchObject({ saleBasis: 'PLEDGE', seller: { kind: 'BANK', name: DEMO_BANK.name } });
    const all = (await guest.get('/api/v1/lots').expect(200)).body;
    expect(all.items.length).toBeGreaterThan(1);
    for (const l of all.items as Array<{ id: string; seller: unknown; saleBasis: string }>)
      if (l.id !== id) expect(l).toMatchObject({ seller: null, saleBasis: 'OWNER' });
    const pub = (await guest.get(`/api/v1/lots/${id}?lang=kk`).expect(200)).body;
    expect(pub).toMatchObject({ saleBasis: 'PLEDGE', seller: { kind: 'BANK', name: DEMO_BANK.name } });
    expect(JSON.stringify(pub)).not.toContain(simulatedName(BANK[0]));
    expect(JSON.stringify(banks)).not.toContain(simulatedName(BANK[0]));
    // An ordinary seller's name is never public either.
    const seeded = await ctx.prisma.auction.findFirstOrThrow({ where: { lot: { asset: { registryKey: DEMO_CADASTRAL.published } } } });
    const ordinary = (await guest.get(`/api/v1/lots/${seeded.lotId}`).expect(200)).body;
    expect(ordinary.seller).toBeNull();
    expect(JSON.stringify(ordinary)).not.toContain(simulatedName(SELLER[0]));

    // «Мои лоты» of the bank: the portfolio summary (for an organization only).
    const portfolio = (await employee.get('/api/v1/me/seller/portfolio').expect(200)).body;
    expect(portfolio).toMatchObject({ organization: { id: orgId, kind: 'BANK', name: DEMO_BANK.name }, baseTotalTenge: BASE, soldTotalTenge: 0, soldCount: 0, dealsOpen: 0 });
    expect(portfolio.byStatus).toMatchObject({ PUBLISHED: 1, SUBMITTED: 0, DRAFT: 0 });
    await actAs(employee, 'PERSON');
    expect((await employee.get('/api/v1/me/seller/portfolio').expect(403)).body.code).toBe('ORG_NOT_MEMBER');
  });

  it('a representative of the bank joins with a power of attorney and sells for it; the bank pays no fee on ordinary lots either', async () => {
    const { orgId, adm } = await bankReady();
    const rep = await login(B4);
    const r = await rep.post('/api/v1/organizations', { bin: DEMO_BANK.bin, bank: true }).expect(201);
    // Already a bank: no new request.
    expect(r.body).toMatchObject({ organizationId: orgId, role: 'REPRESENTATIVE', status: 'AWAITING_POA', kind: 'BANK', bankRequested: false });
    expect((await rep.post('/api/v1/me/acting-subject', { subject: orgId }).expect(403)).body.code).toBe('ORG_NOT_MEMBER');
    const poa = await upload(rep, 'POA', pdf, 'poa.pdf');
    await rep.post(`/api/v1/organizations/${orgId}/representatives`, { poaFileId: poa, validUntil: '2030-01-01' }).expect(201);
    const queue = (await adm.get('/api/v1/admin/organizations/members').expect(200)).body as Array<{ memberId: string; org: { id: string; kind: string } }>;
    const mine = queue.filter((q) => q.org.id === orgId);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.org.kind).toBe('BANK');
    await adm.post(`/api/v1/admin/organizations/members/${mine[0]!.memberId}/approve`, { reason: 'Доверенность банка проверена' }).expect(200);
    await actAs(rep, orgId);
    const id = await submitted(rep, flat({ saleBasis: 'BANK_OWNED' }), ['balance_cert']);
    const owner = await submitted(rep, flat(), []);
    for (const lotId of [id, owner])
      expect(await ctx.prisma.listingFee.findFirstOrThrow({ where: { lotId } })).toMatchObject({ status: 'WAIVED', waiveReason: 'BANK', userId: ids.buyer4 });
    expect(await ctx.prisma.lot.findUniqueOrThrow({ where: { id } })).toMatchObject({ saleBasis: 'BANK_OWNED', sellerOrgId: orgId, sellerUserId: ids.buyer4 });
    // The organization card shows the employees, the lots by basis and the history.
    const card = (await adm.get(`/api/v1/admin/organizations/${orgId}`).expect(200)).body;
    expect(card.members).toHaveLength(2);
    expect(card.openBankLots).toBe(1);
    expect(card.history.map((h: { action: string }) => h.action)).toEqual(expect.arrayContaining(['ORG_BANK_REQUESTED', 'ORG_BANK_ACCREDITED']));
  });

  it('a person or an ordinary company can never sell on a bank basis: create, update, documents and the admin change are refused', async () => {
    const seller = await login(SELLER);
    for (const saleBasis of ['PLEDGE', 'BANK_OWNED'])
      expect((await seller.post('/api/v1/seller/lots', flat({ saleBasis })).expect(403)).body.code).toBe('SALE_BASIS_NOT_ALLOWED');
    const own = (await seller.post('/api/v1/seller/lots', flat()).expect(201)).body;
    expect(own.saleBasis).toBe('OWNER');
    expect((await seller.patch(`/api/v1/seller/lots/${own.id}`, { saleBasis: 'PLEDGE' }).expect(403)).body.code).toBe('SALE_BASIS_NOT_ALLOWED');
    // A document of the pledge basis does not belong to an ordinary lot.
    expect((await seller.post(`/api/v1/seller/lots/${own.id}/files`, { fileId: await upload(seller, 'OWNERSHIP_DOC', pdf, 'p.pdf'), docType: 'pledge_agreement' }).expect(400)).body.code).toBe('INVALID_DOC_TYPE');

    const director = await login(DIRECTOR);
    const company = (await director.get('/api/v1/me').expect(200)).body.organizations[0];
    expect(company).toMatchObject({ kind: 'COMPANY', bankRequested: false });
    await actAs(director, company.id);
    expect((await director.post('/api/v1/seller/lots', flat({ saleBasis: 'BANK_OWNED' })).expect(403)).body.code).toBe('SALE_BASIS_NOT_ALLOWED');
    const companyLot = await submitted(director, flat(), [], { pay: true });
    const adm = await admin();
    expect((await adm.put(`/api/v1/admin/lots/${companyLot}/sale-basis`, { saleBasis: 'PLEDGE', reason: 'Проверка' }).expect(403)).body.code).toBe('SALE_BASIS_NOT_ALLOWED');
    // The database keeps a bank basis away from a person's lot even past the server.
    await expect(ctx.prisma.lot.update({ where: { id: own.id }, data: { saleBasis: 'PLEDGE' } })).rejects.toThrow();
  });

  it('revoking the bank status: refused while a bank lot is open; after it new lots pay the fee and the pledge basis is closed, sent lots stay free', async () => {
    const { employee, orgId, adm } = await bankReady();
    const pledged = (await employee.post('/api/v1/seller/lots', flat({ saleBasis: 'PLEDGE' })).expect(201)).body.id as string;
    const sent = await submitted(employee, flat(), []);
    const reason = { reason: 'Лицензия отозвана регулятором' };
    expect((await del(adm, `/api/v1/admin/organizations/${orgId}/bank`, reason).expect(409)).body).toMatchObject({ code: 'BANK_HAS_ACTIVE_LOTS', details: { lots: 1 } });
    expect((await del(adm, `/api/v1/admin/organizations/${orgId}/bank`, {}).expect(400)).body.code).toBe('VALIDATION_FAILED');
    // The draft goes back to an ordinary sale: nothing holds the status any more.
    await employee.patch(`/api/v1/seller/lots/${pledged}`, { saleBasis: 'OWNER' }).expect(200);
    const card = (await del(adm, `/api/v1/admin/organizations/${orgId}/bank`, reason).expect(200)).body;
    expect(card).toMatchObject({ kind: 'COMPANY', bank: null });
    expect((await del(adm, `/api/v1/admin/organizations/${orgId}/bank`, reason).expect(409)).body.code).toBe('ORG_NOT_BANK');
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'ORG_BANK_REVOKED', targetId: orgId, reason: reason.reason } })).toBe(1);
    await drain(ctx);
    expect(((await employee.get('/api/v1/me/notifications').expect(200)).body.items as Array<{ type: string }>).some((n) => n.type === 'BANK_REVOKED')).toBe(true);

    // The lot sent while a bank keeps its exemption; new ones pay; the bank bases are closed.
    expect(await ctx.prisma.listingFee.findFirstOrThrow({ where: { lotId: sent } })).toMatchObject({ status: 'WAIVED', waiveReason: 'BANK' });
    expect((await employee.patch(`/api/v1/seller/lots/${pledged}`, { saleBasis: 'PLEDGE' }).expect(403)).body.code).toBe('SALE_BASIS_NOT_ALLOWED');
    expect((await employee.post('/api/v1/seller/lots', flat({ saleBasis: 'PLEDGE' })).expect(403)).body.code).toBe('SALE_BASIS_NOT_ALLOWED');
    const fee = (await employee.get(`/api/v1/lots/${pledged}/listing-fee`).expect(200)).body;
    expect(fee).toMatchObject({ required: true, amountTiyn: FEE_TIYN });
    await employee.post(`/api/v1/seller/lots/${pledged}/files`, { fileId: await upload(employee, 'PHOTO', jpeg, 'p.jpg') }).expect(201);
    for (const d of ASSET_DOCS.APARTMENT.filter((x) => x.required))
      await employee.post(`/api/v1/seller/lots/${pledged}/files`, { fileId: await upload(employee, 'OWNERSHIP_DOC', pdf, 'a.pdf'), docType: d.type }).expect(201);
    expect((await employee.post(`/api/v1/seller/lots/${pledged}/submit`).expect(400)).body.code).toBe('LISTING_FEE_REQUIRED');
    // The catalog no longer counts it as a bank.
    expect((await agentFor(ctx).get('/api/v1/lots?bankOnly=true').expect(200)).body.items).toEqual([]);
  });

  it('the bank never bids on its own lot; as a buyer in another auction it is admitted on behalf of the organization', async () => {
    const { employee, orgId, adm } = await bankReady();
    const id = await submitted(employee, flat({ saleBasis: 'PLEDGE' }), PLEDGE_DOCS);
    await publish(adm, id);
    const own = await ctx.prisma.auction.findUniqueOrThrow({ where: { lotId: id } });
    const ACCEPT = { acceptDepositTerms: true, acceptPublicOffer: true };
    for (const subject of [orgId, 'PERSON']) {
      await actAs(employee, subject);
      expect((await employee.get(`/api/v1/auctions/${own.id}/participation`).expect(200)).body.blocked).toBe('SELLER_CANNOT_PARTICIPATE');
      expect((await employee.post(`/api/v1/auctions/${own.id}/participation`, ACCEPT).expect(403)).body.code).toBe('SELLER_CANNOT_PARTICIPATE');
    }
    // Another employee of the bank, acting as a person, is refused too.
    const rep = await login(B4);
    await rep.post('/api/v1/organizations', { bin: DEMO_BANK.bin }).expect(201);
    const poa = await upload(rep, 'POA', pdf, 'poa.pdf');
    await rep.post(`/api/v1/organizations/${orgId}/representatives`, { poaFileId: poa, validUntil: '2030-01-01' }).expect(201);
    const m = ((await adm.get('/api/v1/admin/organizations/members').expect(200)).body as Array<{ memberId: string; org: { id: string } }>).find((q) => q.org.id === orgId)!;
    await adm.post(`/api/v1/admin/organizations/members/${m.memberId}/approve`, { reason: 'Доверенность проверена' }).expect(200);
    expect((await rep.post(`/api/v1/auctions/${own.id}/participation`, ACCEPT).expect(403)).body.code).toBe('SELLER_CANNOT_PARTICIPATE');

    // In somebody else's auction the bank is an ordinary buyer, admitted for the organization.
    const other = await ctx.prisma.auction.findFirstOrThrow({ where: { lot: { asset: { registryKey: DEMO_CADASTRAL.published } } } });
    await actAs(employee, orgId);
    const p = await employee.post(`/api/v1/auctions/${other.id}/participation`, ACCEPT).expect(200);
    const d = await employee.post(`/api/v1/participations/${p.body.id}/deposit`, {}, key()).expect(200);
    await employee.post(`/api/v1/demo/pay/${String(d.body.redirectUrl).split('/').pop()}`, { action: 'success' }).expect(200);
    const part = await ctx.prisma.participation.findUniqueOrThrow({ where: { id: p.body.id } });
    expect(part).toMatchObject({ status: 'ADMITTED', userId: ids.bank, actingOrgId: orgId });
    const list = (await adm.get(`/api/v1/admin/lots/${other.lotId}/participations`).expect(200)).body as Array<Record<string, unknown>>;
    expect(JSON.stringify(list)).toContain(DEMO_BANK.name);
    await drain(ctx);
    expect((await ledger().reconcile()).ok).toBe(true);
  });

  it('a bank seller refuses the deal: its БИН is banned and the flat quarantined like any company; no entry fee — nothing kept, no fee entries', async () => {
    const { employee, orgId, adm } = await bankReady();
    const id = await submitted(employee, flat({ saleBasis: 'PLEDGE' }), PLEDGE_DOCS);
    await publish(adm, id);
    const auction = await ctx.prisma.auction.findUniqueOrThrow({ where: { lotId: id } });
    // One buyer is admitted, then the auction starts at once (the MVP scenario of the test helpers).
    const buyer = await login(B1);
    const p = await buyer.post(`/api/v1/auctions/${auction.id}/participation`, { acceptDepositTerms: true, acceptPublicOffer: true }).expect(200);
    const d = await buyer.post(`/api/v1/participations/${p.body.id}/deposit`, {}, key()).expect(200);
    await buyer.post(`/api/v1/demo/pay/${String(d.body.redirectUrl).split('/').pop()}`, { action: 'success' }).expect(200);
    await mvpAuction(ctx, auction.id);
    const engine = ctx.get(AuctionEngine);
    ctx.clock.advance(1500);
    await engine.tick();
    const started = await ctx.prisma.auction.findUniqueOrThrow({ where: { id: auction.id } });
    const price = Number(started.startPriceTenge);
    await buyer.post(`/api/v1/auctions/${auction.id}/bids`, { expectedVersion: started.version, amountTenge: price }, key()).expect(201);
    ctx.clock.advance(50_001);
    expect(await engine.tick()).toBe(1);
    await drain(ctx);
    const deal = await ctx.prisma.deal.findFirstOrThrow({ where: { auctionId: auction.id } });
    expect(deal).toMatchObject({ status: 'AWAITING_SELLER', sellerUserId: ids.bank, sellerOrgId: orgId });
    // The deal card and the protocol name the basis and the bank.
    const seen = (await employee.get(`/api/v1/deals/${deal.id}`).expect(200)).body;
    expect(seen).toMatchObject({ saleBasis: 'PLEDGE', sellerBank: DEMO_BANK.name });
    const protocol = (await ctx.prisma.auctionProtocol.findUniqueOrThrow({ where: { auctionId: auction.id } })).json as Record<string, unknown>;
    expect(protocol).toMatchObject({ saleBasis: 'PLEDGE', sellerBank: DEMO_BANK.name });

    const feeEntries = () => ctx.prisma.journalEntry.count({ where: { type: { startsWith: 'LISTING_FEE' } } });
    const feeEntriesBefore = await feeEntries();
    await employee.post(`/api/v1/deals/${deal.id}/refuse/code`, { role: 'SELLER' }).expect(200);
    const code = await lastCode(ctx, BANK[1]);
    expect((await employee.post(`/api/v1/deals/${deal.id}/refuse`, { code }, key()).expect(200)).body.status).toBe('SELLER_REFUSED');

    const binHash = ctx.get(CryptoService).hash('bin', DEMO_BANK.bin);
    const incidents = await ctx.prisma.incident.findMany();
    expect(incidents).toEqual([expect.objectContaining({ type: 'SELLER_REFUSAL', dealId: deal.id, subjectType: 'BIN', subjectHash: binHash, actorUserId: ids.bank })]);
    expect(await ctx.prisma.blacklistedEntity.findMany({ where: { incidentId: incidents[0]!.id } })).toEqual([expect.objectContaining({ subjectType: 'BIN', subjectHash: binHash, permanent: true })]);
    expect(await ctx.prisma.quarantine.count({ where: { incidentId: incidents[0]!.id } })).toBe(1);
    // No entry fee: it stays WAIVED, nothing is kept, no fee entries, no compensation to the buyer.
    const fee = await ctx.prisma.listingFee.findFirstOrThrow({ where: { lotId: id } });
    expect(fee).toMatchObject({ status: 'WAIVED', waiveReason: 'BANK', amountTiyn: 0n });
    expect(await feeEntries()).toBe(feeEntriesBefore);
    expect(await ctx.prisma.journalEntry.count({ where: { type: 'LISTING_FEE_FORFEIT' } })).toBe(0);
    expect(await ctx.prisma.journalEntry.count({ where: { refId: fee.id } })).toBe(0);
    const audit = await ctx.prisma.auditEvent.findFirstOrThrow({ where: { action: 'DEAL_SELLER_REFUSED' } });
    expect(audit.dataJson).toMatchObject({ bannedSubjectType: 'BIN', sellerOrgId: orgId });
    // The bank is banned: nobody acts for it; the employee as a person is not banned.
    const again = await login(BANK);
    expect((await again.post('/api/v1/me/acting-subject', { subject: orgId }).expect(403)).body.code).toBe('ACCOUNT_BANNED');
    expect((await again.get('/api/v1/me').expect(200)).body.status).toBe('ACTIVE');
    await drain(ctx);
    expect((await ledger().reconcile()).ok).toBe(true);
    // The buyer's deposit goes back as after any seller refusal.
    expect((await ctx.prisma.participation.findUniqueOrThrow({ where: { id: p.body.id } })).status).toBe('REFUNDED');
  });

  it('the buyer of a pledged flat defaults and there is no runner-up: the new sale cycle keeps the basis, the bank and the waived fee (guide §8)', async () => {
    const { employee, orgId, adm } = await bankReady();
    const id = await submitted(employee, flat({ saleBasis: 'PLEDGE' }), PLEDGE_DOCS);
    await publish(adm, id);
    const auction = await ctx.prisma.auction.findUniqueOrThrow({ where: { lotId: id } });
    const buyer = await login(B1);
    const p = await buyer.post(`/api/v1/auctions/${auction.id}/participation`, { acceptDepositTerms: true, acceptPublicOffer: true }).expect(200);
    const d = await buyer.post(`/api/v1/participations/${p.body.id}/deposit`, {}, key()).expect(200);
    await buyer.post(`/api/v1/demo/pay/${String(d.body.redirectUrl).split('/').pop()}`, { action: 'success' }).expect(200);
    await mvpAuction(ctx, auction.id);
    const engine = ctx.get(AuctionEngine);
    ctx.clock.advance(1500);
    await engine.tick();
    const started = await ctx.prisma.auction.findUniqueOrThrow({ where: { id: auction.id } });
    await buyer.post(`/api/v1/auctions/${auction.id}/bids`, { expectedVersion: started.version, amountTenge: Number(started.startPriceTenge) }, key()).expect(201);
    ctx.clock.advance(50_001);
    expect(await engine.tick()).toBe(1);
    await drain(ctx);
    const deal = await ctx.prisma.deal.findFirstOrThrow({ where: { auctionId: auction.id } });
    await employee.post(`/api/v1/deals/${deal.id}/agree`, {}, key()).expect(200);
    // The buyer refuses; two administrators confirm the default. Nobody else bid, so the flat goes back to moderation.
    await buyer.post(`/api/v1/deals/${deal.id}/refuse/code`, { role: 'BUYER' }).expect(200);
    await buyer.post(`/api/v1/deals/${deal.id}/buyer-refuse`, { code: await lastCode(ctx, B1[1]) }, key()).expect(200);
    const r = await adm.post(`/api/v1/admin/deals/${deal.id}/default`, { percent: 100, reason: 'Отказ покупателя' }, key()).expect(200);
    const a2 = await adminLogin(ctx, '920303300009');
    await a2.post(`/api/v1/admin/approvals/${r.body.approvalId}/decide`, { approve: true }, key()).expect(200);

    expect((await ctx.prisma.lot.findUniqueOrThrow({ where: { id } })).status).toBe('CLOSED');
    const next = await ctx.prisma.lot.findFirstOrThrow({ where: { previousLotId: id } });
    expect(next).toMatchObject({ status: 'SUBMITTED', saleBasis: 'PLEDGE', sellerOrgId: orgId, sellerUserId: ids.bank });
    // Still free of the entry fee, still the bank's pledged property in moderation (with the basis items to tick).
    expect(await ctx.prisma.listingFee.findFirstOrThrow({ where: { lotId: next.id } })).toMatchObject({ status: 'WAIVED', waiveReason: 'BANK', amountTiyn: 0n });
    const card = (await adm.get(`/api/v1/admin/lots/${next.id}`).expect(200)).body;
    expect(card).toMatchObject({ saleBasis: 'PLEDGE', seller: { org: { id: orgId, kind: 'BANK' } } });
    expect((card.saleBasisChecklist as Array<{ id: string }>).map((c) => c.id)).toEqual(['basis_bank_right', 'basis_pledgor_notified']);
    // A pledged lot keeps the bank status: it cannot be revoked while the new cycle is open.
    expect((await del(adm, `/api/v1/admin/organizations/${orgId}/bank`, { reason: 'Проверка' }).expect(409)).body.code).toBe('BANK_HAS_ACTIVE_LOTS');
    await drain(ctx);
    expect((await ledger().reconcile()).ok).toBe(true);
  });

  it('the admin changes the basis of a lot in moderation with a reason; the old basis items are cleared and the new documents are asked', async () => {
    const { employee, adm } = await bankReady();
    const id = await submitted(employee, flat({ saleBasis: 'PLEDGE' }), PLEDGE_DOCS);
    const v = (await adm.get(`/api/v1/admin/lots/${id}`).expect(200)).body;
    await adm.put(`/api/v1/admin/lots/${id}/checklist`, { items: { [v.checklist[0].id]: true, basis_bank_right: true } }).expect(200);
    expect((await adm.put(`/api/v1/admin/lots/${id}/sale-basis`, { saleBasis: 'BANK_OWNED' }).expect(400)).body.code).toBe('VALIDATION_FAILED');
    const after = (await adm.put(`/api/v1/admin/lots/${id}/sale-basis`, { saleBasis: 'BANK_OWNED', reason: 'Имущество уже на балансе банка' }).expect(200)).body;
    expect(after).toMatchObject({ saleBasis: 'BANK_OWNED', missingDocs: ['balance_cert'] });
    expect(after.saleBasisChecklist).toEqual([expect.objectContaining({ id: 'basis_bank_balance', checked: false })]);
    expect(after.checklist[0].checked).toBe(true);
    const lot = await ctx.prisma.lot.findUniqueOrThrow({ where: { id } });
    expect(lot.moderationChecklistJson).not.toHaveProperty('basis_bank_right');
    expect(await ctx.prisma.auditEvent.findFirstOrThrow({ where: { action: 'LOT_SALE_BASIS_CHANGED', targetId: id } })).toMatchObject({ reason: 'Имущество уже на балансе банка', actorUserId: ids.admin1 });
    // A draft is the seller's: the admin does not touch it.
    const draft = (await employee.post('/api/v1/seller/lots', flat({ saleBasis: 'PLEDGE' })).expect(201)).body.id as string;
    expect((await adm.put(`/api/v1/admin/lots/${draft}/sale-basis`, { saleBasis: 'OWNER', reason: 'Проверка' }).expect(409)).body.code).toBe('LOT_NOT_EDITABLE');
  });

  it('S146: the admin returns a paid entry fee when no auction depends on it — reason required, idempotent, audited, the same refund path', async () => {
    const seller = await login(SELLER);
    const adm = await admin();
    const id = (await seller.post('/api/v1/seller/lots', flat()).expect(201)).body.id as string;
    await payListingFee(seller, id);
    const url = `/api/v1/admin/lots/${id}/listing-fee/refund`;
    expect((await adm.post(url, {}, key()).expect(400)).body.code).toBe('VALIDATION_FAILED');
    await adm.post(url, { reason: 'Без ключа' }).expect(400);
    // A user session cannot use the admin route.
    await seller.post(url, { reason: 'Сам себе' }, key()).expect(401);

    // In moderation the fee waits for the auction: refused.
    await seller.post(`/api/v1/seller/lots/${id}/files`, { fileId: await upload(seller, 'PHOTO', jpeg, 'p.jpg') }).expect(201);
    for (const d of ASSET_DOCS.APARTMENT.filter((x) => x.required))
      await seller.post(`/api/v1/seller/lots/${id}/files`, { fileId: await upload(seller, 'OWNERSHIP_DOC', pdf, 'a.pdf'), docType: d.type }).expect(201);
    await seller.post(`/api/v1/seller/lots/${id}/submit`).expect(200);
    expect((await adm.get(`/api/v1/admin/lots/${id}`).expect(200)).body.listingFee).toMatchObject({ status: 'PAID', adminRefundable: false });
    expect((await adm.post(url, { reason: 'Продавец просит' }, key()).expect(409)).body).toMatchObject({ code: 'LISTING_FEE_NOT_REFUNDABLE', details: { status: 'PAID', lotStatus: 'SUBMITTED' } });

    // Returned for changes, the seller is banned and cannot take the fee back himself: the admin returns it.
    await adm.post(`/api/v1/admin/lots/${id}/needs-changes`, { reason: 'Нужна справка' }).expect(200);
    await ctx.prisma.user.update({ where: { id: ids.seller }, data: { status: 'BANNED' } });
    expect((await adm.get(`/api/v1/admin/lots/${id}`).expect(200)).body.listingFee).toMatchObject({ status: 'PAID', adminRefundable: true });
    const before = await ledger().userBalances(ids.seller!);
    const k = key();
    const r1 = await adm.post(url, { reason: 'Продавец заблокирован, взнос возвращаем' }, k).expect(200);
    expect(r1.body).toMatchObject({ status: 'REFUNDED', adminRefundable: false });
    const r2 = await adm.post(url, { reason: 'Продавец заблокирован, взнос возвращаем' }, k).expect(200);
    expect(r2.body).toEqual(r1.body);
    expect((await adm.post(url, { reason: 'Ещё раз' }, key()).expect(409)).body.code).toBe('LISTING_FEE_NOT_REFUNDABLE');

    const fee = await ctx.prisma.listingFee.findFirstOrThrow({ where: { lotId: id } });
    expect(fee).toMatchObject({ status: 'REFUNDED', settleReason: 'ADMIN_REFUND' });
    expect(await ctx.prisma.refund.count({ where: { payment: { listingFeeId: fee.id } } })).toBe(1);
    expect(await ctx.prisma.auditEvent.findMany({ where: { action: 'LISTING_FEE_ADMIN_REFUND', targetId: id } })).toEqual([
      expect.objectContaining({ actorUserId: ids.admin1, reason: 'Продавец заблокирован, взнос возвращаем' }),
    ]);
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'LISTING_FEE_REFUNDED', targetId: fee.id, reason: 'ADMIN_REFUND' } })).toBe(1);
    await drain(ctx);
    expect((await ledger().userBalances(ids.seller!)).frozenTiyn).toBe(before.frozenTiyn - BigInt(FEE_TIYN));
    expect((await ledger().reconcile()).ok).toBe(true);

    // A published lot: its auction depends on the fee.
    const published = await ctx.prisma.auction.findFirstOrThrow({ where: { lot: { asset: { registryKey: DEMO_CADASTRAL.published } } } });
    expect((await adm.post(`/api/v1/admin/lots/${published.lotId}/listing-fee/refund`, { reason: 'Проверка' }, key()).expect(409)).body.code).toBe('LISTING_FEE_NOT_REFUNDABLE');
  });

  it('the admin list of organizations: kinds, search by БИН and by name', async () => {
    const { orgId, adm } = await bankReady();
    const all = (await adm.get('/api/v1/admin/organizations').expect(200)).body;
    expect(all.total).toBe(2);
    // Banks first.
    expect(all.items.map((o: { kind: string }) => o.kind)).toEqual(['BANK', 'COMPANY']);
    expect(all.items[0]).toMatchObject({ id: orgId, bankLicenseNo: LICENSE, members: { active: 1, pending: 0 } });
    expect(JSON.stringify(all)).not.toContain(DEMO_BANK.bin);
    expect((await adm.get(`/api/v1/admin/organizations?search=${DEMO_ORG.bin}`).expect(200)).body.items).toEqual([expect.objectContaining({ kind: 'COMPANY', name: DEMO_ORG.name })]);
    expect((await adm.get(`/api/v1/admin/organizations?search=${encodeURIComponent('демо банк')}`).expect(200)).body.items.map((o: { id: string }) => o.id)).toEqual([orgId]);
    expect((await adm.get('/api/v1/admin/organizations?kind=COMPANY').expect(200)).body.total).toBe(1);
    await adm.get('/api/v1/admin/organizations/00000000-0000-0000-0000-000000000000').expect(404);
  });
});
