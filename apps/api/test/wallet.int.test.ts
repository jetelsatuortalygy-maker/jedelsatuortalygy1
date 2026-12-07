import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { depositInPostings, depositRefundPostings } from '@jso/shared';
import { adminLogin, drain, flushRedis, loginAs, resetDb, seedDemo, createTestApp, type Agent, type TestCtx } from './helpers';
import { DEMO_CADASTRAL } from '../src/seed/demo-lots';
import { LedgerService } from '../src/modules/ledger/ledger.service';
import { TxService } from '../src/common/db/tx.service';
import { ParticipationService } from '../src/modules/wallet/participation.service';
import { PaymentsService } from '../src/modules/wallet/payments.service';
import { WalletJobs } from '../src/modules/wallet/wallet.module';
import { RedisService } from '../src/common/redis/redis.service';
import { PAYMENT_PROVIDER } from '../src/providers/payments/payment.port';
import { PaymentSimulator, SIM_REFUND_FAIL_KEY } from '../src/providers/payments/payment.simulator';

const DEPOSIT = 159_000_000; // 1 590 000 ₸ in tiyn
const FEE = 50_000_000; // the seller's entry fee, 500 000 ₸: paid for the seeded published flat and the one in moderation

describe('stage 4: ledger, deposit, admission, refunds', () => {
  let ctx: TestCtx;
  let ids: Record<string, string>;
  let auctionId: string;
  let lotId: string;
  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx);
    await flushRedis(ctx);
    await ctx.get(RedisService).client.del(SIM_REFUND_FAIL_KEY);
    ids = await seedDemo(ctx);
    const a = await ctx.prisma.auction.findFirstOrThrow({ where: { lot: { asset: { registryKey: DEMO_CADASTRAL.published } } } });
    auctionId = a.id;
    lotId = a.lotId;
  });

  const buyer4 = () => loginAs(ctx, '990101300013', '+77000000024');
  const admin = () => adminLogin(ctx, '850515400002');
  const key = () => ({ 'Idempotency-Key': randomUUID() });
  const ACCEPT = { acceptDepositTerms: true, acceptPublicOffer: true };
  const ledger = () => ctx.get(LedgerService);

  async function applyAndStart(a: Agent, auction = auctionId) {
    const p = await a.post(`/api/v1/auctions/${auction}/participation`, ACCEPT).expect(200);
    const d = await a.post(`/api/v1/participations/${p.body.id}/deposit`, {}, key()).expect(200);
    const simId = String(d.body.redirectUrl).split('/').pop()!;
    return { participationId: p.body.id as string, paymentId: d.body.paymentId as string, simId };
  }
  const pay = (a: Agent, simId: string, action: string) => a.post(`/api/v1/demo/pay/${simId}`, { action });

  it('«Готово»: a buyer pays 1 590 000 ₸ in the simulator, is admitted, the money is frozen; withdrawing the lot refunds everyone', async () => {
    const b = await buyer4();
    const before = await b.get(`/api/v1/auctions/${auctionId}/participation`).expect(200);
    expect(before.body).toMatchObject({ depositTiyn: DEPOSIT, admissionOpen: true, blocked: null, participation: null });
    expect(before.body.documents.map((d: { type: string }) => d.type)).toEqual(['DEPOSIT_TERMS', 'PUBLIC_OFFER']);

    const s = await applyAndStart(b);
    const info = await b.get(`/api/v1/demo/pay/${s.simId}`).expect(200);
    expect(info.body.amountTiyn).toBe(DEPOSIT);
    await pay(b, s.simId, 'success').expect(200);

    const st = await b.get(`/api/v1/auctions/${auctionId}/participation`).expect(200);
    expect(st.body.participation).toMatchObject({ status: 'ADMITTED', pseudonym: 'Участник 4', pseudonymNo: 4 });
    expect(st.body.payment.status).toBe('PAID');
    const w = await b.get('/api/v1/me/wallet').expect(200);
    expect(w.body).toMatchObject({ availableTiyn: 0, frozenTiyn: DEPOSIT });
    expect(w.body.holds).toHaveLength(1);
    expect(w.body.holds[0]).toMatchObject({ amountTiyn: DEPOSIT, lotId, status: 'ADMITTED' });
    const hist = await b.get('/api/v1/me/wallet/entries').expect(200);
    expect(hist.body.items).toHaveLength(1);
    expect(hist.body.items[0]).toMatchObject({ type: 'DEPOSIT_IN', amountTiyn: DEPOSIT, account: 'FROZEN', lotId });
    const mine = await b.get('/api/v1/me/participations').expect(200);
    expect(mine.body[0]).toMatchObject({ status: 'ADMITTED', lotId });
    await drain(ctx);
    const notes = await b.get('/api/v1/me/notifications').expect(200);
    expect(JSON.stringify(notes.body)).toContain('ADMISSION_GRANTED');

    // Four admitted buyers (three from the seed): the provider holds 4 deposits and the 2 seeded entry fees.
    const adm = await admin();
    const fin = await adm.get('/api/v1/admin/finance').expect(200);
    expect(fin.body.balances).toMatchObject({ pspClearingTiyn: -4 * DEPOSIT - 2 * FEE, usersFrozenTiyn: 4 * DEPOSIT + 2 * FEE, listingFeesFrozenTiyn: 2 * FEE, platformRevenueTiyn: 0 });
    expect(fin.body.reconciliation.ok).toBe(true);
    const list = await adm.get(`/api/v1/admin/lots/${lotId}/participations`).expect(200);
    expect(list.body).toHaveLength(4);
    expect(list.body[3]).toMatchObject({ status: 'ADMITTED', pseudonym: 'Участник 4' });
    expect(list.body[3].payment).toMatchObject({ status: 'PAID', amountTiyn: DEPOSIT });
    expect(list.body[3].maskedIin).toMatch(/\*/);

    // Withdrawal returns every deposit to its card; withdrawn on the admin's own initiative, the seller's entry fee too.
    await adm.post(`/api/v1/admin/lots/${lotId}/withdraw`, { reason: 'Продавец попросил снять лот' }).expect(200);
    await drain(ctx);
    const after = await b.get('/api/v1/me/wallet').expect(200);
    expect(after.body).toMatchObject({ availableTiyn: 0, frozenTiyn: 0, holds: [] });
    const refunds = await adm.get('/api/v1/admin/refunds?purpose=DEPOSIT').expect(200);
    expect(refunds.body.total).toBe(4);
    expect(refunds.body.items.every((r: { status: string; amountTiyn: number; purpose: string }) => r.status === 'SUCCEEDED' && r.amountTiyn === DEPOSIT && r.purpose === 'DEPOSIT')).toBe(true);
    const feeRefunds = await adm.get('/api/v1/admin/refunds?purpose=LISTING_FEE').expect(200);
    expect(feeRefunds.body.items).toEqual([expect.objectContaining({ status: 'SUCCEEDED', amountTiyn: FEE, purpose: 'LISTING_FEE', lotId, reason: 'LOT_WITHDRAWN' })]);
    const pays = await adm.get('/api/v1/admin/payments?status=REFUNDED&purpose=DEPOSIT').expect(200);
    expect(pays.body.total).toBe(4);
    expect((await adm.get('/api/v1/admin/payments?status=REFUNDED').expect(200)).body.total).toBe(5);
    const parts = await ctx.prisma.participation.findMany({ where: { auctionId } });
    expect(parts.every((p) => p.status === 'REFUNDED' && p.reason === 'LOT_WITHDRAWN')).toBe(true);
    const fin2 = await adm.get('/api/v1/admin/finance').expect(200);
    // Only the entry fee of the flat in moderation is left at the provider.
    expect(fin2.body.balances).toMatchObject({ pspClearingTiyn: -FEE, usersFrozenTiyn: FEE, listingFeesFrozenTiyn: FEE });
    expect(fin2.body.reconciliation).toMatchObject({ ok: true, refundsInFlightTiyn: 0 });
    const journal = await adm.get('/api/v1/admin/finance/journal?type=DEPOSIT_REFUND').expect(200);
    expect(journal.body.total).toBe(4);
    expect(journal.body.items[0].postings.map((p: { amountTiyn: number }) => p.amountTiyn)).toEqual([-DEPOSIT, DEPOSIT]);
    const st2 = await b.get(`/api/v1/auctions/${auctionId}/participation`).expect(200);
    expect(st2.body.refund).toMatchObject({ status: 'SUCCEEDED', amountTiyn: DEPOSIT });
  });

  it('coming back from the payment page grants nothing: only the webhook or a server-side status check admits', async () => {
    const b = await buyer4();
    const s = await applyAndStart(b);
    // The browser "returns to success" without any notification.
    const sync = await b.post(`/api/v1/payments/${s.paymentId}/sync`).expect(200);
    expect(sync.body.status).toBe('PENDING');
    let st = await b.get(`/api/v1/auctions/${auctionId}/participation`).expect(200);
    expect(st.body.participation.status).toBe('PENDING_PAYMENT');
    expect((await b.get('/api/v1/me/wallet').expect(200)).body.frozenTiyn).toBe(0);
    // Starting again continues the same payment.
    const again = await b.post(`/api/v1/participations/${s.participationId}/deposit`, {}, key()).expect(200);
    expect(again.body.paymentId).toBe(s.paymentId);

    // The bank takes the money but its notification is delayed: the server-side check admits.
    await pay(b, s.simId, 'delayed').expect(200);
    st = await b.get(`/api/v1/auctions/${auctionId}/participation`).expect(200);
    expect(st.body.participation.status).toBe('PENDING_PAYMENT');
    const synced = await b.post(`/api/v1/payments/${s.paymentId}/sync`).expect(200);
    expect(synced.body.status).toBe('PAID');
    st = await b.get(`/api/v1/auctions/${auctionId}/participation`).expect(200);
    expect(st.body.participation.status).toBe('ADMITTED');
    // The late notification changes nothing.
    await drain(ctx);
    expect(await ctx.prisma.journalEntry.count({ where: { refId: s.participationId } })).toBe(1);
    expect((await b.get('/api/v1/me/wallet').expect(200)).body.frozenTiyn).toBe(DEPOSIT);
  });

  it('AT27: a repeated webhook makes one ledger entry; a failed payment gives no admission and can be retried', async () => {
    const b = await buyer4();
    const s = await applyAndStart(b);
    await pay(b, s.simId, 'fail').expect(200);
    let st = await b.get(`/api/v1/auctions/${auctionId}/participation`).expect(200);
    expect(st.body.participation.status).toBe('PENDING_PAYMENT');
    expect(st.body.payment.status).toBe('FAILED');
    expect(await ctx.prisma.journalEntry.count({ where: { refId: s.participationId } })).toBe(0);

    const d2 = await b.post(`/api/v1/participations/${s.participationId}/deposit`, {}, key()).expect(200);
    expect(d2.body.paymentId).not.toBe(s.paymentId);
    const sim2 = String(d2.body.redirectUrl).split('/').pop()!;
    await pay(b, sim2, 'double').expect(200);
    st = await b.get(`/api/v1/auctions/${auctionId}/participation`).expect(200);
    expect(st.body.participation.status).toBe('ADMITTED');
    expect(await ctx.prisma.journalEntry.count({ where: { refId: s.participationId } })).toBe(1);
    expect(await ctx.prisma.webhookEvent.count({ where: { eventId: `${sim2}:result` } })).toBe(1);
    expect((await b.get('/api/v1/me/wallet').expect(200)).body.frozenTiyn).toBe(DEPOSIT);
    // Pressing the button again on a finished payment repeats the same notification: still one entry.
    await pay(b, sim2, 'success').expect(200);
    expect(await ctx.prisma.journalEntry.count({ where: { refId: s.participationId } })).toBe(1);
    await b.post(`/api/v1/participations/${s.participationId}/deposit`, {}, key()).expect(409).expect((r) => expect(r.body.code).toBe('ALREADY_ADMITTED'));
  });

  it('a forged webhook signature is refused with 400 and audited; a valid one for an unknown payment is 404', async () => {
    const b = await buyer4();
    const s = await applyAndStart(b);
    const sim = ctx.get<PaymentSimulator>(PAYMENT_PROVIDER as unknown as string);
    const hook = sim.buildWebhook({ kind: 'PAYMENT', providerId: s.simId, orderId: s.paymentId, status: 'PAID', amountTiyn: BigInt(DEPOSIT) }, 'result');
    const { default: request } = await import('supertest');
    await request(ctx.http)
      .post('/api/v1/webhooks/freedompay')
      .set('Content-Type', 'application/json')
      .set('X-Signature', 'deadbeef')
      .send(hook.body)
      .expect(400)
      .expect((r) => expect(r.body.code).toBe('WEBHOOK_BAD_SIGNATURE'));
    // Body changed after signing (amount tampered).
    await request(ctx.http)
      .post('/api/v1/webhooks/freedompay')
      .set('Content-Type', 'application/json')
      .set('X-Signature', hook.headers['x-signature'])
      .send(hook.body.replace(String(DEPOSIT), '1'))
      .expect(400);
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'WEBHOOK_BAD_SIGNATURE' } })).toBe(2);
    expect(await ctx.prisma.webhookEvent.count({ where: { signatureOk: false } })).toBe(2);
    const st = await b.get(`/api/v1/auctions/${auctionId}/participation`).expect(200);
    expect(st.body.participation.status).toBe('PENDING_PAYMENT');

    // The genuine notification over HTTP is accepted and admits.
    await request(ctx.http).post('/api/v1/webhooks/freedompay').set('Content-Type', 'application/json').set('X-Signature', hook.headers['x-signature']).send(hook.body).expect(200);
    expect((await b.get(`/api/v1/auctions/${auctionId}/participation`).expect(200)).body.participation.status).toBe('ADMITTED');

    const ghost = sim.buildWebhook({ kind: 'PAYMENT', providerId: 'sim_pay_none', orderId: randomUUID(), status: 'PAID', amountTiyn: 1n }, 'result');
    await request(ctx.http).post('/api/v1/webhooks/freedompay').set('Content-Type', 'application/json').set('X-Signature', ghost.headers['x-signature']).send(ghost.body).expect(404);
  });

  it('AT16: an admission is valid only for its own auction; another user’s participation cannot be paid', async () => {
    // A second published lot with its own auction.
    const src = await ctx.prisma.lot.findUniqueOrThrow({ where: { id: lotId }, include: { translations: true, auction: true } });
    const asset = await ctx.prisma.asset.create({ data: { category: 'APARTMENT', registryKey: '20:316:555:001' } });
    const lot2 = await ctx.prisma.lot.create({
      data: {
        assetId: asset.id,
        category: 'APARTMENT',
        city: 'Астана',
        addressFull: 'Астана, ул. Кабанбай батыра 1, кв. 2',
        addressPublic: 'Есиль',
        attrs: { cadastralNumber: '20:316:555:001', areaM2: '50.00', rooms: 2, floor: 2, floorsTotal: 9 },
        sellerUserId: src.sellerUserId,
        status: 'PUBLISHED',
        proposedBaseTenge: 20_000_000n,
        approvedBaseTenge: 20_000_000n,
        startPriceTenge: 10_600_000n,
        depositTiyn: 106_000_000n,
        visibleFields: src.visibleFields,
        translations: { create: src.translations.map((t) => ({ lang: t.lang, title: `${t.title} 2`, description: t.description, source: t.source })) },
      },
    });
    const a2 = await ctx.prisma.auction.create({
      data: {
        lotId: lot2.id,
        startsAt: src.auction!.startsAt,
        firstBidDeadlineAt: src.auction!.firstBidDeadlineAt,
        admissionClosesAt: src.auction!.admissionClosesAt,
        basePriceTenge: 20_000_000n,
        startPriceBp: 5300,
        startPriceTenge: 10_600_000n,
        rulesVersion: 0,
      },
    });
    const parts = ctx.get(ParticipationService);
    await expect(parts.assertAdmitted(ctx.prisma, auctionId, ids.buyer1)).resolves.toMatchObject({ status: 'ADMITTED' });
    await expect(parts.assertAdmitted(ctx.prisma, a2.id, ids.buyer1)).rejects.toMatchObject({ code: 'NOT_ADMITTED' });

    const b1 = await loginAs(ctx, '930909300005', '+77000000021');
    const other = await b1.get(`/api/v1/auctions/${a2.id}/participation`).expect(200);
    expect(other.body).toMatchObject({ participation: null, depositTiyn: 106_000_000 });

    // Buyer 4 applies to lot 2; buyer 1 cannot pay or read that participation's payment.
    const b4 = await buyer4();
    const s = await applyAndStart(b4, a2.id);
    await b1.post(`/api/v1/participations/${s.participationId}/deposit`, {}, key()).expect(404);
    await b1.get(`/api/v1/payments/${s.paymentId}`).expect(404);
    await b1.post(`/api/v1/payments/${s.paymentId}/sync`).expect(404);
    await pay(b4, s.simId, 'success').expect(200);
    // Each auction numbers its participants separately; the deposit is the one of that lot.
    const st = await b4.get(`/api/v1/auctions/${a2.id}/participation`).expect(200);
    expect(st.body.participation).toMatchObject({ status: 'ADMITTED', pseudonym: 'Участник 1', depositTiyn: 106_000_000 });
    await expect(parts.assertAdmitted(ctx.prisma, auctionId, ids.buyer4)).rejects.toMatchObject({ code: 'NOT_ADMITTED' });
  });

  it('who cannot apply: the seller, a banned user, without accepting the rules, after the start', async () => {
    const seller = await loginAs(ctx, '880808400000', '+77000000010');
    const st = await seller.get(`/api/v1/auctions/${auctionId}/participation`).expect(200);
    expect(st.body.blocked).toBe('SELLER_CANNOT_PARTICIPATE');
    await seller.post(`/api/v1/auctions/${auctionId}/participation`, ACCEPT).expect(403).expect((r) => expect(r.body.code).toBe('SELLER_CANNOT_PARTICIPATE'));

    const b = await buyer4();
    await b.post(`/api/v1/auctions/${auctionId}/participation`, { acceptDepositTerms: true }).expect(400);
    await b.post(`/api/v1/auctions/${auctionId}/participation`, { acceptDepositTerms: true, acceptPublicOffer: false }).expect(400);
    const p = await b.post(`/api/v1/auctions/${auctionId}/participation`, ACCEPT).expect(200);
    // Applying twice returns the same participation; the consents are recorded with versions.
    const p2 = await b.post(`/api/v1/auctions/${auctionId}/participation`, ACCEPT).expect(200);
    expect(p2.body.id).toBe(p.body.id);
    expect(await ctx.prisma.consent.count({ where: { userId: ids.buyer4, documentType: 'DEPOSIT_TERMS' } })).toBe(1);
    await b.post(`/api/v1/participations/${p.body.id}/deposit`, {}).expect(400).expect((r) => expect(r.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED'));

    // Admission only in advance (D08): after the start nobody can apply or pay.
    ctx.clock.advance(25 * 3_600_000);
    const b2 = await loginAs(ctx, '930909300005', '+77000000021');
    await b2.get(`/api/v1/auctions/${auctionId}/participation`).expect(200).expect((r) => expect(r.body.admissionOpen).toBe(false));
    const late = await loginAs(ctx, '880808400000', '+77000000010', 'fp-test-device-2');
    await late.post(`/api/v1/auctions/${auctionId}/participation`, ACCEPT).expect(409).expect((r) => expect(r.body.code).toBe('ADMISSION_CLOSED'));
    const b4 = await loginAs(ctx, '990101300013', '+77000000024', 'fp-test-device-3');
    await b4.post(`/api/v1/participations/${p.body.id}/deposit`, {}, key()).expect(409).expect((r) => expect(r.body.code).toBe('ADMISSION_CLOSED'));
  });

  it('money that arrives after the start is not an admission: it is frozen, refused and sent straight back', async () => {
    const b = await buyer4();
    const s = await applyAndStart(b);
    ctx.clock.advance(25 * 3_600_000);
    const b4 = await loginAs(ctx, '990101300013', '+77000000024', 'fp-test-device-late');
    await pay(b4, s.simId, 'success').expect(200);
    const st = await b4.get(`/api/v1/auctions/${auctionId}/participation`).expect(200);
    expect(st.body.participation).toMatchObject({ status: 'REJECTED', reason: 'ADMISSION_CLOSED', pseudonym: null });
    expect(st.body.refund).toMatchObject({ amountTiyn: DEPOSIT });
    await drain(ctx);
    const w = await b4.get('/api/v1/me/wallet').expect(200);
    expect(w.body).toMatchObject({ frozenTiyn: 0, holds: [] });
    const hist = await b4.get('/api/v1/me/wallet/entries').expect(200);
    expect(hist.body.items.map((i: { type: string; amountTiyn: number }) => [i.type, i.amountTiyn])).toEqual([
      ['DEPOSIT_REFUND', -DEPOSIT],
      ['DEPOSIT_IN', DEPOSIT],
    ]);
    expect(hist.body.items[0].refundStatus).toBe('SUCCEEDED');
    expect((await ledger().reconcile()).ok).toBe(true);
  });

  it('a refund declined by the bank waits for an admin: manual retry sends it again', async () => {
    await ctx.get(RedisService).client.set(SIM_REFUND_FAIL_KEY, '1');
    const adm = await admin();
    expect((await adm.get('/api/v1/admin/demo/psp').expect(200)).body.refundFail).toBe(true);
    await adm.post(`/api/v1/admin/lots/${lotId}/withdraw`, { reason: 'Снятие для проверки возвратов' }).expect(200);
    await drain(ctx);
    let list = await adm.get('/api/v1/admin/refunds?status=FAILED&purpose=DEPOSIT').expect(200);
    expect(list.body.total).toBe(3);
    expect(list.body.items[0].lastError).toContain('банк');
    // The seller's entry fee goes back the same way and waits as well.
    expect((await adm.get('/api/v1/admin/refunds?status=FAILED&purpose=LISTING_FEE').expect(200)).body.total).toBe(1);
    // The money already left the buyer's hold in the ledger; the refund is "in flight" until the bank confirms.
    const fin = await adm.get('/api/v1/admin/finance').expect(200);
    expect(fin.body.reconciliation).toMatchObject({ ok: true, refundsInFlightTiyn: 3 * DEPOSIT + FEE });
    expect(await ctx.prisma.notification.count({ where: { type: 'REFUND_FAILED' } })).toBeGreaterThan(0);

    const id = list.body.items[0].id as string;
    await adm.post(`/api/v1/admin/refunds/${id}/retry`, { reason: 'Повтор' }).expect(400); // no Idempotency-Key
    await adm.post('/api/v1/admin/demo/psp', { refundFail: false }).expect(200);
    await adm.post(`/api/v1/admin/refunds/${id}/retry`, { reason: 'Банк восстановил работу' }, key()).expect(200);
    await drain(ctx);
    list = await adm.get('/api/v1/admin/refunds?status=SUCCEEDED').expect(200);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0].id).toBe(id);
    await adm.post(`/api/v1/admin/refunds/${id}/retry`, { reason: 'Ещё раз' }, key()).expect(409).expect((r) => expect(r.body.code).toBe('REFUND_NOT_RETRYABLE'));
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'DEPOSIT_REFUND_RETRY' } })).toBe(1);
    // Ordinary users have no access to the money administration.
    const b = await buyer4();
    await b.get('/api/v1/admin/payments').expect(401);
  });

  it('ledger invariants hold on random sequences of operations and are enforced by the database', async () => {
    const tx = ctx.get(TxService);
    const users = [ids.buyer1, ids.buyer2, ids.buyer3, ids.buyer4];
    let seed = 20261202;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return (seed >>> 8) % n;
    };
    const holds: Array<{ user: string; hold: string; left: bigint }> = [];
    let refused = 0;
    for (let i = 0; i < 150; i++) {
      const op = rnd(4);
      if (op <= 1 || holds.length === 0) {
        const user = users[rnd(users.length)];
        const hold = randomUUID();
        const amount = BigInt(1 + rnd(5_000_000));
        await tx.run((db) => ledger().post(db, { type: 'DEPOSIT_IN', refType: 'test', refId: hold, idempotencyKey: `in:${i}`, postings: depositInPostings(user, hold, amount) }));
        holds.push({ user, hold, left: amount });
      } else if (op === 2) {
        const h = holds[rnd(holds.length)];
        const amount = h.left === 0n ? 1n : BigInt(1 + rnd(Number(h.left)));
        const run = tx.run((db) => ledger().post(db, { type: 'DEPOSIT_REFUND', refType: 'test', refId: h.hold, idempotencyKey: `out:${i}`, postings: depositRefundPostings(h.user, h.hold, amount) }));
        if (h.left === 0n) {
          await expect(run).rejects.toMatchObject({ code: 'INSUFFICIENT_FUNDS' });
          refused++;
        } else {
          await run;
          h.left -= amount;
        }
      } else {
        // More than the hold contains, even when the user's other holds would cover it.
        const h = holds[rnd(holds.length)];
        await expect(
          tx.run((db) => ledger().post(db, { type: 'DEPOSIT_REFUND', refType: 'test', refId: h.hold, idempotencyKey: `over:${i}`, postings: depositRefundPostings(h.user, h.hold, h.left + 1n) })),
        ).rejects.toMatchObject({ code: 'INSUFFICIENT_FUNDS' });
        refused++;
      }
    }
    expect(refused).toBeGreaterThan(10);
    const r = await ledger().reconcile();
    expect(r.totalTiyn).toBe(0n);
    expect(r.cacheMismatches).toEqual([]);
    expect(r.unbalancedEntries).toBe(0);
    for (const u of users) {
      const expected = holds.filter((h) => h.user === u).reduce((s, h) => s + h.left, 0n) + (u === ids.buyer4 ? 0n : BigInt(DEPOSIT));
      expect((await ledger().userBalances(u)).frozenTiyn).toBe(expected);
    }
    expect(await ctx.prisma.ledgerAccount.count({ where: { ownerType: 'USER', balanceTiyn: { lt: 0 } } })).toBe(0);

    // The same idempotency key, even in parallel, produces one entry.
    const hold = randomUUID();
    const same = () => tx.run((db) => ledger().post(db, { type: 'DEPOSIT_IN', refType: 'test', refId: hold, idempotencyKey: 'same-key', postings: depositInPostings(ids.buyer4, hold, 500n) }));
    const res = await Promise.all([same(), same(), same(), same()]);
    expect(res.filter((x) => x.created)).toHaveLength(1);
    expect(new Set(res.map((x) => x.entryId)).size).toBe(1);
    expect(await ledger().holdBalance(ctx.prisma, ids.buyer4, hold)).toBe(500n);

    // Code-level rules.
    const bad = (postings: Parameters<LedgerService['post']>[1]['postings']) =>
      tx.run((db) => ledger().post(db, { type: 'ADJUSTMENT', refType: 'test', refId: hold, idempotencyKey: randomUUID(), postings }));
    await expect(bad([{ account: { owner: 'EXTERNAL', kind: 'PSP_CLEARING' }, amountTiyn: -5n }, { account: { owner: 'USER', userId: ids.buyer4, kind: 'AVAILABLE' }, amountTiyn: 4n }])).rejects.toMatchObject({ code: 'LEDGER_RULE_VIOLATED' });
    await expect(bad([{ account: { owner: 'USER', userId: ids.buyer4, kind: 'FROZEN' }, amountTiyn: 5n }, { account: { owner: 'EXTERNAL', kind: 'PSP_CLEARING' }, amountTiyn: -5n }])).rejects.toMatchObject({ code: 'LEDGER_RULE_VIOLATED' });
    await expect(bad([{ account: { owner: 'USER', userId: ids.buyer4, kind: 'AVAILABLE' }, amountTiyn: -1n }, { account: { owner: 'PLATFORM', kind: 'PLATFORM_REVENUE' }, amountTiyn: 1n }])).rejects.toMatchObject({ code: 'INSUFFICIENT_FUNDS' });

    // Database-level rules: even raw SQL cannot break the ledger.
    const acc = await ctx.prisma.ledgerAccount.findFirstOrThrow({ where: { ownerType: 'USER', ownerId: ids.buyer1, kind: 'FROZEN' } });
    const posting = await ctx.prisma.posting.findFirstOrThrow({ where: { accountId: acc.id } });
    await expect(ctx.prisma.$executeRawUnsafe(`UPDATE ledger_accounts SET balance_tiyn = balance_tiyn + 100 WHERE id = '${acc.id}'`)).rejects.toThrow(/only through postings/);
    await expect(ctx.prisma.$executeRawUnsafe(`UPDATE postings SET amount_tiyn = 1 WHERE id = '${posting.id}'`)).rejects.toThrow(/append-only/);
    await expect(ctx.prisma.$executeRawUnsafe(`DELETE FROM postings WHERE id = '${posting.id}'`)).rejects.toThrow(/append-only/);
    await expect(ctx.prisma.$executeRawUnsafe(`DELETE FROM journal_entries WHERE id = '${posting.entryId}'`)).rejects.toThrow(/append-only/);
    await expect(ctx.prisma.$executeRawUnsafe(`DELETE FROM ledger_accounts WHERE id = '${acc.id}'`)).rejects.toThrow(/cannot be deleted/);
    // One-sided entry: refused at commit by the deferred trigger.
    await expect(
      ctx.prisma.$transaction(async (db) => {
        const e = await db.journalEntry.create({ data: { type: 'ADJUSTMENT', refType: 'test', refId: hold, idempotencyKey: randomUUID(), createdBy: ids.admin1, approvedBy: ids.admin2 } });
        await db.posting.create({ data: { entryId: e.id, accountId: acc.id, amountTiyn: 100n, holdRef: hold } });
      }),
    ).rejects.toThrow(/not balanced/);
    await expect(ctx.prisma.journalEntry.create({ data: { type: 'ADJUSTMENT', refType: 'test', refId: hold, idempotencyKey: randomUUID(), createdBy: ids.admin1, approvedBy: ids.admin2 } })).rejects.toThrow(/not balanced/);
    // A manual correction needs two different admins even in raw SQL (stage 7).
    await expect(ctx.prisma.journalEntry.create({ data: { type: 'ADJUSTMENT', refType: 'test', refId: hold, idempotencyKey: randomUUID() } })).rejects.toThrow(/journal_entries_adjustment_chk/);
    await expect(ctx.prisma.journalEntry.create({ data: { type: 'ADJUSTMENT', refType: 'test', refId: hold, idempotencyKey: randomUUID(), createdBy: ids.admin1, approvedBy: ids.admin1 } })).rejects.toThrow(/journal_entries_adjustment_chk/);
    expect((await ledger().reconcile()).unbalancedEntries).toBe(0);
  });

  it('the daily reconciliation audits its result; lost notifications are recovered by the sweeper', async () => {
    const jobs = ctx.get(WalletJobs);
    expect(await jobs.dailyReconciliation(true)).toBe(true);
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'LEDGER_RECONCILED' } })).toBe(1);

    const b = await buyer4();
    const s = await applyAndStart(b);
    const sim = ctx.get<PaymentSimulator>(PAYMENT_PROVIDER as unknown as string);
    await sim.decide(s.simId, true); // the bank took the money, the notification never arrived
    expect(await ctx.get(PaymentsService).sweepPending(0)).toBe(1);
    const st = await b.get(`/api/v1/auctions/${auctionId}/participation`).expect(200);
    expect(st.body.participation.status).toBe('ADMITTED');
    expect(await jobs.dailyReconciliation(true)).toBe(true);
  });
});
