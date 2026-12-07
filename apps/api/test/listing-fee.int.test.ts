import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { requiredDocTypes, formatTiyn, type AssetCategory } from '@jso/shared';
import { adminLogin, agentFor, drain, flushRedis, loginAs, payListingFee, resetDb, seedDemo, createTestApp, type Agent, type TestCtx } from './helpers';
import { DEMO_CADASTRAL } from '../src/seed/demo-lots';
import { seedDemoAssets } from '../src/seed/demo-assets';
import { AuctionEngine } from '../src/modules/auctions/auction.engine';
import { LedgerService } from '../src/modules/ledger/ledger.service';
import { ListingFeeService } from '../src/modules/wallet/listing-fee.service';
import { TxService } from '../src/common/db/tx.service';

/** The seller's entry fee of a flat, 500 000 ₸ (docs/08 §2.1), in tiyn. */
const FEE = 50_000_000;
/** The entry fee of a car, 150 000 ₸. */
const CAR_FEE = 15_000_000;

const SELLER = ['880808400000', '+77000000010'] as const;
const B1 = ['930909300005', '+77000000021'] as const;

const CARD = {
  category: 'APARTMENT',
  city: 'Алматы',
  addressFull: 'Алматы, ул. Сатпаева 30, кв. 7',
  addressPublic: 'Бостандыкский р-н, ул. Сатпаева',
  attrs: { cadastralNumber: '20:316:100:500', areaM2: '48,5', rooms: 2, floor: 3, floorsTotal: 9 },
  proposedBaseTenge: '28000000',
  selfAdvertising: false,
  sourceLang: 'ru',
  title: 'Двухкомнатная квартира на Сатпаева',
  description: 'Светлая квартира рядом с метро, документы готовы к сделке.',
};
const TEXTS = {
  ru: { title: 'Двухкомнатная квартира на Сатпаева', description: 'Светлая квартира рядом с метро.' },
  kk: { title: 'Сәтбаев көшесіндегі екі бөлмелі пәтер', description: 'Метроға жақын жарық пәтер.' },
  en: { title: 'Two-room flat on Satpayev St', description: 'Bright flat next to the metro.' },
  'zh-Hans': { title: '萨特帕耶夫街两居室', description: '靠近地铁的明亮公寓。' },
};

