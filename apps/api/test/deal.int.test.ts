import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { adminLogin, agentFor, drain, flushRedis, lastCode, loginAs, resetDb, seedDemo, createTestApp, type Agent, type TestCtx, mvpAuction } from './helpers';
import { DEMO_CADASTRAL } from '../src/seed/demo-lots';
import { AuctionEngine } from '../src/modules/auctions/auction.engine';
import { DealService } from '../src/modules/deals/deal.service';
import { LedgerService } from '../src/modules/ledger/ledger.service';
import { dealFee, formatTiyn } from '@jso/shared';

const START = 15_900_000;
const SECOND = 16_377_000;
const THIRD = 16_868_310;
const DEPOSIT = 159_000_000; // tiyn
const FEE = 84_341_600; // 5% of 16 868 310 ₸, rounded up to a tenge
/** The seller's entry fee of the published flat (paid in the seed): counted towards the fee (docs/08 §2.3). */
const LFEE = 50_000_000;
/** The same seller's other flat waits for moderation with its entry fee frozen too: it never moves here. */
const MOD = 50_000_000n;
const HOUR = 3_600_000;

const SELLER = ['880808400000', '+77000000010'] as const;
const DIRECTOR = ['910707300003', '+77000000011'] as const;
const B1 = ['930909300005', '+77000000021'] as const;
const B2 = ['000101500001', '+77000000022'] as const;
const B3 = ['890101300012', '+77000000023'] as const;

