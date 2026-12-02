import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { adminLogin, agentFor, drain, flushRedis, loginAs, resetDb, seedDemo, createTestApp, type Agent, type TestCtx } from './helpers';
import { DEMO_CADASTRAL } from '../src/seed/demo-lots';
import { AuctionEngine } from '../src/modules/auctions/auction.engine';
import { LedgerService } from '../src/modules/ledger/ledger.service';
import { RoomAuthorizer } from '../src/common/realtime/room-authorizer';

const START = 15_900_000;
const SECOND = 16_377_000;
const THIRD = 16_868_310;
const DEPOSIT = 159_000_000n;

describe('stage 5: auction', () => {
  let ctx: TestCtx;
  let ids: Record<string, string>;
  let auctionId: string;
  let lotId: string;
  let b1: Agent;
  let b2: Agent;
  let b3: Agent;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => ctx.close());
  beforeEach(async () => {
    ctx.clock.reset();
    await resetDb(ctx);
    await flushRedis(ctx);
    ids = await seedDemo(ctx);
    const a = await ctx.prisma.auction.findFirstOrThrow({ where: { lot: { asset: { cadastralNumber: DEMO_CADASTRAL.published } } } });
    auctionId = a.id;
    lotId = a.lotId;
    // The seeded auction starts in 24 hours; for the tests it starts in one second with a 30-minute first-bid window.
    const startsAt = new Date(ctx.clock.now().getTime() + 1000);
    await ctx.prisma.auction.update({ where: { id: auctionId }, data: { startsAt, firstBidDeadlineAt: new Date(startsAt.getTime() + 30 * 60_000) } });
    b1 = await loginAs(ctx, '930909300005', '+77000000021');
    b2 = await loginAs(ctx, '000101500001', '+77000000022');
    b3 = await loginAs(ctx, '890101300012', '+77000000023');
  });

  const engine = () => ctx.get(AuctionEngine);
  const key = () => ({ 'Idempotency-Key': randomUUID() });
  const admin = () => adminLogin(ctx, '850515400002');
  const auction = () => ctx.prisma.auction.findUniqueOrThrow({ where: { id: auctionId } });
  const part = (userKey: string) => ctx.prisma.participation.findUniqueOrThrow({ where: { auctionId_userId: { auctionId, userId: ids[userKey]! } } });
  const bid = (a: Agent, expectedVersion: number, amountTenge: number, headers = key()) => a.post(`/api/v1/auctions/${auctionId}/bids`, { expectedVersion, amountTenge }, headers);
  const snap = async (a: Agent = agentFor(ctx)) => (await a.get(`/api/v1/auctions/${auctionId}/snapshot`).expect(200)).body;

  async function start() {
    ctx.clock.advance(1500);
    expect(await engine().tick()).toBe(1);
    const a = await auction();
    expect(a.status).toBe('WAIT_FIRST_BID');
    return a;
  }

  it('§21.2 steps 2–4: 15 900 000 → 16 377 000 → 16 868 310, the third buyer wins, one deal, the protocol is issued', async () => {
    // Before the start: a guest sees the start price; bids are refused.
    let s = await snap();
    expect(s).toMatchObject({ status: 'SCHEDULED', startPriceTenge: START, nextAmountTenge: START, role: 'GUEST', leaderNo: null, me: null });
    expect((await bid(b1, s.version, START).expect(409)).body.code).toBe('AUCTION_NOT_STARTED');

    const started = await start();
    expect(await engine().tick()).toBe(0); // nothing else is due
    expect(await ctx.prisma.notification.count({ where: { type: 'AUCTION_STARTED', lotId } })).toBe(4); // three bidders and the seller
    // No admissions during the bidding (D08).
    const b4 = await loginAs(ctx, '990101300013', '+77000000024');
    expect((await b4.post(`/api/v1/auctions/${auctionId}/participation`, { acceptDepositTerms: true, acceptPublicOffer: true }).expect(409)).body.code).toBe('ADMISSION_CLOSED');

    // First bid: the timer starts, 50 seconds from the server moment of acceptance.
    const t1 = ctx.clock.now().getTime();
    const r1 = await bid(b1, started.version, START).expect(201);
    expect(r1.body).toMatchObject({ accepted: true, replayed: false, bid: { seq: 1, amountTenge: START, pseudonymNo: 1 }, snapshot: { status: 'ACTIVE', currentPriceTenge: START, nextAmountTenge: SECOND, bidsCount: 1 } });
    const ends1 = Date.parse(r1.body.snapshot.endsAt);
    expect(ends1 - t1).toBeGreaterThanOrEqual(50_000);
    expect(ends1 - t1).toBeLessThan(52_000);

    // A guest sees price and timer, but neither the leader nor the history.
    s = await snap();
    expect(s).toMatchObject({ status: 'ACTIVE', currentPriceTenge: START, nextAmountTenge: SECOND, role: 'GUEST', leaderNo: null });
    await agentFor(ctx).get(`/api/v1/auctions/${auctionId}/history`).expect(401);
    expect((await b4.get(`/api/v1/auctions/${auctionId}/history`).expect(403)).body.code).toBe('NOT_ADMITTED');
    // Admitted bidders see who leads (by pseudonym) and their own position.
    expect(await snap(b1)).toMatchObject({ role: 'BIDDER', leaderNo: 1, me: { pseudonymNo: 1, isLeader: true } });
    expect(await snap(b2)).toMatchObject({ role: 'BIDDER', leaderNo: 1, me: { pseudonymNo: 2, isLeader: false } });

    ctx.clock.advance(20_000);
    const r2 = await bid(b2, r1.body.snapshot.version, SECOND).expect(201);
    expect(Date.parse(r2.body.snapshot.endsAt) - ends1).toBeGreaterThanOrEqual(20_000); // back to a full 50 s
    ctx.clock.advance(45_000);
    expect(await engine().tick()).toBe(0); // 45 s after the second bid: still running
    const r3 = await bid(b3, r2.body.snapshot.version, THIRD).expect(201);
    expect(r3.body.snapshot).toMatchObject({ currentPriceTenge: THIRD, nextAmountTenge: 17_374_360, bidsCount: 3 });
    expect(await ctx.prisma.notification.count({ where: { type: 'BID_OUTBID' } })).toBe(2);

    const h = await b1.get(`/api/v1/auctions/${auctionId}/history`).expect(200);
    expect(h.body.items.map((x: { amountTenge: number; pseudonymNo: number }) => [x.pseudonymNo, x.amountTenge])).toEqual([[3, THIRD], [2, SECOND], [1, START]]);
    expect(JSON.stringify(h.body)).not.toContain(ids.buyer3); // depersonalized

    // 49 s after the last bid nothing happens; at 50 s the auction is over — once, however many times it is asked.
    ctx.clock.advance(49_000);
    expect(await engine().tick()).toBe(0);
    ctx.clock.advance(1_000);
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => engine().finish(auctionId)));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await engine().tick()).toBe(0);

    const a = await auction();
    expect(a.status).toBe('FINISHED');
    expect(a.currentPriceTenge).toBe(BigInt(THIRD));
    expect(a.winnerParticipationId).toBe((await part('buyer3')).id);
    expect(a.runnerUpParticipationId).toBe((await part('buyer2')).id);

    // One deal at the final price; the seller has 24 hours to answer.
    const deals = await ctx.prisma.deal.findMany({ where: { auctionId } });
    expect(deals).toHaveLength(1);
    expect(deals[0]).toMatchObject({ status: 'AWAITING_SELLER', priceTenge: BigInt(THIRD), buyerUserId: ids.buyer3, sellerUserId: ids.seller, attemptNo: 1 });
    expect(deals[0]!.sellerDeadlineAt.getTime() - a.finishedAt!.getTime()).toBe(24 * 3600_000);
    expect(deals[0]!.sellerBanAt.getTime() - a.finishedAt!.getTime()).toBe(72 * 3600_000);

    // Deposits: winner → the deal, runner-up → held, the third → on its way back.
    expect((await part('buyer3')).status).toBe('APPLIED_TO_DEAL');
    expect((await part('buyer2')).status).toBe('HELD_RUNNER_UP');
    expect((await part('buyer1')).status).toBe('REFUNDED');
    const ledger = ctx.get(LedgerService);
    expect((await ledger.userBalances(ids.buyer3!)).frozenTiyn).toBe(DEPOSIT);
    expect((await ledger.userBalances(ids.buyer2!)).frozenTiyn).toBe(DEPOSIT);
    expect((await ledger.userBalances(ids.buyer1!)).frozenTiyn).toBe(0n);
    expect(await ctx.prisma.refund.count({ where: { participation: { auctionId } } })).toBe(1);
    await drain(ctx);
    await drain(ctx);
    expect((await ledger.reconcile()).ok).toBe(true);

    for (const [type, n] of [['AUCTION_WON', 1], ['AUCTION_SOLD', 1], ['AUCTION_RUNNER_UP', 1], ['AUCTION_LOST', 1]] as const) {
      expect(await ctx.prisma.notification.count({ where: { type, lotId } }), type).toBe(n);
    }

    // Protocol: immutable JSON plus a PDF, for bidders, the seller and admins only.
    const proto = await b3.get(`/api/v1/auctions/${auctionId}/protocol`).expect(200);
    expect(proto.body).toMatchObject({ startPriceTenge: START, finalPriceTenge: THIRD, winnerNo: 3, runnerUpNo: 2, participants: 3, timerSeconds: 50 });
    expect(proto.body.number).toMatch(/^JSO-\d{4}-\d{6}$/);
    expect(proto.body.bids).toHaveLength(3);
    expect(proto.body.pdfUrl).toContain('/api/v1/files/');
    const row = await ctx.prisma.auctionProtocol.findUniqueOrThrow({ where: { auctionId } });
    const file = await ctx.prisma.file.findUniqueOrThrow({ where: { id: row.pdfFileId! } });
    expect(file).toMatchObject({ kind: 'PROTOCOL', mime: 'application/pdf', visibility: 'PRIVATE', lotId });
    expect(file.size).toBeGreaterThan(5000);
    await expect(ctx.prisma.auctionProtocol.update({ where: { auctionId }, data: { json: {} } })).rejects.toThrow();
    await expect(ctx.prisma.bid.deleteMany({ where: { auctionId } })).rejects.toThrow();
    await (await loginAs(ctx, '880808400000', '+77000000010')).get(`/api/v1/auctions/${auctionId}/protocol`).expect(200); // the seller
    await b4.get(`/api/v1/auctions/${auctionId}/protocol`).expect(404);

    // After the end every bid is refused.
    expect((await bid(b1, a.version, 17_374_360).expect(409)).body.code).toBe('AUCTION_ENDED');
    expect(await snap(b3)).toMatchObject({ status: 'FINISHED', me: { isWinner: true }, hasProtocol: true, nextAmountTenge: 0 });

    const adm = await admin();
    const list = await adm.get(`/api/v1/admin/auctions/${auctionId}/bids`).expect(200);
    expect(list.body.bids).toHaveLength(3);
    expect(list.body.bids[0]).toMatchObject({ seq: 3, userId: ids.buyer3, pseudonymNo: 3 });
    expect(list.body.bids[0].fullName).toBeTruthy();
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'BID_ACCEPTED', targetId: auctionId } })).toBe(3);
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'AUCTION_FINISHED', targetId: auctionId } })).toBe(1);
  });

  it('AT01: a single bid at the start price wins after 50 seconds', async () => {
    const a0 = await start();
    await bid(b2, a0.version, START).expect(201);
    ctx.clock.advance(50_000);
    expect(await engine().tick()).toBe(1);
    const a = await auction();
    expect(a).toMatchObject({ status: 'FINISHED', currentPriceTenge: BigInt(START), runnerUpParticipationId: null });
    expect(a.winnerParticipationId).toBe((await part('buyer2')).id);
    expect(await ctx.prisma.deal.count({ where: { auctionId, priceTenge: BigInt(START) } })).toBe(1);
    expect((await part('buyer1')).status).toBe('REFUNDED');
    expect((await part('buyer3')).status).toBe('REFUNDED');
    expect((await part('buyer2')).status).toBe('APPLIED_TO_DEAL');
  });

  it('AT02: no first bid before the deadline → «Торги не состоялись», every deposit goes back', async () => {
    const a0 = await start();
    ctx.clock.advance(30 * 60_000 - 2000);
    expect(await engine().tick()).toBe(0);
    ctx.clock.advance(2000);
    b1 = await loginAs(ctx, '930909300005', '+77000000021', 'fp-test-device-2'); // sessions are short-lived in tests
    // Exactly at the deadline the bid is refused even though the closing job has not run yet.
    expect((await bid(b1, a0.version, START).expect(409)).body.code).toBe('AUCTION_ENDED');
    expect(await engine().tick()).toBe(1);
    const a = await auction();
    expect(a).toMatchObject({ status: 'UNSOLD', bidsCount: 0, currentPriceTenge: null });
    expect((await ctx.prisma.lot.findUniqueOrThrow({ where: { id: lotId } })).status).toBe('CLOSED');
    for (const k of ['buyer1', 'buyer2', 'buyer3']) expect((await part(k)).status).toBe('REFUNDED');
    expect(await ctx.prisma.refund.count({ where: { participation: { auctionId } } })).toBe(3);
    expect(await ctx.prisma.deal.count()).toBe(0);
    expect(await ctx.prisma.notification.count({ where: { type: 'AUCTION_UNSOLD', lotId } })).toBe(4);
    expect((await bid(b1, a.version, START).expect(409)).body.code).toBe('AUCTION_ENDED');
    await drain(ctx);
    await drain(ctx);
    expect((await ctx.get(LedgerService).reconcile()).ok).toBe(true);
  });

  it('AT03: bids on a withdrawn lot are refused; after the first bid the lot cannot be withdrawn', async () => {
    const a0 = await start();
    const adm = await admin();
    // Withdrawal while waiting for the first bid is still allowed.
    const other = await ctx.prisma.auction.findUniqueOrThrow({ where: { id: auctionId } });
    expect(other.bidsCount).toBe(0);
    await bid(b1, a0.version, START).expect(201);
    expect((await adm.post(`/api/v1/admin/lots/${lotId}/withdraw`, { reason: 'Продавец передумал' }).expect(409)).body.code).toBe('AUCTION_HAS_BIDS');
    expect((await auction()).status).toBe('ACTIVE');
  });

  it('AT03 (second half): a lot withdrawn before the first bid refuses bids and returns the deposits', async () => {
    const a0 = await start();
    const adm = await admin();
    await adm.post(`/api/v1/admin/lots/${lotId}/withdraw`, { reason: 'Просьба продавца' }).expect(200);
    const a = await auction();
    expect(a.status).toBe('WITHDRAWN');
    expect((await bid(b1, a0.version, START).expect(409)).body.code).toBe('AUCTION_ENDED');
    expect((await bid(b1, a.version, START).expect(409)).body.code).toBe('AUCTION_ENDED');
    expect((await part('buyer1')).status).toBe('REFUNDED');
    expect(await ctx.prisma.bid.count()).toBe(0);
    ctx.clock.advance(3600_000);
    expect(await engine().tick()).toBe(0);
  });

  it('AT17: 100 simultaneous requests for one price → exactly one bid, one leader, one extension; a repeat returns the same result', async () => {
    const a0 = await start();
    const agents = [b1, b2, b3];
    const res = await Promise.all(Array.from({ length: 100 }, (_, i) => bid(agents[i % 3]!, a0.version, START)));
    const ok = res.filter((r) => r.status === 201);
    const stale = res.filter((r) => r.status === 409);
    expect(ok).toHaveLength(1);
    expect(stale).toHaveLength(99);
    expect(new Set(stale.map((r) => r.body.code))).toEqual(new Set(['BID_STALE_VERSION']));
    // The stale client is told the current price and is not bid in automatically.
    expect(stale[0]!.body.details.snapshot).toMatchObject({ currentPriceTenge: START, nextAmountTenge: SECOND, version: a0.version + 1 });
    const a = await auction();
    expect(a).toMatchObject({ bidsCount: 1, version: a0.version + 1, currentPriceTenge: BigInt(START) });
    expect(await ctx.prisma.bid.count({ where: { auctionId } })).toBe(1);
    expect(a.endsAt!.toISOString()).toBe(ok[0]!.body.snapshot.endsAt);

    // Repeat of an accepted request (same key): same answer, no second bid, no second extension.
    const leader = [b1, b2, b3].find((_, i) => (['buyer1', 'buyer2', 'buyer3'] as const)[i] && ok[0]!.body.bid.pseudonymNo === i + 1)!;
    const other = leader === b1 ? b2 : b1;
    const k = key();
    const first = await bid(other, a.version, SECOND, k).expect(201);
    ctx.clock.advance(10_000);
    const again = await bid(other, a.version, SECOND, k).expect(201);
    expect(again.body.bid).toEqual(first.body.bid);
    expect(again.headers['idempotent-replay']).toBe('true');
    const after = await auction();
    expect(after.bidsCount).toBe(2);
    expect(after.endsAt!.toISOString()).toBe(first.body.snapshot.endsAt);
    // The same key with another amount is not a repeat.
    expect((await bid(other, after.version, THIRD, k).expect(422)).body.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('AT18: a bid at the deadline or for a changed amount is refused; price and deadline stay as after the last accepted bid', async () => {
    const a0 = await start();
    const r1 = await bid(b1, a0.version, START).expect(201);
    const v = r1.body.snapshot.version;
    for (const amount of [SECOND - 1, SECOND + 1, START, 99_000_000]) {
      const r = await bid(b2, v, amount).expect(409);
      expect(r.body.code).toBe('BID_AMOUNT_MISMATCH');
      expect(r.body.details.snapshot.nextAmountTenge).toBe(SECOND);
    }
    expect((await bid(b2, v, 0).expect(400)).body.code).toBe('VALIDATION_FAILED');
    expect((await bid(b1, v, SECOND).expect(409)).body.code).toBe('BID_ALREADY_LEADER');
    ctx.clock.advance(50_000); // exactly the deadline; the finishing job has not run
    expect((await bid(b2, v, SECOND).expect(409)).body.code).toBe('AUCTION_ENDED');
    const a = await auction();
    expect(a).toMatchObject({ status: 'ACTIVE', bidsCount: 1, version: v, currentPriceTenge: BigInt(START) });
    expect(a.endsAt!.toISOString()).toBe(r1.body.snapshot.endsAt);
    expect(await engine().tick()).toBe(1);
    expect((await auction()).winnerParticipationId).toBe((await part('buyer1')).id);
  });

  it('AT19: pause keeps the bids; resume returns the last accepted price and a new 50 seconds', async () => {
    const a0 = await start();
    const r1 = await bid(b1, a0.version, START).expect(201);
    ctx.clock.advance(30_000);
    const adm = await admin();
    await adm.post('/api/v1/admin/auctions/pause', { reason: 'x' }, key()).expect(400); // a reason is mandatory
    const p = await adm.post('/api/v1/admin/auctions/pause', { reason: 'Сбой связи у провайдера' }, key()).expect(200);
    expect(p.body.auctionIds).toEqual([auctionId]);
    let s = await snap();
    expect(s).toMatchObject({ status: 'PAUSED', currentPriceTenge: START, pausedReason: 'Сбой связи у провайдера' });
    const blocked = await bid(b2, s.version, SECOND).expect(409);
    expect(blocked.body.code).toBe('AUCTION_PAUSED');

    // Time passes far beyond the old deadline: nothing finishes while paused.
    ctx.clock.advance(5 * 60_000);
    expect(await engine().tick()).toBe(0);
    expect((await auction()).status).toBe('PAUSED');

    const adm2 = await admin(); // admin sessions are short in tests after the clock moved
    const t = ctx.clock.now().getTime();
    await adm2.post('/api/v1/admin/auctions/resume', { reason: 'Связь восстановлена, ставки сверены', auctionIds: [auctionId] }, key()).expect(200);
    const a = await auction();
    expect(a).toMatchObject({ status: 'ACTIVE', bidsCount: 1, currentPriceTenge: BigInt(START), pausedAt: null, pausedReason: null });
    expect(a.leaderParticipationId).toBe((await part('buyer1')).id);
    expect(a.endsAt!.getTime() - t).toBeGreaterThanOrEqual(50_000);
    expect(a.endsAt!.getTime() - t).toBeLessThan(52_000);
    expect(await ctx.prisma.bid.count({ where: { auctionId } })).toBe(1);
    expect(r1.body.bid.seq).toBe(1);
    expect((await adm2.post('/api/v1/admin/auctions/resume', { reason: 'ещё раз', auctionIds: [auctionId] }, key()).expect(409)).body.code).toBe('AUCTION_NOT_PAUSED');

    // The client that saw the price before the pause must confirm again against the new version.
    b2 = await loginAs(ctx, '000101500001', '+77000000022', 'fp-test-device-2');
    expect((await bid(b2, s.version, SECOND).expect(409)).body.code).toBe('BID_STALE_VERSION');
    s = await snap();
    await bid(b2, s.version, SECOND).expect(201);
    const audit = await ctx.prisma.auditEvent.findMany({ where: { targetId: auctionId, action: { in: ['AUCTION_PAUSED', 'AUCTION_RESUMED'] } }, orderBy: { at: 'asc' } });
    expect(audit.map((x) => [x.action, x.reason])).toEqual([
      ['AUCTION_PAUSED', 'Сбой связи у провайдера'],
      ['AUCTION_RESUMED', 'Связь восстановлена, ставки сверены'],
    ]);
  });

  it('after a restore from backup an overdue running auction is paused, not finished; the admin resumes it with a new 50 seconds', async () => {
    const a0 = await start();
    await bid(b1, a0.version, START).expect(201);
    // The database came back from a backup 10 minutes after the deadline: the ordinary pause leaves it to finish…
    ctx.clock.advance(10 * 60_000);
    const adm = await admin();
    expect((await adm.post('/api/v1/admin/auctions/pause', { reason: 'Сбой', auctionIds: [auctionId] }, key()).expect(409)).body.code).toBe('AUCTION_NOT_RUNNING');
    // …the recovery pause (run before the worker starts) stops it anyway.
    expect(await engine().pauseForRecovery('Восстановление базы из резервной копии: проверка ставок')).toEqual([auctionId]);
    expect(await engine().pauseForRecovery('повтор')).toEqual([]);
    expect(await engine().tick()).toBe(0);
    expect(await auction()).toMatchObject({ status: 'PAUSED', pausedFrom: 'ACTIVE', bidsCount: 1 });
    expect(await ctx.prisma.deal.count({ where: { auctionId } })).toBe(0);
    const audit = await ctx.prisma.auditEvent.findFirstOrThrow({ where: { targetId: auctionId, action: 'AUCTION_PAUSED' } });
    expect(audit).toMatchObject({ actorUserId: null, reason: 'Восстановление базы из резервной копии: проверка ставок', dataJson: expect.objectContaining({ recovery: true, bidsCount: 1 }) });

    const t = ctx.clock.now().getTime();
    await adm.post('/api/v1/admin/auctions/resume', { reason: 'Ставки сверены с аудитом', auctionIds: [auctionId] }, key()).expect(200);
    const a = await auction();
    expect(a).toMatchObject({ status: 'ACTIVE', currentPriceTenge: BigInt(START) });
    expect(a.endsAt!.getTime() - t).toBeGreaterThanOrEqual(50_000);
  });

  it('a pause while waiting for the first bid gives the lost time back', async () => {
    const a0 = await start();
    const adm = await admin();
    await adm.post('/api/v1/admin/auctions/pause', { reason: 'Плановая проверка' }, key()).expect(200);
    ctx.clock.advance(10 * 60_000);
    const adm2 = await admin();
    await adm2.post('/api/v1/admin/auctions/resume', { reason: 'Проверка окончена' }, key()).expect(200);
    const a = await auction();
    expect(a.status).toBe('WAIT_FIRST_BID');
    expect(a.endsAt).toBeNull();
    expect(a.firstBidDeadlineAt.getTime() - a0.firstBidDeadlineAt.getTime()).toBeGreaterThanOrEqual(10 * 60_000);
    expect(a.firstBidDeadlineAt.getTime() - a0.firstBidDeadlineAt.getTime()).toBeLessThan(10 * 60_000 + 2000);
  });

  it('who may not bid or watch: seller, not admitted, banned, guest; AT20: a reconnecting client gets the current snapshot', async () => {
    const a0 = await start();
    const seller = await loginAs(ctx, '880808400000', '+77000000010');
    expect((await bid(seller, a0.version, START).expect(403)).body.code).toBe('SELLER_CANNOT_PARTICIPATE');
    expect(await snap(seller)).toMatchObject({ role: 'SELLER', me: null });
    await seller.get(`/api/v1/auctions/${auctionId}/history`).expect(200);
    const b4 = await loginAs(ctx, '990101300013', '+77000000024');
    expect((await bid(b4, a0.version, START).expect(403)).body.code).toBe('NOT_ADMITTED');
    await agentFor(ctx).post(`/api/v1/auctions/${auctionId}/bids`, { expectedVersion: a0.version, amountTenge: START }, key()).expect(401);
    await b1.post(`/api/v1/auctions/${auctionId}/bids`, { expectedVersion: a0.version, amountTenge: START }).expect(400); // no Idempotency-Key

    // A user banned in the middle of the auction cannot bid any more.
    await ctx.prisma.user.update({ where: { id: ids.buyer3! }, data: { status: 'BANNED' } });
    const r = await bid(b3, a0.version, START);
    expect([401, 403]).toContain(r.status);
    expect(await ctx.prisma.bid.count()).toBe(0);

    // Socket rooms: the public one is open, the participants' one only for admitted bidders and the seller.
    const rooms = ctx.get(RoomAuthorizer);
    expect(await rooms.canJoin(undefined, `auction:${auctionId}:public`)).toBe(true);
    expect(await rooms.canJoin(undefined, `auction:${auctionId}:participants`)).toBe(false);
    expect(await rooms.canJoin(ids.buyer4, `auction:${auctionId}:participants`)).toBe(false);
    expect(await rooms.canJoin(ids.buyer1, `auction:${auctionId}:participants`)).toBe(true);
    expect(await rooms.canJoin(ids.seller, `auction:${auctionId}:participants`)).toBe(true);

    // AT20: the client was offline while two bids happened; its unsent bid is refused and the snapshot is current.
    const stale = await snap(b1);
    await bid(b2, stale.version, START).expect(201);
    const fresh = await snap(b1);
    expect(fresh).toMatchObject({ version: stale.version + 1, currentPriceTenge: START, nextAmountTenge: SECOND, leaderNo: 2, me: { isLeader: false } });
    expect(Date.parse(fresh.endsAt) - Date.parse(fresh.serverTime)).toBeGreaterThan(49_000);
    const refused = await bid(b1, stale.version, START).expect(409);
    expect(refused.body.code).toBe('BID_STALE_VERSION');
    expect(refused.body.details.snapshot.version).toBe(fresh.version);
    await bid(b1, fresh.version, SECOND).expect(201); // confirmed again at the new price

    // Each accepted change produced exactly one broadcast event.
    const events = await ctx.prisma.outboxEvent.findMany({ where: { type: 'realtime.auction' } });
    expect(new Set(events.map((e) => e.dedupeKey)).size).toBe(events.length);
    expect(events.length).toBeGreaterThanOrEqual(3);

    const adm = await admin();
    const mon = await adm.get('/api/v1/admin/auctions/monitor').expect(200);
    expect(mon.body.items.find((x: { auctionId: string }) => x.auctionId === auctionId)).toMatchObject({ status: 'ACTIVE', currentPriceTenge: SECOND, admitted: 3, leaderNo: 1 });
    await b1.get('/api/v1/admin/auctions/monitor').expect(401);
  });
});