describe('stage 10: the seller’s entry fee', () => {
  let ctx: TestCtx;
  let ids: Record<string, string>;
  let jpeg: Buffer;
  let flats = 0;
  beforeAll(async () => {
    ctx = await createTestApp();
    jpeg = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#aa6633' } })
      .jpeg()
      .toBuffer();
  });
  afterAll(async () => ctx.close());
  beforeEach(async () => {
    ctx.clock.reset();
    await resetDb(ctx);
    await flushRedis(ctx);
    ids = await seedDemo(ctx);
  });

  const key = () => ({ 'Idempotency-Key': randomUUID() });
  const seller = () => loginAs(ctx, SELLER[0], SELLER[1]);
  const admin = () => adminLogin(ctx, '850515400002');
  const owner = () => adminLogin(ctx, '900101300007');
  const ledger = () => ctx.get(LedgerService);
  const fees = () => ctx.get(ListingFeeService);
  const simOf = (body: { redirectUrl: string }) => String(body.redirectUrl).split('/').pop()!;
  const pay = (simId: string, action: 'success' | 'fail' | 'double' | 'delayed') => agentFor(ctx).post(`/api/v1/demo/pay/${simId}`, { action });
  const feeRows = (lotId: string) => ctx.prisma.listingFee.findMany({ where: { lotId }, orderBy: { createdAt: 'asc' } });
  const state = async (a: Agent, lotId: string) => (await a.get(`/api/v1/lots/${lotId}/listing-fee`).expect(200)).body;
  const reconciled = async () => {
    await drain(ctx);
    const r = await ledger().reconcile();
    expect(r).toMatchObject({ ok: true });
    expect(r.listingFeesHeldTiyn).toBe(r.listingFeesExpectedTiyn);
  };

  async function upload(a: Agent, kind: string, body: Buffer, name: string) {
    const r = await a.agent.post('/api/v1/files').set('X-CSRF-Token', a.csrf()).field('kind', kind).attach('file', body, name).expect(201);
    return r.body.id as string;
  }

  /** A complete draft of a flat (photo + documents) that only lacks the entry fee. */
  async function draft(a: Agent, extra: Record<string, unknown> = {}): Promise<string> {
    const card = { ...CARD, ...extra, attrs: { ...CARD.attrs, cadastralNumber: `20:316:100:${600 + ++flats}` } };
    const lot = await a.post('/api/v1/seller/lots', card).expect(201);
    const id = lot.body.id as string;
    await a.post(`/api/v1/seller/lots/${id}/files`, { fileId: await upload(a, 'PHOTO', jpeg, 'p.jpg') }).expect(201);
    for (const docType of requiredDocTypes(card.category as AssetCategory))
      await a
        .post(`/api/v1/seller/lots/${id}/files`, { fileId: await upload(a, 'OWNERSHIP_DOC', Buffer.from('%PDF-1.4\n%%EOF\n'), `${docType}.pdf`), docType })
        .expect(201);
    return id;
  }

  async function startPaying(a: Agent, lotId: string) {
    const r = await a.post(`/api/v1/lots/${lotId}/listing-fee/pay`, {}, key()).expect(200);
    expect(r.body).toMatchObject({ status: 'PENDING', paymentId: expect.any(String), redirectUrl: expect.any(String) });
    return { paymentId: r.body.paymentId as string, simId: simOf(r.body) };
  }

  it('AT30: no moderation without the fee; the fee is paid once in the simulator, frozen under the lot and returned in full when the lot is rejected', async () => {
    const s = await seller();
    const lotId = await draft(s);
    expect(await state(s, lotId)).toMatchObject({ status: 'NONE', required: true, payable: true, refundable: false, amountTiyn: FEE, payment: null });
    expect((await s.get(`/api/v1/seller/lots/${lotId}`).expect(200)).body.listingFee).toMatchObject({ status: 'NONE', amountTiyn: FEE });
    await s
      .post(`/api/v1/seller/lots/${lotId}/submit`)
      .expect(400)
      .expect((r) => expect(r.body).toMatchObject({ code: 'LISTING_FEE_REQUIRED', details: { amountTiyn: FEE, status: 'NONE' } }));

    // A payment needs an Idempotency-Key; the same key gives the same answer, a new key continues the open payment.
    await s.post(`/api/v1/lots/${lotId}/listing-fee/pay`).expect(400);
    const k = key();
    const p1 = await s.post(`/api/v1/lots/${lotId}/listing-fee/pay`, {}, k).expect(200);
    expect((await s.post(`/api/v1/lots/${lotId}/listing-fee/pay`, {}, k).expect(200)).body).toEqual(p1.body);
    expect((await s.post(`/api/v1/lots/${lotId}/listing-fee/pay`, {}, key()).expect(200)).body.paymentId).toBe(p1.body.paymentId);
    expect(await ctx.prisma.payment.count({ where: { listingFeeId: { not: null }, userId: ids.seller, status: 'PENDING' } })).toBe(1);
    expect(await state(s, lotId)).toMatchObject({ status: 'PENDING', payment: { id: p1.body.paymentId, status: 'PENDING', redirectUrl: p1.body.redirectUrl } });
    // The payment page shows the amount and where the browser comes back.
    const page = (await agentFor(ctx).get(`/api/v1/demo/pay/${simOf(p1.body)}`).expect(200)).body;
    expect(page).toMatchObject({ amountTiyn: FEE });
    expect(page.returnUrl).toContain(`/cabinet/lots/${lotId}?payment=${p1.body.paymentId}`);

    // Someone else's lot does not exist for a stranger.
    const stranger = await loginAs(ctx, B1[0], B1[1]);
    await stranger.get(`/api/v1/lots/${lotId}/listing-fee`).expect(404);
    await stranger.post(`/api/v1/lots/${lotId}/listing-fee/pay`, {}, key()).expect(404);
    await stranger.post(`/api/v1/lots/${lotId}/listing-fee/refund`, {}, key()).expect(404);
    await agentFor(ctx).get(`/api/v1/lots/${lotId}/listing-fee`).expect(401);

    const frozenBefore = (await ledger().userBalances(ids.seller!)).frozenTiyn;
    await pay(simOf(p1.body), 'success').expect(200);
    const st = await state(s, lotId);
    expect(st).toMatchObject({ status: 'PAID', required: true, payable: false, refundable: true, amountTiyn: FEE, payment: { status: 'PAID', redirectUrl: null } });
    expect(st.paidAt).not.toBeNull();
    const [fee] = await feeRows(lotId);
    expect(fee).toMatchObject({ status: 'PAID', amountTiyn: BigInt(FEE), userId: ids.seller });
    expect(await ledger().userBalances(ids.seller!)).toMatchObject({ frozenTiyn: frozenBefore + BigInt(FEE) });
    expect(await ledger().holdBalance(ctx.prisma, ids.seller!, fee!.id)).toBe(BigInt(FEE));
    const w = (await s.get('/api/v1/me/wallet').expect(200)).body;
    expect(w.holds).toEqual(expect.arrayContaining([expect.objectContaining({ holdRef: fee!.id, amountTiyn: FEE, kind: 'LISTING_FEE', lotId, status: 'PAID' })]));
    const hist = (await s.get('/api/v1/me/wallet/entries').expect(200)).body;
    expect(hist.items[0]).toMatchObject({ type: 'LISTING_FEE_IN', amountTiyn: FEE, kind: 'LISTING_FEE', lotId });
    const note = await ctx.prisma.notification.findFirstOrThrow({ where: { type: 'LISTING_FEE_PAID', userId: ids.seller, lotId } });
    expect(note.payloadJson).toMatchObject({ amount: formatTiyn(BigInt(FEE)) });
    await s
      .post(`/api/v1/lots/${lotId}/listing-fee/pay`, {}, key())
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('LISTING_FEE_ALREADY_PAID'));

    // Moderation: once sent, the fee cannot be taken back; a rejection returns it in full automatically.
    expect((await s.post(`/api/v1/seller/lots/${lotId}/submit`).expect(200)).body.status).toBe('SUBMITTED');
    await s
      .post(`/api/v1/lots/${lotId}/listing-fee/refund`, {}, key())
      .expect(409)
      .expect((r) => expect(r.body).toMatchObject({ code: 'LISTING_FEE_NOT_REFUNDABLE', details: { status: 'PAID', lotStatus: 'SUBMITTED' } }));
    const adm = await admin();
    expect((await adm.get(`/api/v1/admin/lots/${lotId}`).expect(200)).body.listingFee).toMatchObject({ status: 'PAID', amountTiyn: FEE });
    await adm.post(`/api/v1/admin/lots/${lotId}/reject`, { reason: 'Документы не соответствуют объекту' }).expect(200);
    expect(await ctx.prisma.listingFee.findUniqueOrThrow({ where: { id: fee!.id } })).toMatchObject({ status: 'REFUNDED', settleReason: 'LOT_REJECTED' });
    await drain(ctx);
    const refund = await ctx.prisma.refund.findFirstOrThrow({ where: { listingFeeId: fee!.id } });
    expect(refund).toMatchObject({ status: 'SUCCEEDED', amountTiyn: BigInt(FEE), participationId: null });
    expect(await ledger().holdBalance(ctx.prisma, ids.seller!, fee!.id)).toBe(0n);
    expect(await ledger().userBalances(ids.seller!)).toMatchObject({ availableTiyn: 0n, frozenTiyn: frozenBefore });
    expect(await state(s, lotId)).toMatchObject({ status: 'REFUNDED', payable: false, refundable: false, settleReason: 'LOT_REJECTED', refund: { status: 'SUCCEEDED', amountTiyn: FEE } });
    expect(await ctx.prisma.notification.count({ where: { type: { in: ['LISTING_FEE_REFUNDED', 'LISTING_FEE_REFUND_DONE'] }, userId: ids.seller } })).toBe(2);
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'LISTING_FEE_REFUNDED', targetId: fee!.id, reason: 'LOT_REJECTED' } })).toBe(1);
    const entries = (await s.get('/api/v1/me/wallet/entries').expect(200)).body.items;
    expect(entries[0]).toMatchObject({ type: 'LISTING_FEE_REFUND', amountTiyn: -FEE, refundStatus: 'SUCCEEDED', kind: 'LISTING_FEE' });
    await reconciled();
  });

  it('AT30: the seller takes the fee back from a draft (same key → same answer), pays again; a failed payment changes nothing; a double webhook posts once', async () => {
    const s = await seller();
    const lotId = await draft(s);
    await payListingFee(s, lotId);
    const k = key();
    const r1 = await s.post(`/api/v1/lots/${lotId}/listing-fee/refund`, {}, k).expect(200);
    expect(r1.body).toMatchObject({ status: 'REFUNDED', payable: true, refundable: false, settleReason: 'SELLER_REQUEST' });
    expect((await s.post(`/api/v1/lots/${lotId}/listing-fee/refund`, {}, k).expect(200)).body).toEqual(r1.body);
    await s
      .post(`/api/v1/lots/${lotId}/listing-fee/refund`, {}, key())
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('LISTING_FEE_NOT_REFUNDABLE'));
    expect(await ctx.prisma.refund.count({ where: { listingFee: { lotId } } })).toBe(1);
    await s
      .post(`/api/v1/seller/lots/${lotId}/submit`)
      .expect(400)
      .expect((r) => expect(r.body).toMatchObject({ code: 'LISTING_FEE_REQUIRED', details: { status: 'NONE' } }));

    // Paying again opens a new fee; a declined card leaves it waiting and can be retried.
    const p1 = await startPaying(s, lotId);
    await pay(p1.simId, 'fail').expect(200);
    expect(await ctx.prisma.payment.findUniqueOrThrow({ where: { id: p1.paymentId } })).toMatchObject({ status: 'FAILED' });
    expect(await state(s, lotId)).toMatchObject({ status: 'PENDING', payable: true, payment: { id: p1.paymentId, status: 'FAILED' } });
    expect(await ctx.prisma.notification.count({ where: { type: 'LISTING_FEE_PAYMENT_FAILED', userId: ids.seller } })).toBe(1);
    const p2 = await startPaying(s, lotId);
    expect(p2.paymentId).not.toBe(p1.paymentId);
    // The provider delivers the same notification twice: one ledger entry, no refund.
    await pay(p2.simId, 'double').expect(200);
    expect(await ctx.prisma.journalEntry.count({ where: { idempotencyKey: `listing-fee-in:${p2.paymentId}` } })).toBe(1);
    expect(await ctx.prisma.refund.count({ where: { paymentId: p2.paymentId } })).toBe(0);
    const rows = await feeRows(lotId);
    expect(rows.map((f) => f.status)).toEqual(['REFUNDED', 'PAID']);
    expect(await ledger().holdBalance(ctx.prisma, ids.seller!, rows[1]!.id)).toBe(BigInt(FEE));

    // Returned for changes is a draft again: the fee can be taken back there too.
    await s.post(`/api/v1/seller/lots/${lotId}/submit`).expect(200);
    const adm = await admin();
    await adm.post(`/api/v1/admin/lots/${lotId}/needs-changes`, { reason: 'Добавьте фото подъезда' }).expect(200);
    expect((await s.post(`/api/v1/lots/${lotId}/listing-fee/refund`, {}, key()).expect(200)).body.status).toBe('REFUNDED');
    expect((await feeRows(lotId)).map((f) => f.status)).toEqual(['REFUNDED', 'REFUNDED']);
    // A payment whose result the browser brings back late is settled by a server-side status request.
    const p3 = await startPaying(s, lotId);
    await pay(p3.simId, 'delayed').expect(200);
    expect((await state(s, lotId)).status).toBe('PENDING');
    expect((await s.post(`/api/v1/payments/${p3.paymentId}/sync`).expect(200)).body).toMatchObject({ status: 'PAID' });
    expect((await state(s, lotId)).status).toBe('PAID');
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'LISTING_FEE_PAID', dataJson: { path: ['source'], equals: 'SYNC' } } })).toBe(1);
    await reconciled();
  });

  it('S26: money that cannot be accepted goes straight back — waived meanwhile, lot closed, wrong amount, banned seller', async () => {
    const s = await seller();
    const adm = await admin();
    const refused = async (paymentId: string, reason: string) => {
      expect(await ctx.prisma.auditEvent.count({ where: { action: 'LISTING_FEE_PAYMENT_REFUSED', targetId: paymentId, reason } })).toBe(1);
      const r = await ctx.prisma.refund.findFirstOrThrow({ where: { paymentId } });
      expect(r).toMatchObject({ amountTiyn: BigInt(FEE), reason });
      expect(await ctx.prisma.journalEntry.count({ where: { idempotencyKey: { in: [`listing-fee-in:${paymentId}`, `listing-fee-refund:${paymentId}`] } } })).toBe(2);
    };

    // 1. The admin waives the fee while the seller is on the payment page.
    const a = await draft(s);
    const pa = await startPaying(s, a);
    await adm.post(`/api/v1/admin/lots/${a}/listing-fee/waive`, { reason: 'Социальная программа: пенсионер' }, key()).expect(200);
    await pay(pa.simId, 'success').expect(200);
    await refused(pa.paymentId, 'LISTING_FEE_NOT_REQUIRED');
    expect((await feeRows(a)).map((f) => f.status)).toEqual(['WAIVED']);
    expect((await s.post(`/api/v1/seller/lots/${a}/submit`).expect(200)).body.status).toBe('SUBMITTED');

    // 2. The lot is closed while the money is on its way (defensive: no regular path leaves a payment open on a closed lot).
    const b = await draft(s);
    const pb = await startPaying(s, b);
    await ctx.prisma.lot.update({ where: { id: b }, data: { status: 'REJECTED', closedAt: ctx.clock.now() } });
    await pay(pb.simId, 'success').expect(200);
    await refused(pb.paymentId, 'LOT_CLOSED');
    expect(await feeRows(b)).toEqual([expect.objectContaining({ status: 'REFUNDED', settleReason: 'LOT_CLOSED' })]);

    // 3. The amount paid differs from the fee: refunded, the fee keeps waiting; the next payment takes the right amount.
    const c = await draft(s);
    const pc = await startPaying(s, c);
    await ctx.prisma.listingFee.updateMany({ where: { lotId: c }, data: { amountTiyn: BigInt(FEE - 100) } });
    await pay(pc.simId, 'success').expect(200);
    await refused(pc.paymentId, 'AMOUNT_MISMATCH');
    expect(await feeRows(c)).toEqual([expect.objectContaining({ status: 'PENDING' })]);
    await payListingFee(s, c);
    expect(await feeRows(c)).toEqual([expect.objectContaining({ status: 'PAID', amountTiyn: BigInt(FEE) })]);

    // 4. The seller is banned before the money arrives.
    const d = await draft(s);
    const pd = await startPaying(s, d);
    await ctx.prisma.user.update({ where: { id: ids.seller }, data: { status: 'BANNED' } });
    await pay(pd.simId, 'success').expect(200);
    await refused(pd.paymentId, 'ACCOUNT_BANNED');
    expect(await feeRows(d)).toEqual([expect.objectContaining({ status: 'REFUNDED', settleReason: 'ACCOUNT_BANNED' })]);
    await ctx.prisma.user.update({ where: { id: ids.seller }, data: { status: 'ACTIVE' } });

    await drain(ctx);
    expect(await ctx.prisma.refund.count({ where: { listingFeeId: { not: null }, status: 'SUCCEEDED' } })).toBe(4);
    await reconciled();
  });

  it('admin waive: with a reason and an Idempotency-Key, audited; only an unpaid fee; the seller then submits without paying', async () => {
    const s = await seller();
    const lotId = await draft(s);
    await s.post(`/api/v1/admin/lots/${lotId}/listing-fee/waive`, { reason: 'Я сам себе админ' }, key()).expect(401);
    const adm = await admin();
    await adm.post(`/api/v1/admin/lots/${lotId}/listing-fee/waive`, { reason: 'Партнёрская программа банка' }).expect(400);
    await adm.post(`/api/v1/admin/lots/${lotId}/listing-fee/waive`, { reason: ' ' }, key()).expect(400);
    const k = key();
    const w = await adm.post(`/api/v1/admin/lots/${lotId}/listing-fee/waive`, { reason: 'Партнёрская программа банка' }, k).expect(200);
    expect(w.body).toMatchObject({ status: 'WAIVED', required: false, payable: false, amountTiyn: FEE, waiveReason: 'Партнёрская программа банка' });
    expect((await adm.post(`/api/v1/admin/lots/${lotId}/listing-fee/waive`, { reason: 'Партнёрская программа банка' }, k).expect(200)).body).toEqual(w.body);
    await adm
      .post(`/api/v1/admin/lots/${lotId}/listing-fee/waive`, { reason: 'Ещё раз' }, key())
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('LISTING_FEE_NOT_REQUIRED'));
    const [fee] = await feeRows(lotId);
    expect(fee).toMatchObject({ status: 'WAIVED', amountTiyn: 0n, waivedBy: ids.admin1, settleReason: 'WAIVED' });
    const audit = await ctx.prisma.auditEvent.findFirstOrThrow({ where: { action: 'LISTING_FEE_WAIVED', targetId: fee!.id } });
    expect(audit).toMatchObject({ actorUserId: ids.admin1, reason: 'Партнёрская программа банка', dataJson: { lotId, by: 'ADMIN' } });
    await s
      .post(`/api/v1/lots/${lotId}/listing-fee/pay`, {}, key())
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('LISTING_FEE_NOT_REQUIRED'));
    await s.post(`/api/v1/lots/${lotId}/listing-fee/refund`, {}, key()).expect(409);
    expect((await s.post(`/api/v1/seller/lots/${lotId}/submit`).expect(200)).body.status).toBe('SUBMITTED');
    expect((await adm.get(`/api/v1/admin/lots/${lotId}`).expect(200)).body.listingFee).toMatchObject({ status: 'WAIVED', waiveReason: 'Партнёрская программа банка' });

    // A paid fee is not waived (it can only be returned by the rules); a missing lot is 404.
    const moderation = await ctx.prisma.lot.findFirstOrThrow({ where: { asset: { registryKey: DEMO_CADASTRAL.moderation } } });
    await adm
      .post(`/api/v1/admin/lots/${moderation.id}/listing-fee/waive`, { reason: 'Ошибка' }, key())
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('LISTING_FEE_ALREADY_PAID'));
    await adm.post(`/api/v1/admin/lots/${randomUUID()}/listing-fee/waive`, { reason: 'Нет такого лота' }, key()).expect(404);
    await reconciled();
  });

  it('settings: the owner switches the fee off (waived automatically), changes amounts by category (saved whole); wrong values and plain admins are refused', async () => {
    const own = await owner();
    const adm = await admin();
    await adm.put('/api/v1/admin/settings/listingFee', { value: { enabled: false } }).expect(403);
    for (const bad of [{ defaultTenge: -5 }, { defaultTenge: 1.5 }, { refusalToBuyerBp: 10_001 }, { byCategory: { SHIP: 100 } }, { enabled: 'no' }, { unknown: 1 }])
      await own.put('/api/v1/admin/settings/listingFee', { value: bad }).expect(400);

    await own.put('/api/v1/admin/settings/listingFee', { value: { enabled: false } }).expect(200);
    expect((await agentFor(ctx).get('/api/v1/rules').expect(200)).body.listingFee).toEqual({ enabled: false, defaultTenge: 500_000, byCategory: { VEHICLE: 150_000 } });
    const s = await seller();
    const a = await draft(s);
    expect(await state(s, a)).toMatchObject({ status: 'NONE', required: false, payable: false, amountTiyn: 0 });
    // «Оплатить» when nothing is due: waived, no payment.
    expect((await s.post(`/api/v1/lots/${a}/listing-fee/pay`, {}, key()).expect(200)).body).toEqual({ paymentId: null, redirectUrl: null, status: 'WAIVED' });
    // Submitting straight away waives it as well (by the system).
    const b = await draft(s);
    expect((await s.post(`/api/v1/seller/lots/${b}/submit`).expect(200)).body.status).toBe('SUBMITTED');
    for (const lotId of [a, b]) expect(await feeRows(lotId)).toEqual([expect.objectContaining({ status: 'WAIVED', waiveReason: 'DISABLED', waivedBy: null, amountTiyn: 0n })]);
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'LISTING_FEE_WAIVED', dataJson: { path: ['by'], equals: 'SYSTEM' } } })).toBe(2);
    expect(await ctx.prisma.payment.count({ where: { listingFee: { lotId: { in: [a, b] } } } })).toBe(0);

    // Back on with new amounts: a category map replaces the old one as a whole.
    const put = await own.put('/api/v1/admin/settings/listingFee', { value: { enabled: true, defaultTenge: 300_000, byCategory: { COMMERCIAL: 700_000 } } }).expect(200);
    expect(put.body.value).toMatchObject({ enabled: true, defaultTenge: 300_000, byCategory: { COMMERCIAL: 700_000 } });
    const stored = (await own.get('/api/v1/admin/settings').expect(200)).body.listingFee.value;
    expect(stored.byCategory).toEqual({ COMMERCIAL: 700_000 });
    expect((await agentFor(ctx).get('/api/v1/rules').expect(200)).body.listingFee).toEqual({ enabled: true, defaultTenge: 300_000, byCategory: { COMMERCIAL: 700_000 } });
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'PLATFORM_SETTING_UPDATED', targetId: 'listingFee' } })).toBe(2);
    const c = await draft(s);
    expect(await state(s, c)).toMatchObject({ status: 'NONE', required: true, amountTiyn: 30_000_000 });
    await payListingFee(s, c);
    expect(await feeRows(c)).toEqual([expect.objectContaining({ status: 'PAID', amountTiyn: 30_000_000n })]);
    // A waived fee is not asked for again.
    expect((await state(s, a)).status).toBe('WAIVED');
    await reconciled();
  });

  it('withdrawal: at the seller’s request the fee is kept by the platform (or returned if the admin chooses); on the admin’s initiative it is returned', async () => {
    await seedDemoAssets(ctx.prisma, ids);
    const s = await seller();
    const adm = await admin();
    const flat = await ctx.prisma.lot.findFirstOrThrow({ where: { asset: { registryKey: DEMO_CADASTRAL.published } } });
    const camry = await ctx.prisma.lot.findFirstOrThrow({ where: { category: 'VEHICLE', status: 'PUBLISHED' } });
    const land = await ctx.prisma.lot.findFirstOrThrow({ where: { category: 'LAND', status: 'PUBLISHED' } });
    const [flatFee] = await feeRows(flat.id);
    const before = await ledger().platformBalances();

    // 1. The seller asks → kept, 100% to the platform, nothing to anybody else.
    await s.post(`/api/v1/seller/lots/${flat.id}/withdraw-request`, { reason: 'Передумал продавать' }).expect(200);
    await adm.post(`/api/v1/admin/lots/${flat.id}/withdraw`, { reason: 'Снят по просьбе продавца', refundListingFee: 'yes' }).expect(400);
    await adm.post(`/api/v1/admin/lots/${flat.id}/withdraw`, { reason: 'Снят по просьбе продавца' }).expect(200);
    expect(await ctx.prisma.listingFee.findUniqueOrThrow({ where: { id: flatFee!.id } })).toMatchObject({
      status: 'FORFEITED',
      settleReason: 'WITHDRAWN_AT_SELLER_REQUEST',
      compensationTiyn: 0n,
      compensationUserId: null,
    });
    let p = await ledger().platformBalances();
    expect(p.platformRevenueTiyn - before.platformRevenueTiyn).toBe(BigInt(FEE));
    expect(p.listingFeesKeptTiyn - before.listingFeesKeptTiyn).toBe(BigInt(FEE));
    expect(await ledger().holdBalance(ctx.prisma, ids.seller!, flatFee!.id)).toBe(0n);
    expect(await ctx.prisma.refund.count({ where: { listingFeeId: flatFee!.id } })).toBe(0);
    expect(await ctx.prisma.notification.count({ where: { type: 'LISTING_FEE_FORFEITED', userId: ids.seller, lotId: flat.id } })).toBe(1);
    const audit = await ctx.prisma.auditEvent.findFirstOrThrow({ where: { action: 'LOT_WITHDRAWN', targetId: flat.id } });
    expect(audit.dataJson).toMatchObject({ sellerRequested: true, listingFee: 'FORFEITED', listingFeeTiyn: String(FEE) });
    // The deposits of the admitted buyers go back as before.
    expect(await ctx.prisma.refund.count({ where: { participation: { auction: { lotId: flat.id } } } })).toBe(3);

    // 2. The seller asks, the admin decides to return the fee.
    await s.post(`/api/v1/seller/lots/${camry.id}/withdraw-request`, { reason: 'Продал знакомому' }).expect(200);
    await adm.post(`/api/v1/admin/lots/${camry.id}/withdraw`, { reason: 'Возврат по решению админа: ошибка в карточке', refundListingFee: true }).expect(200);
    expect(await feeRows(camry.id)).toEqual([expect.objectContaining({ status: 'REFUNDED', settleReason: 'LOT_WITHDRAWN', amountTiyn: BigInt(CAR_FEE) })]);

    // 3. The admin withdraws on his own initiative → returned.
    await adm.post(`/api/v1/admin/lots/${land.id}/withdraw`, { reason: 'Нарушение правил площадки' }).expect(200);
    expect(await feeRows(land.id)).toEqual([expect.objectContaining({ status: 'REFUNDED', settleReason: 'LOT_WITHDRAWN' })]);
    expect((await ctx.prisma.auditEvent.findFirstOrThrow({ where: { action: 'LOT_WITHDRAWN', targetId: land.id } })).dataJson).toMatchObject({ sellerRequested: false, listingFee: 'REFUNDED' });

    await drain(ctx);
    p = await ledger().platformBalances();
    expect(p.platformRevenueTiyn - before.platformRevenueTiyn).toBe(BigInt(FEE));
    const fin = (await adm.get('/api/v1/admin/finance').expect(200)).body;
    expect(fin.balances).toMatchObject({ listingFeesKeptTiyn: FEE });
    await reconciled();
  });

  it('no first bid: «Торги не состоялись» returns the entry fee in full with the deposits', async () => {
    const auction = await ctx.prisma.auction.findFirstOrThrow({ where: { lot: { asset: { registryKey: DEMO_CADASTRAL.published } } } });
    const startsAt = new Date(ctx.clock.now().getTime() + 1000);
    await ctx.prisma.auction.update({ where: { id: auction.id }, data: { startsAt, firstBidDeadlineAt: new Date(startsAt.getTime() + 30 * 60_000) } });
    const engine = ctx.get(AuctionEngine);
    ctx.clock.advance(1500);
    await engine.tick();
    ctx.clock.advance(30 * 60_000);
    await engine.tick();
    expect((await ctx.prisma.auction.findUniqueOrThrow({ where: { id: auction.id } })).status).toBe('UNSOLD');
    const [fee] = await feeRows(auction.lotId);
    expect(fee).toMatchObject({ status: 'REFUNDED', settleReason: 'AUCTION_UNSOLD' });
    expect((await ctx.prisma.auditEvent.findFirstOrThrow({ where: { action: 'AUCTION_UNSOLD', targetId: auction.id } })).dataJson).toMatchObject({ listingFeeRefunded: true });
    await drain(ctx);
    expect(await ctx.prisma.refund.findFirstOrThrow({ where: { listingFeeId: fee!.id } })).toMatchObject({ status: 'SUCCEEDED', reason: 'AUCTION_UNSOLD', amountTiyn: BigInt(FEE) });

    // Stage 11 helper (no quorum): nothing to return twice; the defensive close returns a fee left PAID.
    const tx = ctx.get(TxService);
    expect(await tx.run((db) => fees().refundAuctionNotHeld(db, auction.lotId, 'NO_QUORUM'))).toBe(false);
    await seedDemoAssets(ctx.prisma, ids);
    const camry = await ctx.prisma.lot.findFirstOrThrow({ where: { category: 'VEHICLE', status: 'PUBLISHED' } });
    await tx.run(async (db) => {
      const { lot } = await fees().lock(db, camry.id);
      await fees().closeLot(db, lot, 'NO_QUORUM');
    });
    expect(await feeRows(camry.id)).toEqual([expect.objectContaining({ status: 'REFUNDED', settleReason: 'NO_QUORUM', amountTiyn: BigInt(CAR_FEE) })]);
    expect((await ctx.prisma.lot.findUniqueOrThrow({ where: { id: camry.id } })).status).toBe('CLOSED');
    await reconciled();
  });

  it('AT31, the cheap lot: a car sold for 2 000 000 ₸ — the 100 000 ₸ fee is all taken from the 150 000 ₸ entry fee, 50 000 ₸ and the whole deposit go to the seller', async () => {
    await seedDemoAssets(ctx.prisma, ids);
    const camry = await ctx.prisma.lot.findFirstOrThrow({ where: { category: 'VEHICLE', status: 'PUBLISHED' }, include: { auction: true } });
    const auctionId = camry.auction!.id;
    const D = Number(camry.depositTiyn); // 636 000 ₸ paid by the admitted buyers
    const PRICE = 2_000_000;
    const F = 10_000_000; // 5% of 2 000 000 ₸
    // The car goes on sale at 2 000 000 ₸ right now.
    const startsAt = new Date(ctx.clock.now().getTime() + 1000);
    await ctx.prisma.lot.update({ where: { id: camry.id }, data: { startPriceTenge: PRICE } });
    await ctx.prisma.auction.update({ where: { id: auctionId }, data: { startPriceTenge: PRICE, startsAt, firstBidDeadlineAt: new Date(startsAt.getTime() + 30 * 60_000) } });
    const [entryFee] = await feeRows(camry.id);
    expect(entryFee).toMatchObject({ status: 'PAID', amountTiyn: BigInt(CAR_FEE) });
    const sellerBefore = await ledger().userBalances(ids.seller!);

    const engine = ctx.get(AuctionEngine);
    ctx.clock.advance(1500);
    await engine.tick();
    const b1 = await loginAs(ctx, B1[0], B1[1]);
    const v = (await ctx.prisma.auction.findUniqueOrThrow({ where: { id: auctionId } })).version;
    await b1.post(`/api/v1/auctions/${auctionId}/bids`, { expectedVersion: v, amountTenge: PRICE }, key()).expect(201);
    ctx.clock.advance(50_001);
    await engine.tick();
    await drain(ctx);
    const deal = await ctx.prisma.deal.findFirstOrThrow({ where: { auctionId } });
    const s = await seller();
    await s.post(`/api/v1/deals/${deal.id}/agree`, {}, key()).expect(200);
    const adm = await admin();
    await adm.post(`/api/v1/admin/deals/${deal.id}/signed`, {}, key()).expect(200);
    expect((await s.get(`/api/v1/deals/${deal.id}`).expect(200)).body.money).toMatchObject({
      depositTiyn: D,
      feeBp: 500,
      feeTiyn: F,
      listingFeeTiyn: CAR_FEE,
      feeFromListingTiyn: F,
      feeFromDepositTiyn: 0,
      listingReturnedTiyn: CAR_FEE - F,
      sellerNetTiyn: D + CAR_FEE - F,
      feeDebtTiyn: 0,
    });
    await s.post(`/api/v1/deals/${deal.id}/confirm`, {}, key()).expect(200);
    ctx.clock.advance(61_000);
    const b1again = await loginAs(ctx, B1[0], B1[1], 'fp-listing-fee-2');
    await b1again.post(`/api/v1/deals/${deal.id}/confirm`, {}, key()).expect(200);
    const platformBefore = await ledger().platformBalances();
    await adm.post(`/api/v1/admin/deals/${deal.id}/complete`, { paymentChecked: true, documentsChecked: true }, key()).expect(200);

    expect(await ctx.prisma.deal.findUniqueOrThrow({ where: { id: deal.id } })).toMatchObject({
      status: 'COMPLETED',
      feeTiyn: BigInt(F),
      feeDebtTiyn: 0n,
      listingFeeAppliedTiyn: BigInt(F),
      listingFeeReturnedTiyn: BigInt(CAR_FEE - F),
    });
    // 50 000 ₸ of the entry fee + 636 000 ₸ of the deposit are available; the car's fee is no longer frozen.
    expect(await ledger().userBalances(ids.seller!)).toEqual({
      availableTiyn: sellerBefore.availableTiyn + BigInt(D + CAR_FEE - F),
      frozenTiyn: sellerBefore.frozenTiyn - BigInt(CAR_FEE),
    });
    expect((await ledger().platformBalances()).platformRevenueTiyn - platformBefore.platformRevenueTiyn).toBe(BigInt(F));
    const charge = await ctx.prisma.journalEntry.findFirstOrThrow({ where: { type: 'FEE_CHARGE', refId: deal.id }, include: { postings: { include: { account: true } } } });
    expect(charge.idempotencyKey).toBe(`deal-complete:${deal.id}`);
    expect(charge.postings.map((x) => [x.account.kind, x.holdRef, x.amountTiyn]).sort((a, b) => Number(a[2]) - Number(b[2]))).toEqual([
      ['FROZEN', deal.id, BigInt(-D)],
      ['FROZEN', entryFee!.id, BigInt(-CAR_FEE)],
      ['PLATFORM_REVENUE', null, BigInt(F)],
      ['AVAILABLE', null, BigInt(D + CAR_FEE - F)],
    ]);
    expect(await ctx.prisma.listingFee.findUniqueOrThrow({ where: { id: entryFee!.id } })).toMatchObject({ status: 'APPLIED', dealId: deal.id, journalEntryId: charge.id });
    const applied = await ctx.prisma.notification.findFirstOrThrow({ where: { type: 'LISTING_FEE_APPLIED', userId: ids.seller } });
    expect(applied.payloadJson).toMatchObject({ fee: formatTiyn(BigInt(F)), fromListing: formatTiyn(BigInt(F)), fromDeposit: formatTiyn(0n), amount: formatTiyn(BigInt(D + CAR_FEE - F)) });
    await reconciled();
  });

  it('AT39: the 2% choice is hidden and ignored while pricing.selfAdsEnabled is off, and works again when the owner turns it on', async () => {
    const own = await owner();
    const adm = await admin();
    const s = await seller();
    const publish = async (lotId: string, selfAdvertising: boolean) => {
      const v = await adm.get(`/api/v1/admin/lots/${lotId}`).expect(200);
      const items = Object.fromEntries((v.body.checklist as Array<{ id: string }>).map((c) => [c.id, true]));
      await adm.put(`/api/v1/admin/lots/${lotId}/checklist`, { items }).expect(200);
      await adm.put(`/api/v1/admin/lots/${lotId}/translations`, TEXTS).expect(200);
      const startsAt = new Date(ctx.clock.now().getTime() + 2 * 86_400_000);
      return adm
        .post(`/api/v1/admin/lots/${lotId}/publish`, {
          approvedBaseTenge: '28000000',
          selfAdvertising,
          visibleFields: ['city', 'addressPublic', 'areaM2', 'rooms'],
          startsAt: startsAt.toISOString(),
          firstBidDeadlineAt: new Date(startsAt.getTime() + 30 * 60_000).toISOString(),
        })
        .expect(200);
    };

    // Off (the default): the seller's and the admin's 2% are both ignored.
    expect((await agentFor(ctx).get('/api/v1/rules').expect(200)).body.pricing).toMatchObject({ selfAdsEnabled: false });
    const a = await draft(s, { selfAdvertising: true });
    expect((await s.get(`/api/v1/seller/lots/${a}`).expect(200)).body).toMatchObject({ selfAdvertising: false, feePercentBp: 500 });
    await payListingFee(s, a);
    await s.post(`/api/v1/seller/lots/${a}/submit`).expect(200);
    expect((await adm.get(`/api/v1/admin/lots/${a}`).expect(200)).body.pricing).toMatchObject({ selfAdsEnabled: false });
    expect((await publish(a, true)).body).toMatchObject({ selfAdvertising: false, feePercentBp: 500 });

    // On: as before stage 10 — the seller may ask for 2%, the admin decides at publication.
    await own.put('/api/v1/admin/settings/pricing', { value: { selfAdsEnabled: true } }).expect(200);
    expect((await agentFor(ctx).get('/api/v1/rules').expect(200)).body.pricing).toMatchObject({ selfAdsEnabled: true });
    const b = await draft(s, { selfAdvertising: true });
    expect((await s.get(`/api/v1/seller/lots/${b}`).expect(200)).body).toMatchObject({ selfAdvertising: true, feePercentBp: 200 });
    await payListingFee(s, b);
    await s.post(`/api/v1/seller/lots/${b}/submit`).expect(200);
    expect((await adm.get(`/api/v1/admin/lots/${b}`).expect(200)).body.pricing).toMatchObject({ selfAdsEnabled: true });
    expect((await publish(b, true)).body).toMatchObject({ selfAdvertising: true, feePercentBp: 200 });
    await reconciled();
  });

  it('finance: frozen and kept entry fees in the platform report, the reconciliation checks the fee holds, payments filtered by purpose', async () => {
    const adm = await admin();
    const fin = (await adm.get('/api/v1/admin/finance').expect(200)).body;
    // Seed: the flat in moderation and the published flat, 500 000 ₸ each.
    expect(fin.balances).toMatchObject({ listingFeesFrozenTiyn: 2 * FEE, listingFeesKeptTiyn: 0 });
    expect(fin.reconciliation).toMatchObject({ ok: true, listingFeesHeldTiyn: 2 * FEE, listingFeesExpectedTiyn: 2 * FEE });
    // A fee row that claims more than its frozen money breaks the reconciliation.
    await ctx.prisma.listingFee.updateMany({ where: { status: 'PAID' }, data: { amountTiyn: BigInt(FEE + 100) } });
    expect(await ledger().reconcile()).toMatchObject({ ok: false, listingFeesHeldTiyn: 2n * BigInt(FEE), listingFeesExpectedTiyn: 2n * BigInt(FEE + 100) });
    await ctx.prisma.listingFee.updateMany({ where: { status: 'PAID' }, data: { amountTiyn: BigInt(FEE) } });
    // Payments and refunds can be filtered by purpose.
    const pays = (await adm.get('/api/v1/admin/payments?purpose=LISTING_FEE').expect(200)).body;
    expect(pays.total).toBe(2);
    expect(pays.items.every((x: { purpose: string }) => x.purpose === 'LISTING_FEE')).toBe(true);
    expect((await adm.get('/api/v1/admin/payments?purpose=DEPOSIT').expect(200)).body.items.every((x: { purpose: string }) => x.purpose === 'DEPOSIT')).toBe(true);
    await reconciled();
  });
});