describe('stage 6: deal', () => {
  let ctx: TestCtx;
  let ids: Record<string, string>;
  let auctionId: string;
  let lotId: string;
  let fp = 0;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => ctx.close());
  beforeEach(async () => {
    ctx.clock.reset();
    await resetDb(ctx);
    await flushRedis(ctx);
    ids = await seedDemo(ctx);
    const a = await ctx.prisma.auction.findFirstOrThrow({ where: { lot: { asset: { registryKey: DEMO_CADASTRAL.published } } } });
    auctionId = a.id;
    lotId = a.lotId;
    // MVP scenario of this file (guide §9): no descent, applications stop at the start, quorum 1.
    await mvpAuction(ctx, auctionId);
  });

  const deals = () => ctx.get(DealService);
  const ledger = () => ctx.get(LedgerService);
  const key = () => ({ 'Idempotency-Key': randomUUID() });
  /** Every sign-in uses a new device and waits out the SMS resend interval. */
  const login = (who: readonly [string, string]) => {
    ctx.clock.advance(61_000);
    return loginAs(ctx, who[0], who[1], `fp-deal-${++fp}`);
  };
  const admin1 = () => adminLogin(ctx, '850515400002');
  const admin2 = () => adminLogin(ctx, '920303300009');
  const deal = (id: string) => ctx.prisma.deal.findUniqueOrThrow({ where: { id } });
  const part = (userKey: string) => ctx.prisma.participation.findUniqueOrThrow({ where: { auctionId_userId: { auctionId, userId: ids[userKey]! } } });
  const balances = (userKey: string) => ledger().userBalances(ids[userKey]!);
  const platform = () => ledger().platformBalances();
  const reconciled = async () => {
    await drain(ctx);
    expect((await ledger().reconcile()).ok).toBe(true);
  };

  /** Runs the auction of the main example: buyer 3 wins at 16 868 310 ₸, buyer 2 is the runner-up, buyer 1 is refunded. */
  async function finishAuction(bidders: 1 | 3 = 3): Promise<string> {
    const engine = ctx.get(AuctionEngine);
    ctx.clock.advance(1500);
    await engine.tick();
    const b1 = await loginAs(ctx, B1[0], B1[1]);
    const bid = async (a: Agent, amountTenge: number) => {
      const v = (await ctx.prisma.auction.findUniqueOrThrow({ where: { id: auctionId } })).version;
      await a.post(`/api/v1/auctions/${auctionId}/bids`, { expectedVersion: v, amountTenge }, key()).expect(201);
    };
    await bid(b1, START);
    if (bidders === 3) {
      await bid(await loginAs(ctx, B2[0], B2[1]), SECOND);
      await bid(await loginAs(ctx, B3[0], B3[1]), THIRD);
    }
    ctx.clock.advance(50_001);
    expect(await engine.tick()).toBe(1);
    await drain(ctx);
    const d = await ctx.prisma.deal.findFirstOrThrow({ where: { auctionId } });
    expect(d.status).toBe('AWAITING_SELLER');
    return d.id;
  }

  /** Seller agrees → admin marks the contract as signed → both confirm. Returns the agents. */
  async function toCompletionPending(dealId: string, buyer: readonly [string, string] = B3) {
    const seller = await login(SELLER);
    await seller.post(`/api/v1/deals/${dealId}/agree`, {}, key()).expect(200);
    const adm = await admin1();
    await adm.post(`/api/v1/admin/deals/${dealId}/signed`, {}, key()).expect(200);
    const b = await login(buyer);
    return { seller, buyer: b, adm };
  }

  it('§21.2 steps 5–6: agreement opens contacts (AT04), the notary, both confirmations and the admin check complete the deal (AT10); AT31: fee 843 416 ₸ = 500 000 from the entry fee + 343 416 from the deposit, the seller gets 1 246 584 ₸', async () => {
    const dealId = await finishAuction();
    const seller = await login(SELLER);
    const buyer = await login(B3);
    const stranger = await login(B1);

    // Before the answer: nobody sees contacts; a stranger does not even see the deal.
    let s = (await seller.get(`/api/v1/deals/${dealId}`).expect(200)).body;
    expect(s).toMatchObject({ role: 'SELLER', status: 'AWAITING_SELLER', priceTenge: THIRD, counterparty: null });
    expect((await buyer.get(`/api/v1/deals/${dealId}`).expect(200)).body).toMatchObject({ role: 'BUYER', counterparty: null });
    await stranger.get(`/api/v1/deals/${dealId}`).expect(404);
    expect((await stranger.post(`/api/v1/deals/${dealId}/agree`, {}, key()).expect(404)).body.code).toBe('DEAL_NOT_FOUND');
    expect((await buyer.post(`/api/v1/deals/${dealId}/agree`, {}, key()).expect(403)).body.code).toBe('ACCESS_DENIED');
    expect((await seller.get('/api/v1/me/deals').expect(200)).body.deals).toHaveLength(1);
    expect((await stranger.get('/api/v1/me/deals').expect(200)).body.deals).toHaveLength(0);

    // The seller agrees: the deposit moves to the seller's frozen balance, five days for the notary.
    const t0 = ctx.clock.now().getTime();
    const k = key();
    await seller.post(`/api/v1/deals/${dealId}/agree`, {}, k).expect(200);
    await seller.post(`/api/v1/deals/${dealId}/agree`, {}, k).expect(200); // same key
    await seller.post(`/api/v1/deals/${dealId}/agree`, {}, key()).expect(200); // repeated click with a new key
    let d = await deal(dealId);
    expect(d).toMatchObject({ status: 'NOTARY_PENDING', depositTiyn: BigInt(DEPOSIT), sellerRespondedBy: ids.seller });
    expect(d.notaryDeadlineAt!.getTime() - t0).toBeGreaterThanOrEqual(5 * 24 * HOUR - 2 * HOUR);
    expect(d.notaryDeadlineAt!.getTime() - t0).toBeLessThanOrEqual(5 * 24 * HOUR + 2 * HOUR);
    expect(await ctx.prisma.journalEntry.count({ where: { type: 'DEPOSIT_TO_SELLER', refId: dealId } })).toBe(1);
    expect(await balances('buyer3')).toEqual({ availableTiyn: 0n, frozenTiyn: 0n });
    expect(await balances('seller')).toEqual({ availableTiyn: 0n, frozenTiyn: BigInt(DEPOSIT + LFEE) + MOD });
    expect(await ledger().holdBalance(ctx.prisma, ids.seller!, dealId)).toBe(BigInt(DEPOSIT));
    const entryFee = await ctx.prisma.listingFee.findFirstOrThrow({ where: { lotId } });
    expect(entryFee).toMatchObject({ status: 'PAID', amountTiyn: BigInt(LFEE), userId: ids.seller });

    // Contacts: only for the two sides of this deal.
    s = (await seller.get(`/api/v1/deals/${dealId}`).expect(200)).body;
    expect(s.counterparty).toMatchObject({ phone: B3[1] });
    expect(s.counterparty.fullName.length).toBeGreaterThan(3);
    // «Комиссия 5%: 843 416 ₸. Из взноса: 500 000 ₸, из задатка: 343 416 ₸. К выводу: 1 246 584 ₸».
    expect(s.money).toMatchObject({
      depositTiyn: DEPOSIT,
      feeBp: 500,
      feeTiyn: FEE,
      listingFeeTiyn: LFEE,
      feeFromListingTiyn: LFEE,
      feeFromDepositTiyn: FEE - LFEE,
      listingReturnedTiyn: 0,
      sellerNetTiyn: 124_658_400,
      feeDebtTiyn: 0,
      remainderTiyn: THIRD * 100 - DEPOSIT,
    });
    // The buyer does not see the seller's figures.
    expect((await buyer.get(`/api/v1/deals/${dealId}`).expect(200)).body.money).toMatchObject({ feeTiyn: FEE, listingFeeTiyn: null, sellerNetTiyn: null, compensationTiyn: null });
    expect((await buyer.get(`/api/v1/deals/${dealId}`).expect(200)).body.counterparty).toMatchObject({ phone: SELLER[1] });
    await stranger.get(`/api/v1/deals/${dealId}`).expect(404);
    // The seller's wallet shows the frozen deposit with the lot.
    const w = (await seller.get('/api/v1/me/wallet').expect(200)).body;
    expect(w.holds).toHaveLength(3);
    expect(w.holds).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ holdRef: dealId, amountTiyn: DEPOSIT, kind: 'DEAL', lotId }),
        expect.objectContaining({ holdRef: entryFee.id, amountTiyn: LFEE, kind: 'LISTING_FEE', lotId, status: 'PAID' }),
      ]),
    );

    // The admin appoints the meeting; both sides are notified by SMS.
    const adm = await admin1();
    const at = new Date(ctx.clock.now().getTime() + 48 * HOUR).toISOString();
    await adm.post(`/api/v1/admin/deals/${dealId}/meeting`, { at, notary: 'Нотариус Ахметова А. А.', address: 'Алматы, пр. Абая, 10' }).expect(200);
    expect((await buyer.get(`/api/v1/deals/${dealId}`).expect(200)).body.meeting).toMatchObject({ at, notary: 'Нотариус Ахметова А. А.' });
    expect(await ctx.prisma.notification.count({ where: { type: 'DEAL_MEETING_SET', dealId } })).toBe(2);

    // Nobody can confirm before the contract is signed; the admin cannot complete without the parties.
    expect((await seller.post(`/api/v1/deals/${dealId}/confirm`, {}, key()).expect(409)).body.code).toBe('DEAL_WRONG_STATE');
    expect((await adm.post(`/api/v1/admin/deals/${dealId}/complete`, { paymentChecked: true, documentsChecked: true }, key()).expect(409)).body.code).toBe('DEAL_WRONG_STATE');
    await adm.post(`/api/v1/admin/deals/${dealId}/signed`, {}, key()).expect(200);
    expect((await deal(dealId)).status).toBe('COMPLETION_PENDING');
    await seller.post(`/api/v1/deals/${dealId}/confirm`, {}, key()).expect(200);
    expect((await adm.post(`/api/v1/admin/deals/${dealId}/complete`, { paymentChecked: true, documentsChecked: true }, key()).expect(409)).body.code).toBe('DEAL_NOT_CONFIRMED_BY_PARTIES');
    await stranger.post(`/api/v1/deals/${dealId}/confirm`, {}, key()).expect(404);
    const c = await buyer.post(`/api/v1/deals/${dealId}/confirm`, {}, key()).expect(200);
    expect(c.body).toMatchObject({ sellerConfirmed: true, buyerConfirmed: true, status: 'COMPLETION_PENDING' });
    expect(await ctx.prisma.adminTask.count({ where: { dealId, type: 'FINAL_REVIEW', status: 'OPEN' } })).toBe(1);
    // Both ticks are required from the admin.
    await adm.post(`/api/v1/admin/deals/${dealId}/complete`, { paymentChecked: true, documentsChecked: false }, key()).expect(400);

    // The runner-up is still held until the very end.
    expect((await part('buyer2')).status).toBe('HELD_RUNNER_UP');
    const ck = key();
    const done = await adm.post(`/api/v1/admin/deals/${dealId}/complete`, { paymentChecked: true, documentsChecked: true, note: 'Оплата и документы проверены' }, ck).expect(200);
    expect(done.body).toMatchObject({ status: 'COMPLETED', feeTiyn: FEE, feeDebtTiyn: 0 });
    await adm.post(`/api/v1/admin/deals/${dealId}/complete`, { paymentChecked: true, documentsChecked: true, note: 'Оплата и документы проверены' }, ck).expect(200);
    await adm.post(`/api/v1/admin/deals/${dealId}/complete`, { paymentChecked: true, documentsChecked: true }, key()).expect(200);
    expect(await ctx.prisma.journalEntry.count({ where: { type: 'FEE_CHARGE', refId: dealId } })).toBe(1);

    d = await deal(dealId);
    expect(d).toMatchObject({
      status: 'COMPLETED',
      feeBp: 500,
      feeTiyn: BigInt(FEE),
      feeDebtTiyn: 0n,
      listingFeeAppliedTiyn: BigInt(LFEE),
      listingFeeReturnedTiyn: 0n,
      adminReviewedBy: ids.admin1,
    });
    // 1 590 000 − 343 416 = 1 246 584 ₸ to withdraw; only the other flat's fee stays frozen.
    expect(await balances('seller')).toEqual({ availableTiyn: 124_658_400n, frozenTiyn: MOD });
    expect((await platform()).platformRevenueTiyn).toBe(BigInt(FEE));
    // One FEE_CHARGE entry holds the whole offset.
    const charge = await ctx.prisma.journalEntry.findFirstOrThrow({ where: { type: 'FEE_CHARGE', refId: dealId }, include: { postings: { include: { account: true } } } });
    expect(charge.postings.map((p) => [p.account.kind, p.holdRef, p.amountTiyn]).sort((a, b) => Number(a[2]) - Number(b[2]))).toEqual([
      ['FROZEN', dealId, BigInt(-DEPOSIT)],
      ['FROZEN', entryFee.id, BigInt(-LFEE)],
      ['PLATFORM_REVENUE', null, BigInt(FEE)],
      ['AVAILABLE', null, 124_658_400n],
    ]);
    expect(await ctx.prisma.listingFee.findUniqueOrThrow({ where: { id: entryFee.id } })).toMatchObject({ status: 'APPLIED', dealId, journalEntryId: charge.id, settleReason: 'DEAL_COMPLETED' });
    const applied = await ctx.prisma.notification.findFirstOrThrow({ where: { type: 'LISTING_FEE_APPLIED', userId: ids.seller } });
    expect(applied.payloadJson).toMatchObject({ fee: formatTiyn(84_341_600n), fromListing: formatTiyn(50_000_000n), fromDeposit: formatTiyn(34_341_600n), amount: formatTiyn(124_658_400n) });
    expect((await part('buyer3')).status).toBe('APPLIED_TO_DEAL');
    expect((await part('buyer2')).status).toBe('REFUNDED');
    expect(await balances('buyer2')).toEqual({ availableTiyn: 0n, frozenTiyn: 0n });
    expect((await ctx.prisma.lot.findUniqueOrThrow({ where: { id: lotId } })).status).toBe('CLOSED');
    expect(await ctx.prisma.adminTask.count({ where: { dealId, status: 'OPEN' } })).toBe(0);
    await reconciled();

    // The admin card shows the whole story.
    const card = (await adm.get(`/api/v1/admin/deals/${dealId}`).expect(200)).body;
    expect(card.timeline.map((e: { action: string }) => e.action)).toEqual(['DEAL_SELLER_AGREED', 'DEAL_MEETING_SET', 'DEAL_NOTARY_SIGNED', 'DEAL_COMPLETION_CONFIRMED', 'DEAL_COMPLETION_CONFIRMED', 'DEAL_COMPLETED']);
    expect(card.buyer).toMatchObject({ phone: B3[1], pseudonymNo: 3 });
    const board = (await adm.get('/api/v1/admin/deals').expect(200)).body;
    expect(board.deals).toEqual([expect.objectContaining({ id: dealId, status: 'COMPLETED' })]);
    // The parties' API is closed to guests.
    await agentFor(ctx).get(`/api/v1/deals/${dealId}`).expect(401);
  });

  it('AT05: 24 hours of silence freeze the seller and open a task, without ban or quarantine; an answer before 72 hours is accepted and unfreezes', async () => {
    const dealId = await finishAuction();
    const d0 = await deal(dealId);
    ctx.clock.advance(d0.sellerDeadlineAt.getTime() - ctx.clock.now().getTime() - 1000);
    expect(await deals().tick()).toBe(0);
    ctx.clock.advance(1000);
    expect(await deals().tick()).toBe(1);
    expect(await deals().tick()).toBe(0);
    expect((await deal(dealId)).status).toBe('SELLER_SILENT');
    expect(await ctx.prisma.user.findUniqueOrThrow({ where: { id: ids.seller } })).toMatchObject({ status: 'FROZEN', frozenReason: `SELLER_SILENT:${dealId}` });
    expect(await ctx.prisma.adminTask.count({ where: { dealId, type: 'SELLER_SILENT', status: 'OPEN' } })).toBe(1);
    expect(await ctx.prisma.blacklistedEntity.count({ where: { reason: { in: ['SELLER_REFUSAL', 'SELLER_SILENCE'] } } })).toBe(0);
    expect(await ctx.prisma.quarantine.count({ where: { reason: { in: ['SELLER_REFUSAL', 'SELLER_SILENCE'] } } })).toBe(0);
    expect((await part('buyer3')).status).toBe('APPLIED_TO_DEAL'); // the money stays where it was

    // Frozen: nothing else works, but the deal can be answered.
    const seller = await login(SELLER);
    const view = (await seller.get(`/api/v1/deals/${dealId}`).expect(200)).body;
    expect(view).toMatchObject({ status: 'SELLER_SILENT', sellerFrozen: true });
    expect((await seller.post('/api/v1/seller/lots', {}).expect(403)).body.code).toBe('ACCOUNT_FROZEN');
    ctx.clock.advance(40 * HOUR); // 64 hours after the end
    await seller.post(`/api/v1/deals/${dealId}/agree`, {}, key()).expect(200);
    expect((await deal(dealId)).status).toBe('NOTARY_PENDING');
    expect(await ctx.prisma.user.findUniqueOrThrow({ where: { id: ids.seller } })).toMatchObject({ status: 'ACTIVE', frozenReason: null });
    expect(await ctx.prisma.adminTask.count({ where: { dealId, type: 'SELLER_SILENT', status: 'OPEN' } })).toBe(0);
    // 72 hours pass: nothing happens to an answered deal.
    ctx.clock.advance(10 * HOUR);
    expect(await deals().tick()).toBe(0);
    await reconciled();
  });

  it('exactly 72 hours of silence: automatic permanent ban, 6 months of quarantine, both deposits go back, the entry fee is kept half and half (AT32); the race «agreed vs 72 h» has one outcome', async () => {
    const dealId = await finishAuction();
    const d0 = await deal(dealId);
    const seller = await login(SELLER);
    ctx.clock.advance(d0.sellerDeadlineAt.getTime() - ctx.clock.now().getTime());
    await deals().tick();
    // One millisecond before the ban the scheduler does nothing.
    ctx.clock.advance(d0.sellerBanAt.getTime() - ctx.clock.now().getTime() - 1);
    expect(await deals().tick()).toBe(0);
    ctx.clock.advance(1);

    // At the ban moment the answer and the scheduler race: the answer is late by rule, the ban happens once.
    const [agree, ticks] = await Promise.all([
      seller.post(`/api/v1/deals/${dealId}/agree`, {}, key()),
      Promise.all([deals().tick(), deals().tick(), deals().tick()]),
    ]);
    expect([401, 409]).toContain(agree.status); // refused as late, or the session is already revoked by the ban
    expect(ticks.reduce((a, b) => a + b, 0)).toBe(1);
    const d = await deal(dealId);
    expect(d).toMatchObject({ status: 'SELLER_BANNED_SILENCE', closedReason: 'SELLER_SILENCE' });
    expect(await ctx.prisma.journalEntry.count({ where: { type: 'DEPOSIT_TO_SELLER' } })).toBe(0);

    const incidents = await ctx.prisma.incident.findMany({ where: { dealId } });
    expect(incidents).toHaveLength(1);
    expect(incidents[0]).toMatchObject({ type: 'SELLER_SILENCE', subjectType: 'IIN', actorUserId: null });
    const bans = await ctx.prisma.blacklistedEntity.findMany({ where: { incidentId: incidents[0]!.id } });
    expect(bans).toEqual([expect.objectContaining({ subjectType: 'IIN', permanent: true, status: 'ACTIVE', source: 'AUTO' })]);
    const q = await ctx.prisma.quarantine.findMany({ where: { incidentId: incidents[0]!.id } });
    expect(q).toHaveLength(1);
    const months = (q[0]!.endsAt.getTime() - q[0]!.startsAt.getTime()) / (30 * 24 * HOUR);
    expect(months).toBeGreaterThan(5.9);
    expect(months).toBeLessThan(6.2);

    // Money: the winner and the runner-up both get everything back.
    expect((await part('buyer3')).status).toBe('REFUNDED');
    expect((await part('buyer2')).status).toBe('REFUNDED');
    // AT32: the seller's entry fee is kept: 250 000 ₸ to the winner (available), 250 000 ₸ to the platform.
    expect(await balances('buyer3')).toEqual({ availableTiyn: BigInt(LFEE / 2), frozenTiyn: 0n });
    expect(await balances('seller')).toEqual({ availableTiyn: 0n, frozenTiyn: MOD });
    expect((await platform()).platformRevenueTiyn).toBe(BigInt(LFEE / 2));
    expect(await ctx.prisma.listingFee.findFirstOrThrow({ where: { lotId } })).toMatchObject({
      status: 'FORFEITED',
      settleReason: 'SELLER_SILENCE',
      dealId,
      compensationTiyn: BigInt(LFEE / 2),
      compensationUserId: ids.buyer3,
    });
    expect(await ctx.prisma.notification.count({ where: { type: 'SELLER_REFUSAL_COMPENSATION', userId: ids.buyer3, dealId } })).toBe(1);
    expect(await ctx.prisma.notification.count({ where: { type: 'LISTING_FEE_FORFEITED', userId: ids.seller } })).toBe(1);
    expect((await ctx.prisma.lot.findUniqueOrThrow({ where: { id: lotId } })).status).toBe('CLOSED');
    await reconciled();

    // Access is gone at once and cannot be regained by signing in again.
    await seller.get(`/api/v1/deals/${dealId}`).expect(401);
    ctx.clock.advance(61_000);
    expect((await agentFor(ctx).post('/api/v1/auth/code', { identifier: SELLER[0] }).expect(403)).body.code).toBe('ACCOUNT_BANNED');
    // The scheduler has nothing more to do.
    expect(await deals().tick()).toBe(0);
  });

  it('the race the other way: many «agree» clicks just before 72 hours → one agreement, one money movement, no ban', async () => {
    const dealId = await finishAuction();
    const d0 = await deal(dealId);
    const seller = await login(SELLER);
    // Two seconds before the deadline, not fifty milliseconds: the test clock runs on real time, and on a busy
    // machine the deadline used to pass before the clicks were served (then the ban is the right answer).
    ctx.clock.advance(d0.sellerBanAt.getTime() - ctx.clock.now().getTime() - 2_000);
    const results = await Promise.all([
      ...Array.from({ length: 8 }, () => seller.post(`/api/v1/deals/${dealId}/agree`, {}, key())),
      deals().tick(),
    ]);
    expect(results.slice(0, 8).every((r) => (r as { status: number }).status === 200)).toBe(true);
    expect((await deal(dealId)).status).toBe('NOTARY_PENDING');
    expect(await ctx.prisma.journalEntry.count({ where: { type: 'DEPOSIT_TO_SELLER', refId: dealId } })).toBe(1);
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'DEAL_SELLER_AGREED', targetId: dealId } })).toBe(1);
    ctx.clock.advance(HOUR);
    expect(await deals().tick()).toBe(0);
    expect(await ctx.prisma.incident.count()).toBe(0);
    expect(await ctx.prisma.user.findUniqueOrThrow({ where: { id: ids.seller } })).toMatchObject({ status: 'ACTIVE' });
    await reconciled();
  });

  it('AT06 + AT21: a company seller refuses with an SMS code → the БИН is banned, the journal keeps the representative; a repeat makes no second incident, ban or quarantine', async () => {
    // The flat is sold by the demo company; its director presses the buttons.
    const org = await ctx.prisma.organization.findFirstOrThrow();
    await ctx.prisma.lot.update({ where: { id: lotId }, data: { sellerUserId: ids.sellerOrg!, sellerOrgId: org.id } });
    const dealId = await finishAuction();
    expect(await deal(dealId)).toMatchObject({ sellerUserId: ids.sellerOrg, sellerOrgId: org.id });
    const director = await login(DIRECTOR);
    const buyer = await login(B3);

    // Without a code, with a wrong code, with a code for another action: nothing happens.
    await director.post(`/api/v1/deals/${dealId}/refuse`, {}, key()).expect(400);
    expect((await buyer.post(`/api/v1/deals/${dealId}/refuse/code`, { role: 'SELLER' }).expect(403)).body.code).toBe('ACCESS_DENIED');
    await director.post(`/api/v1/deals/${dealId}/refuse/code`, { role: 'SELLER' }).expect(200);
    const code = await lastCode(ctx, DIRECTOR[1]);
    const wrong = code === '111111' ? '222222' : '111111';
    expect((await director.post(`/api/v1/deals/${dealId}/refuse`, { code: wrong }, key()).expect(400)).body.code).toBe('OTP_INVALID');
    expect((await buyer.post(`/api/v1/deals/${dealId}/refuse`, { code }, key()).expect(403)).body.code).toBe('ACCESS_DENIED');
    expect((await deal(dealId)).status).toBe('AWAITING_SELLER');
    expect(await ctx.prisma.incident.count()).toBe(0);

    const k = key();
    const r = await director.post(`/api/v1/deals/${dealId}/refuse`, { code }, k).expect(200);
    expect(r.body.status).toBe('SELLER_REFUSED');
    // The ban of the company ends the sessions of its people at once.
    await director.post(`/api/v1/deals/${dealId}/refuse`, { code }, k).expect(401);
    // A repeat from the (not personally banned) representative after a new sign-in changes nothing.
    const again = await login(DIRECTOR);
    expect((await again.post(`/api/v1/deals/${dealId}/refuse`, { code: '123456' }, key()).expect(200)).body.status).toBe('SELLER_REFUSED');
    expect((await again.post(`/api/v1/deals/${dealId}/agree`, {}, key()).expect(409)).body.code).toBe('DEAL_WRONG_STATE');

    const incidents = await ctx.prisma.incident.findMany();
    expect(incidents).toEqual([expect.objectContaining({ type: 'SELLER_REFUSAL', dealId, subjectType: 'BIN', subjectHash: org.binHash, actorUserId: ids.sellerOrg })]);
    expect(await ctx.prisma.blacklistedEntity.findMany({ where: { incidentId: incidents[0]!.id } })).toEqual([expect.objectContaining({ subjectType: 'BIN', subjectHash: org.binHash, permanent: true })]);
    expect(await ctx.prisma.quarantine.count({ where: { incidentId: incidents[0]!.id } })).toBe(1);
    const audit = await ctx.prisma.auditEvent.findMany({ where: { action: 'DEAL_SELLER_REFUSED' } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actorUserId: ids.sellerOrg, targetId: dealId });
    expect(audit[0]!.dataJson).toMatchObject({ bannedSubjectType: 'BIN', sellerOrgId: org.id });
    // The person is not banned, the company is: acting for it is refused.
    expect((await again.post('/api/v1/me/acting-subject', { subject: org.id }).expect(403)).body.code).toBe('ACCOUNT_BANNED');

    expect((await part('buyer3')).status).toBe('REFUNDED');
    expect((await part('buyer2')).status).toBe('REFUNDED');
    expect((await ctx.prisma.lot.findUniqueOrThrow({ where: { id: lotId } })).status).toBe('CLOSED');
    // AT32: «Вам начислена компенсация 250 000 ₸»; the entry fee is kept even though the company refused.
    expect((await buyer.get(`/api/v1/deals/${dealId}`).expect(200)).body).toMatchObject({ status: 'SELLER_REFUSED', counterparty: null, money: { compensationTiyn: LFEE / 2 } });
    await reconciled();
    expect(await balances('buyer3')).toEqual({ availableTiyn: BigInt(LFEE / 2), frozenTiyn: 0n });
    expect((await platform()).platformRevenueTiyn).toBe(BigInt(LFEE / 2));
    expect(audit[0]!.dataJson).toMatchObject({ listingFeeKeptTiyn: String(LFEE), compensationTiyn: String(LFEE / 2) });
  });

  it('AT32: a person refuses — the ИИН is banned for good, the session dies, the flat is quarantined; the entry fee is kept: half to the winner, half to the platform, the ledger reconciles', async () => {
    const dealId = await finishAuction();
    const seller = await login(SELLER);
    await seller.post(`/api/v1/deals/${dealId}/refuse/code`, { role: 'SELLER' }).expect(200);
    await seller.post(`/api/v1/deals/${dealId}/refuse`, { code: await lastCode(ctx, SELLER[1]) }, key()).expect(200);
    expect(await ctx.prisma.blacklistedEntity.count({ where: { reason: 'SELLER_REFUSAL', subjectType: 'IIN', permanent: true } })).toBe(1);
    await seller.get('/api/v1/me').expect(401);
    ctx.clock.advance(61_000);
    expect((await agentFor(ctx).post('/api/v1/auth/code', { identifier: SELLER[0] }).expect(403)).body.code).toBe('ACCOUNT_BANNED');
    const asset = await ctx.prisma.asset.findFirstOrThrow({ where: { registryKey: DEMO_CADASTRAL.published } });
    const q = await ctx.prisma.quarantine.findFirstOrThrow({ where: { assetId: asset.id, reason: 'SELLER_REFUSAL' } });
    expect(q.status).toBe('ACTIVE');
    expect(await ctx.prisma.notification.count({ where: { type: 'DEAL_SELLER_REFUSED', userId: ids.buyer3 } })).toBe(1);
    // AT32: the refusal keeps the entry fee: half to the winner, half to the platform.
    expect(await ctx.prisma.listingFee.findFirstOrThrow({ where: { lotId } })).toMatchObject({ status: 'FORFEITED', settleReason: 'SELLER_REFUSAL', compensationTiyn: BigInt(LFEE / 2) });
    expect(await balances('buyer3')).toEqual({ availableTiyn: BigInt(LFEE / 2), frozenTiyn: 0n });
    expect(await balances('seller')).toEqual({ availableTiyn: 0n, frozenTiyn: MOD });
    const kept = await ctx.prisma.journalEntry.findFirstOrThrow({ where: { type: 'LISTING_FEE_FORFEIT' }, include: { postings: true } });
    expect(kept.postings.map((p) => p.amountTiyn).sort((a, b) => Number(a - b))).toEqual([BigInt(-LFEE), BigInt(LFEE / 2), BigInt(LFEE / 2)]);
    await reconciled();
  });

  it('AT07 + AT08: the winner refuses → review → two admins → 100% penalty split 50/50 and a ban; the runner-up is offered 16 377 000 ₸ for 24 hours, accepts, and the new deal completes the same way', async () => {
    const dealId = await finishAuction();
    const seller = await login(SELLER);
    await seller.post(`/api/v1/deals/${dealId}/agree`, {}, key()).expect(200);
    const buyer = await login(B3);

    // The buyer refuses with an SMS code: nothing is automatic.
    expect((await seller.post(`/api/v1/deals/${dealId}/refuse/code`, { role: 'BUYER' }).expect(403)).body.code).toBe('ACCESS_DENIED');
    await buyer.post(`/api/v1/deals/${dealId}/refuse/code`, { role: 'BUYER' }).expect(200);
    await buyer.post(`/api/v1/deals/${dealId}/buyer-refuse`, { code: await lastCode(ctx, B3[1]) }, key()).expect(200);
    expect(await deal(dealId)).toMatchObject({ status: 'BUYER_DEFAULT_REVIEW', reviewReason: 'BUYER_REFUSED' });
    expect(await balances('seller')).toEqual({ availableTiyn: 0n, frozenTiyn: BigInt(DEPOSIT + LFEE) + MOD });
    expect(await ctx.prisma.adminTask.count({ where: { dealId, type: 'BUYER_DEFAULT_REVIEW', status: 'OPEN' } })).toBe(1);
    expect(await ctx.prisma.blacklistedEntity.count({ where: { reason: 'BUYER_DEFAULT' } })).toBe(0);

    // Four eyes: the admin who asks cannot approve; a second request is not possible while one is pending.
    const a1 = await admin1();
    const a2 = await admin2();
    await a1.post(`/api/v1/admin/deals/${dealId}/default`, { percent: 100 }, key()).expect(400); // a reason is required
    const req = await a1.post(`/api/v1/admin/deals/${dealId}/default`, { percent: 100, reason: 'Покупатель отказался от покупки' }, key()).expect(200);
    expect((await a2.post(`/api/v1/admin/deals/${dealId}/default`, { percent: 50, reason: 'Другое мнение' }, key()).expect(409)).body.code).toBe('APPROVAL_ALREADY_REQUESTED');
    expect((await a1.post(`/api/v1/admin/approvals/${req.body.approvalId}/decide`, { approve: true }, key()).expect(403)).body.code).toBe('APPROVAL_SAME_ADMIN');
    // While the request is pending the deal cannot be quietly confirmed or extended.
    expect((await a1.post(`/api/v1/admin/deals/${dealId}/signed`, {}, key()).expect(409)).body.code).toBe('APPROVAL_ALREADY_REQUESTED');
    expect(await deal(dealId)).toMatchObject({ status: 'BUYER_DEFAULT_REVIEW' });
    expect(await balances('seller')).toEqual({ availableTiyn: 0n, frozenTiyn: BigInt(DEPOSIT + LFEE) + MOD });

    const dk = key();
    const dec = await a2.post(`/api/v1/admin/approvals/${req.body.approvalId}/decide`, { approve: true, note: 'Согласен' }, dk).expect(200);
    expect(dec.body).toMatchObject({ status: 'APPROVED', dealStatus: 'BUYER_DEFAULTED' });
    await a2.post(`/api/v1/admin/approvals/${req.body.approvalId}/decide`, { approve: true, note: 'Согласен' }, dk).expect(200);
    expect((await a2.post(`/api/v1/admin/approvals/${req.body.approvalId}/decide`, { approve: true }, key()).expect(409)).body.code).toBe('APPROVAL_NOT_PENDING');

    // Penalty 1 590 000 ₸: 795 000 to the seller (available), 795 000 to the platform, nothing back.
    const HALF = BigInt(DEPOSIT / 2);
    expect(await ctx.prisma.penalty.findUniqueOrThrow({ where: { dealId } })).toMatchObject({ percent: 100, amountTiyn: BigInt(DEPOSIT), toSellerTiyn: HALF, toPlatformTiyn: HALF, refundTiyn: 0n });
    // The deal goes to the runner-up: nothing happens to the seller's entry fee.
    expect(await balances('seller')).toEqual({ availableTiyn: HALF, frozenTiyn: BigInt(LFEE) + MOD });
    expect((await ctx.prisma.listingFee.findFirstOrThrow({ where: { lotId } })).status).toBe('PAID');
    expect((await platform()).platformRevenueTiyn).toBe(HALF);
    expect((await part('buyer3')).status).toBe('FORFEITED');
    expect(await ctx.prisma.refund.count({ where: { participationId: (await part('buyer3')).id } })).toBe(0);
    const entry = await ctx.prisma.journalEntry.findFirstOrThrow({ where: { type: 'PENALTY_SPLIT', refId: dealId } });
    expect(entry).toMatchObject({ createdBy: ids.admin1, approvedBy: ids.admin2 });
    // The buyer is banned and thrown out.
    expect(await ctx.prisma.blacklistedEntity.count({ where: { reason: 'BUYER_DEFAULT', subjectType: 'IIN', permanent: true, source: 'ADMIN' } })).toBe(1);
    await buyer.get('/api/v1/me').expect(401);
    // The seller is not punished and the lot is still alive.
    expect(await ctx.prisma.user.findUniqueOrThrow({ where: { id: ids.seller } })).toMatchObject({ status: 'ACTIVE' });
    expect((await ctx.prisma.lot.findUniqueOrThrow({ where: { id: lotId } })).status).toBe('PUBLISHED');

    // AT07: the runner-up gets 16 377 000 ₸ for 24 hours.
    const offer = await ctx.prisma.backupOffer.findUniqueOrThrow({ where: { dealIdPrev: dealId } });
    expect(offer).toMatchObject({ userId: ids.buyer2, priceTenge: BigInt(SECOND), status: 'SENT' });
    expect(offer.expiresAt.getTime() - ctx.clock.now().getTime()).toBeGreaterThan(24 * HOUR - 60_000);
    expect(offer.expiresAt.getTime() - ctx.clock.now().getTime()).toBeLessThanOrEqual(24 * HOUR);
    const b2 = await login(B2);
    const b1 = await login(B1);
    expect((await b2.get('/api/v1/me/deals').expect(200)).body.offers).toEqual([expect.objectContaining({ id: offer.id, priceTenge: SECOND, status: 'SENT' })]);
    await b1.post(`/api/v1/backup-offers/${offer.id}/accept`, {}, key()).expect(404); // not theirs

    // AT08: accepted → a new deal at their price, the same order of steps.
    const acc = await b2.post(`/api/v1/backup-offers/${offer.id}/accept`, {}, key()).expect(200);
    await b2.post(`/api/v1/backup-offers/${offer.id}/accept`, {}, key()).expect(200);
    expect((await b2.post(`/api/v1/backup-offers/${offer.id}/decline`, {}, key()).expect(409)).body.code).toBe('BACKUP_OFFER_CLOSED');
    const deal2 = await deal(acc.body.dealId);
    expect(deal2).toMatchObject({ attemptNo: 2, priceTenge: BigInt(SECOND), status: 'AWAITING_SELLER', buyerUserId: ids.buyer2, sellerUserId: ids.seller });
    expect(await ctx.prisma.deal.count({ where: { auctionId } })).toBe(2);
    expect((await part('buyer2')).status).toBe('APPLIED_TO_DEAL');
    expect(deal2.sellerBanAt.getTime() - ctx.clock.now().getTime()).toBeGreaterThan(71 * HOUR);

    const s2 = await login(SELLER);
    await s2.post(`/api/v1/deals/${deal2.id}/agree`, {}, key()).expect(200);
    await a1.post(`/api/v1/admin/deals/${deal2.id}/signed`, {}, key()).expect(200);
    await s2.post(`/api/v1/deals/${deal2.id}/confirm`, {}, key()).expect(200);
    await b2.post(`/api/v1/deals/${deal2.id}/confirm`, {}, key()).expect(200);
    await a1.post(`/api/v1/admin/deals/${deal2.id}/complete`, { paymentChecked: true, documentsChecked: true }, key()).expect(200);
    const fee2 = 81_885_000n; // 5% of 16 377 000 ₸: 500 000 ₸ from the entry fee, 318 850 ₸ from the deposit
    expect(await deal(deal2.id)).toMatchObject({ status: 'COMPLETED', feeTiyn: fee2, listingFeeAppliedTiyn: BigInt(LFEE), listingFeeReturnedTiyn: 0n });
    expect(await balances('seller')).toEqual({ availableTiyn: HALF + BigInt(DEPOSIT) - (fee2 - BigInt(LFEE)), frozenTiyn: MOD });
    expect(await ctx.prisma.listingFee.findFirstOrThrow({ where: { lotId } })).toMatchObject({ status: 'APPLIED', dealId: deal2.id });
    expect((await platform()).platformRevenueTiyn).toBe(HALF + fee2);
    expect((await ctx.prisma.lot.findUniqueOrThrow({ where: { id: lotId } })).status).toBe('CLOSED');
    await reconciled();
  });

  it('penalty reduced to 50% by two admins: half of the deposit returns to the card; the runner-up declines without any penalty and the flat goes back to moderation (AT09)', async () => {
    const dealId = await finishAuction();
    const seller = await login(SELLER);
    await seller.post(`/api/v1/deals/${dealId}/agree`, {}, key()).expect(200);
    const d0 = await deal(dealId);
    // AT11: the term passes → review, nothing automatic.
    ctx.clock.advance(d0.notaryDeadlineAt!.getTime() - ctx.clock.now().getTime());
    expect(await deals().tick()).toBe(1);
    expect(await deal(dealId)).toMatchObject({ status: 'BUYER_DEFAULT_REVIEW', reviewReason: 'NOTARY_OVERDUE' });
    expect(await ctx.prisma.penalty.count()).toBe(0);

    const a1 = await admin1();
    const a2 = await admin2();
    const banUntil = new Date(ctx.clock.now().getTime() + 90 * 24 * HOUR).toISOString();
    // First request is rejected by the second admin: the deal stays under review and a new request is possible.
    const r1 = await a1.post(`/api/v1/admin/deals/${dealId}/default`, { percent: 100, reason: 'Не пришёл к нотариусу' }, key()).expect(200);
    expect((await a2.post(`/api/v1/admin/approvals/${r1.body.approvalId}/decide`, { approve: false, note: 'Покупатель был в больнице, нужно снизить' }, key()).expect(200)).body).toMatchObject({ status: 'REJECTED', dealStatus: 'BUYER_DEFAULT_REVIEW' });
    expect(await ctx.prisma.penalty.count()).toBe(0);
    const r2 = await a2.post(`/api/v1/admin/deals/${dealId}/default`, { percent: 50, reason: 'Кнопку нажал ребёнок, покупатель в больнице', banUntil }, key()).expect(200);
    await a1.post(`/api/v1/admin/approvals/${r2.body.approvalId}/decide`, { approve: true }, key()).expect(200);

    const HALF = BigInt(DEPOSIT / 2); // 795 000 ₸ penalty
    const QUARTER = HALF / 2n; // 397 500 ₸ each
    expect(await ctx.prisma.penalty.findUniqueOrThrow({ where: { dealId } })).toMatchObject({ percent: 50, amountTiyn: HALF, toSellerTiyn: QUARTER, toPlatformTiyn: QUARTER, refundTiyn: HALF });
    expect(await balances('seller')).toEqual({ availableTiyn: QUARTER, frozenTiyn: BigInt(LFEE) + MOD });
    expect((await platform()).platformRevenueTiyn).toBe(QUARTER);
    const p3 = await part('buyer3');
    expect(p3.status).toBe('FORFEITED');
    const refunds = await ctx.prisma.refund.findMany({ where: { participationId: p3.id } });
    expect(refunds).toEqual([expect.objectContaining({ amountTiyn: HALF, reason: 'PENALTY_REDUCED' })]);
    await drain(ctx);
    expect((await ctx.prisma.refund.findUniqueOrThrow({ where: { id: refunds[0]!.id } })).status).toBe('SUCCEEDED');
    expect(await balances('buyer3')).toEqual({ availableTiyn: 0n, frozenTiyn: 0n });
    const ban = await ctx.prisma.blacklistedEntity.findFirstOrThrow({ where: { reason: 'BUYER_DEFAULT' } });
    expect(ban).toMatchObject({ permanent: false });
    expect(ban.endsAt!.toISOString()).toBe(banUntil);

    // AT09: the runner-up declines: no penalty, no ban, the deposit goes back, the flat returns to moderation.
    const offer = await ctx.prisma.backupOffer.findUniqueOrThrow({ where: { dealIdPrev: dealId } });
    const b2 = await login(B2);
    await b2.post(`/api/v1/backup-offers/${offer.id}/decline`, {}, key()).expect(200);
    await b2.post(`/api/v1/backup-offers/${offer.id}/decline`, {}, key()).expect(200);
    expect((await b2.post(`/api/v1/backup-offers/${offer.id}/accept`, {}, key()).expect(409)).body.code).toBe('BACKUP_OFFER_CLOSED');
    expect((await part('buyer2')).status).toBe('REFUNDED');
    expect(await ctx.prisma.blacklistedEntity.count({ where: { reason: 'BUYER_DEFAULT' } })).toBe(1); // only the winner
    await b2.get('/api/v1/me').expect(200); // keeps access to other auctions (AT07)
    expect(await ctx.prisma.deal.count({ where: { auctionId } })).toBe(1);
    const old = await ctx.prisma.lot.findUniqueOrThrow({ where: { id: lotId } });
    expect(old.status).toBe('CLOSED');
    const relisted = await ctx.prisma.lot.findMany({ where: { previousLotId: lotId }, include: { translations: true } });
    expect(relisted).toHaveLength(1);
    expect(relisted[0]).toMatchObject({ status: 'SUBMITTED', assetId: old.assetId, sellerUserId: ids.seller, proposedBaseTenge: old.approvedBaseTenge });
    expect(relisted[0]!.translations.length).toBeGreaterThan(0);
    // The new sale cycle starts with a copy of the card (S101).
    expect(relisted[0]).toMatchObject({ category: old.category, city: old.city, addressFull: old.addressFull, addressPublic: old.addressPublic, attrs: old.attrs });
    // It is in the moderation queue again.
    const queue = (await a1.get('/api/v1/admin/moderation').expect(200)).body as Array<{ id: string }>;
    expect(queue.map((l) => l.id)).toContain(relisted[0]!.id);
    // The buyer's default is not the seller's fault: the paid entry fee moves to the new lot (one transfer entry).
    const oldFee = await ctx.prisma.listingFee.findFirstOrThrow({ where: { lotId } });
    const newFee = await ctx.prisma.listingFee.findFirstOrThrow({ where: { lotId: relisted[0]!.id } });
    expect(oldFee).toMatchObject({ status: 'TRANSFERRED', settleReason: 'BACKUP_DECLINED' });
    expect(newFee).toMatchObject({ status: 'PAID', amountTiyn: BigInt(LFEE), carriedFromId: oldFee.id, userId: ids.seller });
    expect(await ledger().holdBalance(ctx.prisma, ids.seller!, oldFee.id)).toBe(0n);
    expect(await ledger().holdBalance(ctx.prisma, ids.seller!, newFee.id)).toBe(BigInt(LFEE));
    expect(await balances('seller')).toEqual({ availableTiyn: QUARTER, frozenTiyn: BigInt(LFEE) + MOD });
    expect(await ctx.prisma.journalEntry.count({ where: { type: 'LISTING_FEE_TRANSFER' } })).toBe(1);
    // The admin publishes the new cycle without asking the seller to pay again.
    const card = (await a1.get(`/api/v1/admin/lots/${relisted[0]!.id}`).expect(200)).body;
    expect(card.listingFee).toMatchObject({ status: 'PAID', amountTiyn: LFEE, carriedFromLotId: lotId, required: true });
    await reconciled();
  });

  it('AT09: the runner-up stays silent for 24 hours → the offer expires, the deposit returns, the flat goes to moderation; with no runner-up it goes there at once', async () => {
    const dealId = await finishAuction();
    const seller = await login(SELLER);
    await seller.post(`/api/v1/deals/${dealId}/agree`, {}, key()).expect(200);
    const buyer = await login(B3);
    await buyer.post(`/api/v1/deals/${dealId}/refuse/code`, { role: 'BUYER' }).expect(200);
    await buyer.post(`/api/v1/deals/${dealId}/buyer-refuse`, { code: await lastCode(ctx, B3[1]) }, key()).expect(200);
    const a1 = await admin1();
    const a2 = await admin2();
    const r = await a1.post(`/api/v1/admin/deals/${dealId}/default`, { percent: 100, reason: 'Отказ покупателя' }, key()).expect(200);
    await a2.post(`/api/v1/admin/approvals/${r.body.approvalId}/decide`, { approve: true }, key()).expect(200);
    const offer = await ctx.prisma.backupOffer.findUniqueOrThrow({ where: { dealIdPrev: dealId } });
    ctx.clock.advance(24 * HOUR - 1000);
    expect(await deals().tick()).toBe(0);
    ctx.clock.advance(1000);
    expect(await deals().tick()).toBe(1);
    expect(await deals().tick()).toBe(0);
    expect((await ctx.prisma.backupOffer.findUniqueOrThrow({ where: { id: offer.id } })).status).toBe('EXPIRED');
    expect((await part('buyer2')).status).toBe('REFUNDED');
    expect(await ctx.prisma.lot.count({ where: { previousLotId: lotId, status: 'SUBMITTED' } })).toBe(1);
    const relisted = await ctx.prisma.lot.findFirstOrThrow({ where: { previousLotId: lotId } });
    expect(await ctx.prisma.listingFee.findFirstOrThrow({ where: { lotId: relisted.id } })).toMatchObject({ status: 'PAID', amountTiyn: BigInt(LFEE) });
    expect((await ctx.prisma.listingFee.findFirstOrThrow({ where: { lotId } })).status).toBe('TRANSFERRED');
    const b2 = await login(B2);
    expect((await b2.post(`/api/v1/backup-offers/${offer.id}/accept`, {}, key()).expect(409)).body.code).toBe('BACKUP_OFFER_CLOSED');
    await reconciled();
  });

  it('a single bidder defaults: there is nobody to offer the flat to, so it returns to moderation right away', async () => {
    const dealId = await finishAuction(1);
    expect(await deal(dealId)).toMatchObject({ buyerUserId: ids.buyer1, priceTenge: BigInt(START) });
    const seller = await login(SELLER);
    await seller.post(`/api/v1/deals/${dealId}/agree`, {}, key()).expect(200);
    const d0 = await deal(dealId);
    ctx.clock.advance(d0.notaryDeadlineAt!.getTime() - ctx.clock.now().getTime());
    await deals().tick();
    const a1 = await admin1();
    const a2 = await admin2();
    const r = await a1.post(`/api/v1/admin/deals/${dealId}/default`, { percent: 100, reason: 'Не явился' }, key()).expect(200);
    await a2.post(`/api/v1/admin/approvals/${r.body.approvalId}/decide`, { approve: true }, key()).expect(200);
    expect(await ctx.prisma.backupOffer.count()).toBe(0);
    expect((await ctx.prisma.lot.findUniqueOrThrow({ where: { id: lotId } })).status).toBe('CLOSED');
    expect(await ctx.prisma.lot.count({ where: { previousLotId: lotId, status: 'SUBMITTED' } })).toBe(1);
    const next = await ctx.prisma.lot.findFirstOrThrow({ where: { previousLotId: lotId } });
    expect(await ctx.prisma.listingFee.findFirstOrThrow({ where: { lotId: next.id } })).toMatchObject({ status: 'PAID', settleReason: null });
    expect(await ctx.prisma.listingFee.findFirstOrThrow({ where: { lotId } })).toMatchObject({ status: 'TRANSFERRED', settleReason: 'NO_RUNNER_UP' });
    // Buyers 2 and 3 never bid: their deposits were returned at the end of the auction.
    expect((await part('buyer2')).status).toBe('REFUNDED');
    await reconciled();
  });

  it('review outcomes without a default: «продлить срок» returns the deal to the notary step; «сделка состоялась» moves it to confirmation', async () => {
    const dealId = await finishAuction();
    const seller = await login(SELLER);
    await seller.post(`/api/v1/deals/${dealId}/agree`, {}, key()).expect(200);
    const a1 = await admin1();
    // Extension is only an outcome of a review.
    const until = new Date(ctx.clock.now().getTime() + 9 * 24 * HOUR).toISOString();
    expect((await a1.post(`/api/v1/admin/deals/${dealId}/extend`, { until, reason: 'Просьба сторон' }, key()).expect(409)).body.code).toBe('DEAL_WRONG_STATE');
    ctx.clock.advance((await deal(dealId)).notaryDeadlineAt!.getTime() - ctx.clock.now().getTime());
    await deals().tick();
    expect((await deal(dealId)).status).toBe('BUYER_DEFAULT_REVIEW');
    const a3 = await admin1(); // the admin session is short; sign in again after five days
    await a3.post(`/api/v1/admin/deals/${dealId}/extend`, { until: new Date(ctx.clock.now().getTime() - 1000).toISOString(), reason: 'В прошлое нельзя' }, key()).expect(400);
    await a3.post(`/api/v1/admin/deals/${dealId}/extend`, { until, reason: 'Банк задержал перевод покупателя' }, key()).expect(200);
    expect(await deal(dealId)).toMatchObject({ status: 'NOTARY_PENDING', reviewReason: null });
    expect((await deal(dealId)).notaryDeadlineAt!.toISOString()).toBe(until);
    expect(await deals().tick()).toBe(0);
    expect(await ctx.prisma.adminTask.count({ where: { dealId, status: 'OPEN' } })).toBe(0);

    // The new term passes too; this time the admins find that the deal did take place.
    ctx.clock.advance(new Date(until).getTime() - ctx.clock.now().getTime());
    expect(await deals().tick()).toBe(1);
    expect(await ctx.prisma.adminTask.count({ where: { dealId, type: 'BUYER_DEFAULT_REVIEW', status: 'OPEN' } })).toBe(1);
    const a2 = await admin2();
    await a2.post(`/api/v1/admin/deals/${dealId}/signed`, { reason: 'Стороны подписали договор на день позже' }, key()).expect(200);
    expect(await deal(dealId)).toMatchObject({ status: 'COMPLETION_PENDING', notarySignedBy: ids.admin2 });
    expect(await ctx.prisma.penalty.count()).toBe(0);
    expect(await ctx.prisma.blacklistedEntity.count({ where: { reason: 'BUYER_DEFAULT' } })).toBe(0);
    await reconciled();
  });

  it('fee rates: a lot listed with the 2% rate keeps it, and an entry fee larger than the fee comes back in part; AT31: a fee above the deposit and the entry fee takes both and leaves a debt the admin closes', async () => {
    // 2% (a lot listed while the 2% choice was on keeps its rate).
    await ctx.prisma.lot.update({ where: { id: lotId }, data: { selfAdvertising: true, feePercentBp: 200 } });
    const dealId = await finishAuction();
    const { seller, buyer, adm } = await toCompletionPending(dealId);
    // 337 367 ₸ is covered by the 500 000 ₸ entry fee: 162 633 ₸ of it and the whole deposit go to the seller.
    expect((await seller.get(`/api/v1/deals/${dealId}`).expect(200)).body.money).toMatchObject({
      feeBp: 200,
      feeTiyn: 33_736_700,
      feeFromListingTiyn: 33_736_700,
      feeFromDepositTiyn: 0,
      listingReturnedTiyn: LFEE - 33_736_700,
      sellerNetTiyn: DEPOSIT + LFEE - 33_736_700,
    });
    await seller.post(`/api/v1/deals/${dealId}/confirm`, {}, key()).expect(200);
    await buyer.post(`/api/v1/deals/${dealId}/confirm`, {}, key()).expect(200);
    // The rate is fixed by the lot at the moment of completion; here the fee is made larger than the deposit + entry fee.
    await ctx.prisma.lot.update({ where: { id: lotId }, data: { feePercentBp: 1500 } });
    const fee = dealFee(BigInt(THIRD), 1500); // 15% of 16 868 310 ₸ = 2 530 247 ₸
    const debt = fee - BigInt(DEPOSIT + LFEE); // 440 247 ₸
    expect(fee).toBe(253_024_700n);
    expect((await seller.get(`/api/v1/deals/${dealId}`).expect(200)).body.money).toMatchObject({
      feeTiyn: Number(fee),
      feeFromListingTiyn: LFEE,
      feeFromDepositTiyn: DEPOSIT,
      sellerNetTiyn: 0,
      feeDebtTiyn: Number(debt),
    });
    expect((await adm.post(`/api/v1/admin/deals/${dealId}/fee-debt-paid`, { reason: 'Рано' }, key()).expect(409)).body.code).toBe('FEE_DEBT_NOT_FOUND');
    await adm.post(`/api/v1/admin/deals/${dealId}/complete`, { paymentChecked: true, documentsChecked: true }, key()).expect(200);
    expect(await deal(dealId)).toMatchObject({ status: 'COMPLETED', feeBp: 1500, feeTiyn: fee, feeDebtTiyn: debt, feeDebtPaidAt: null, listingFeeAppliedTiyn: BigInt(LFEE) });
    expect(await balances('seller')).toEqual({ availableTiyn: 0n, frozenTiyn: MOD });
    let p = await platform();
    expect(p).toMatchObject({ platformRevenueTiyn: fee, sellerFeeDebtTiyn: -debt });
    expect(await ctx.prisma.adminTask.count({ where: { dealId, type: 'FEE_DEBT', status: 'OPEN' } })).toBe(1);
    expect(await ctx.prisma.notification.count({ where: { type: 'DEAL_COMPLETED_FEE_DEBT', userId: ids.seller } })).toBe(1);
    await reconciled();

    await adm.post(`/api/v1/admin/deals/${dealId}/fee-debt-paid`, {}, key()).expect(400);
    await adm.post(`/api/v1/admin/deals/${dealId}/fee-debt-paid`, { reason: 'Оплачено у нотариуса, квитанция № 15' }, key()).expect(200);
    await adm.post(`/api/v1/admin/deals/${dealId}/fee-debt-paid`, { reason: 'Повтор' }, key()).expect(200);
    p = await platform();
    expect(p).toMatchObject({ platformRevenueTiyn: fee, sellerFeeDebtTiyn: 0n });
    expect(await ctx.prisma.journalEntry.count({ where: { refId: dealId, idempotencyKey: `deal-fee-debt-paid:${dealId}` } })).toBe(1);
    expect((await deal(dealId)).feeDebtPaidAt).not.toBeNull();
    expect(await ctx.prisma.adminTask.count({ where: { dealId, status: 'OPEN' } })).toBe(0);
    await reconciled();
  });

  it('rights: admin actions need an admin; the demo «skip the term» walks 24 h → 72 h', async () => {
    const dealId = await finishAuction();
    const seller = await login(SELLER);
    await seller.post(`/api/v1/admin/deals/${dealId}/signed`, {}, key()).expect(401);
    await seller.get('/api/v1/admin/deals').expect(401);
    const adm = await admin1();
    expect((await adm.post(`/api/v1/admin/demo/deals/${dealId}/skip`, {}).expect(200)).body).toEqual({ status: 'SELLER_SILENT', skipped: 'SELLER_DEADLINE' });
    expect((await adm.get('/api/v1/admin/deals').expect(200)).body.tasks).toEqual([expect.objectContaining({ type: 'SELLER_SILENT', dealId })]);
    expect((await adm.post(`/api/v1/admin/demo/deals/${dealId}/skip`, {}).expect(200)).body).toEqual({ status: 'SELLER_BANNED_SILENCE', skipped: 'SELLER_BAN' });
    expect((await adm.post(`/api/v1/admin/demo/deals/${dealId}/skip`, {}).expect(200)).body).toEqual({ status: 'SELLER_BANNED_SILENCE', skipped: null });
    expect(await ctx.prisma.incident.count()).toBe(1);
    await reconciled();
  });
});
