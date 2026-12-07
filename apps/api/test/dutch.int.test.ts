import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { dutchPriceAt, dutchScheduleOf } from '@jso/shared';
import { adminLogin, agentFor, createTestApp, drain, flushRedis, loginAs, resetDb, seedDemo, type Agent, type TestCtx } from './helpers';
import { DEMO_CADASTRAL } from '../src/seed/demo-lots';
import { seedDemoAssets } from '../src/seed/demo-assets';
import { AuctionEngine, type ProtocolJson } from '../src/modules/auctions/auction.engine';
import { renderProtocolPdf } from '../src/modules/auctions/protocol.pdf';
import { LedgerService } from '../src/modules/ledger/ledger.service';

const MIN = 60_000;
const BASE = 30_000_000;
const START = 15_900_000; // 53% of the base: the last level of the descent
const LEVEL = 300_000; // 47 steps from 100% to 53% of 30 000 000 — one per cent each
const DEPOSIT = 159_000_000; // tiyn
const FEE = 50_000_000; // the seller's entry fee, tiyn
const price = (k: number) => BASE - k * LEVEL;

const B1 = ['930909300005', '+77000000021'] as const;
const B2 = ['000101500001', '+77000000022'] as const;
const B3 = ['890101300012', '+77000000023'] as const;
const B4 = ['990101300013', '+77000000024'] as const;
const SELLER = ['880808400000', '+77000000010'] as const;

describe('stage 11: price descent and quorum (docs/08 §3)', () => {
  let ctx: TestCtx;
  let ids: Record<string, string>;
  let auctionId: string;
  let lotId: string;
  let b1: Agent;
  let b2: Agent;
  let b3: Agent;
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
    b1 = await loginAs(ctx, ...B1);
    b2 = await loginAs(ctx, ...B2);
    b3 = await loginAs(ctx, ...B3);
  });

  const engine = () => ctx.get(AuctionEngine);
  const ledger = () => ctx.get(LedgerService);
  const key = () => ({ 'Idempotency-Key': randomUUID() });
  const admin = () => adminLogin(ctx, '850515400002');
  const owner = () => adminLogin(ctx, '900101300007');
  /** Later sign-ins: a new device each time after the SMS resend interval. */
  const login = (who: readonly [string, string]) => {
    ctx.clock.advance(61_000);
    return loginAs(ctx, who[0], who[1], `fp-dutch-${++fp}`);
  };
  const auction = () => ctx.prisma.auction.findUniqueOrThrow({ where: { id: auctionId } });
  const fix = (a: Agent, expectedVersion: number, amountTenge: number, headers = key()) =>
    a.post(`/api/v1/auctions/${auctionId}/dutch-fix`, { expectedVersion, amountTenge }, headers);
  const bid = (a: Agent, expectedVersion: number, amountTenge: number, headers = key()) =>
    a.post(`/api/v1/auctions/${auctionId}/bids`, { expectedVersion, amountTenge }, headers);
  const snap = async (a: Agent = agentFor(ctx)) => (await a.get(`/api/v1/auctions/${auctionId}/snapshot`).expect(200)).body;
  const ACCEPT = { acceptDepositTerms: true, acceptPublicOffer: true };
  const applyAndStart = async (a: Agent) => {
    const p = await a.post(`/api/v1/auctions/${auctionId}/participation`, ACCEPT).expect(200);
    const d = await a.post(`/api/v1/participations/${p.body.id}/deposit`, {}, key()).expect(200);
    return { participationId: p.body.id as string, simId: String(d.body.redirectUrl).split('/').pop()! };
  };
  const pay = (a: Agent, simId: string) => a.post(`/api/v1/demo/pay/${simId}`, { action: 'success' }).expect(200);

  /**
   * The seeded flat on a test descent: it starts in a second and lasts 48 minutes (47 steps → 48 levels of exactly one
   * minute), the live session 10 minutes after the stop of applications, a 30-minute first-bid window.
   */
  async function descent(o: { quorumMin?: number } = {}) {
    const t = ctx.clock.now().getTime();
    const dutchStartsAt = new Date(t + 1000);
    const admissionClosesAt = new Date(dutchStartsAt.getTime() + 48 * MIN);
    const startsAt = new Date(admissionClosesAt.getTime() + 10 * MIN);
    await ctx.prisma.auction.update({
      where: { id: auctionId },
      data: { status: 'SCHEDULED', dutchStartsAt, dutchSteps: 47, admissionClosesAt, startsAt, firstBidDeadlineAt: new Date(startsAt.getTime() + 30 * MIN), quorumMin: o.quorumMin ?? 3 },
    });
    return { dutchStartsAt, admissionClosesAt, startsAt };
  }
  /** Moves the test clock to `at + extraMs` (it only goes forward). */
  const goTo = (at: Date, extraMs = 0) => {
    const d = at.getTime() + extraMs - ctx.clock.now().getTime();
    if (d > 0) ctx.clock.advance(d);
  };
  async function startDescent() {
    const t = await descent();
    goTo(t.dutchStartsAt, 500);
    expect(await engine().tick()).toBe(1);
    expect((await auction()).status).toBe('DUTCH');
    return t;
  }

  it('AT33: descent → fix at level 5 → stop with quorum → the session starts ACTIVE with the leader → outbid +3% → the protocol has the descent', async () => {
    const t = await descent();
    // Before the descent: the base price, fixing is refused, the version does not move by itself.
    let s = await snap(b1);
    expect(s).toMatchObject({ status: 'SCHEDULED', phase: 'SCHEDULED', basePriceTenge: BASE, startPriceTenge: START, currentPriceTenge: null, admittedCount: 3, quorumMin: 3, dutchFixed: null });
    expect(s.dutch).toMatchObject({ steps: 47, startsAt: t.dutchStartsAt.toISOString(), closesAt: t.admissionClosesAt.toISOString() });
    expect((await fix(b1, s.version, BASE).expect(409)).body.code).toBe('DUTCH_NOT_ACTIVE');

    goTo(t.dutchStartsAt, 500);
    expect(await engine().tick()).toBe(1);
    const started = await auction();
    expect(started).toMatchObject({ status: 'DUTCH', version: s.version + 1 });
    expect(await ctx.prisma.notification.count({ where: { type: 'DUTCH_STARTED', userId: ids.seller } })).toBe(1);
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'AUCTION_DUTCH_STARTED', targetId: auctionId } })).toBe(1);

    // Five minutes later: level 5. The price is a function of time — no tick, no new version.
    goTo(t.dutchStartsAt, 5 * MIN + 1000);
    expect(await engine().tick()).toBe(0);
    s = await snap(b1);
    expect(s).toMatchObject({ phase: 'DUTCH', version: started.version, currentPriceTenge: null, me: { pseudonymNo: 1, isLeader: false } });
    const now = new Date(s.serverTime);
    const p = dutchPriceAt(dutchScheduleOf(started)!, now, started.startPriceBp);
    expect(p).toMatchObject({ level: 5, priceTenge: BigInt(price(5)), discountBp: 500 });

    // A stale price (level 4) is refused with the current snapshot; bids are not taken on the descent.
    const stale = await fix(b1, s.version, price(4)).expect(409);
    expect(stale.body.code).toBe('BID_AMOUNT_MISMATCH');
    expect(stale.body.details.snapshot).toMatchObject({ phase: 'DUTCH', version: s.version });
    expect((await bid(b2, s.version, START).expect(409)).body.code).toBe('AUCTION_NOT_STARTED');

    const r = await fix(b1, s.version, price(5)).expect(201);
    expect(r.body).toMatchObject({ accepted: true, replayed: false, bid: { seq: 1, amountTenge: price(5), pseudonymNo: 1, kind: 'DUTCH' } });
    expect(r.body.snapshot).toMatchObject({ phase: 'DUTCH', currentPriceTenge: price(5), nextAmountTenge: 29_355_000, bidsCount: 1, version: s.version + 1, dutchFixed: { priceTenge: price(5) } });
    const fixed = await auction();
    expect(fixed).toMatchObject({ status: 'DUTCH', bidsCount: 1, currentPriceTenge: BigInt(price(5)), leaderParticipationId: (await ctx.prisma.participation.findFirstOrThrow({ where: { auctionId, userId: ids.buyer1 } })).id });
    expect(fixed.dutchFixedAt).not.toBeNull();
    expect(await ctx.prisma.bid.findFirstOrThrow({ where: { auctionId } })).toMatchObject({ kind: 'DUTCH', seq: 1, endsAt: fixed.firstBidDeadlineAt });
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'DUTCH_PRICE_FIXED', targetId: auctionId } })).toBe(1);
    expect(await ctx.prisma.notification.count({ where: { type: 'DUTCH_FIXED', lotId } })).toBe(3); // buyers 2, 3 and the seller
    expect(await ctx.prisma.notification.count({ where: { type: 'DUTCH_FIXED_LEADER', userId: ids.buyer1 } })).toBe(1);
    // Nobody else can fix; the fixer is the leader, the others see his number.
    expect((await fix(b2, s.version, price(5)).expect(409)).body.code).toBe('DUTCH_ALREADY_FIXED');
    expect(await snap(b1)).toMatchObject({ me: { isLeader: true }, leaderNo: 1 });
    expect(await snap(b2)).toMatchObject({ me: { isLeader: false }, leaderNo: 1 });
    expect(await snap()).toMatchObject({ role: 'GUEST', leaderNo: null, currentPriceTenge: price(5) });

    // Applications go on until the stop: buyer 4 joins after the fix.
    const b4 = await login(B4);
    const late = await applyAndStart(b4);
    await pay(b4, late.simId);
    expect((await ctx.prisma.participation.findUniqueOrThrow({ where: { id: late.participationId } })).status).toBe('ADMITTED');
    expect((await snap()).admittedCount).toBe(4);
    // «Заявок: X из Y» goes to the public room without a new version of the auction.
    expect(await ctx.prisma.outboxEvent.findFirstOrThrow({ where: { type: 'realtime.auction.admissions' } })).toMatchObject({ payload: { auctionId, admittedCount: 4, quorumMin: 3, version: fixed.version } });

    // The stop of applications: 4 admitted ≥ 3 → READY, the price stays fixed.
    goTo(t.admissionClosesAt, 100);
    expect(await engine().tick()).toBe(1);
    expect(await auction()).toMatchObject({ status: 'READY', admittedAtClose: 4, bidsCount: 1, currentPriceTenge: BigInt(price(5)) });
    expect(await ctx.prisma.notification.count({ where: { type: 'AUCTION_READY', lotId } })).toBe(5);
    expect(await ctx.prisma.auditEvent.findFirstOrThrow({ where: { action: 'AUCTION_BOOK_CLOSED', targetId: auctionId } })).toMatchObject({ dataJson: { admitted: 4, quorumMin: 3, fixed: true } });
    await b3.get(`/api/v1/auctions/${auctionId}/participation`).expect(200).expect((x) => expect(x.body.admissionOpen).toBe(false));
    s = await snap(b2);
    expect(s).toMatchObject({ phase: 'READY', admittedCount: 4, currentPriceTenge: price(5) });
    expect((await bid(b2, s.version, 29_355_000).expect(409)).body.code).toBe('AUCTION_NOT_STARTED');

    // The live session: ACTIVE right away, buyer 1 leads at the fixed price until the end of the first-bid window.
    goTo(t.startsAt, 100);
    expect(await engine().tick()).toBe(1);
    const live = await auction();
    expect(live).toMatchObject({ status: 'ACTIVE', currentPriceTenge: BigInt(price(5)), bidsCount: 1 });
    expect(live.endsAt!.getTime()).toBe(live.firstBidDeadlineAt.getTime());
    expect(await ctx.prisma.notification.count({ where: { type: 'AUCTION_STARTED_FIXED', lotId } })).toBe(5);
    expect(await ctx.prisma.notification.count({ where: { type: 'AUCTION_STARTED', lotId } })).toBe(0);

    // Buyer 2 outbids by 3%; the 50-second timer runs from his bid.
    const r2 = await bid(b2, live.version, 29_355_000).expect(201);
    expect(r2.body).toMatchObject({ bid: { seq: 2, kind: 'ENGLISH', pseudonymNo: 2 }, snapshot: { status: 'ACTIVE', currentPriceTenge: 29_355_000 } });
    const hist = await b1.get(`/api/v1/auctions/${auctionId}/history`).expect(200);
    expect(hist.body.items.map((i: { seq: number; kind: string }) => [i.seq, i.kind])).toEqual([
      [2, 'ENGLISH'],
      [1, 'DUTCH'],
    ]);

    ctx.clock.advance(51_000);
    expect(await engine().tick()).toBe(1);
    const done = await ctx.prisma.auction.findUniqueOrThrow({ where: { id: auctionId }, include: { protocol: true } });
    expect(done.status).toBe('FINISHED');
    const deal = await ctx.prisma.deal.findFirstOrThrow({ where: { auctionId } });
    expect(deal).toMatchObject({ buyerUserId: ids.buyer2, priceTenge: 29_355_000n });
    const protocol = done.protocol!.json as unknown as ProtocolJson;
    expect(protocol).toMatchObject({
      basePriceTenge: BASE,
      startPriceTenge: START,
      finalPriceTenge: 29_355_000,
      quorumMin: 3,
      admittedAtClose: 4,
      winnerNo: 2,
      runnerUpNo: 1,
      dutch: { steps: 47, startsAt: t.dutchStartsAt.toISOString(), closesAt: t.admissionClosesAt.toISOString(), fixedPriceTenge: price(5), fixedByNo: 1, fixedAt: fixed.dutchFixedAt!.toISOString() },
    });
    expect(protocol.bids.map((b) => b.kind)).toEqual(['DUTCH', 'ENGLISH']);
    const pdf = await renderProtocolPdf(protocol, 'ТОО «Оператор»');
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    await drain(ctx);
    expect((await ctx.prisma.auctionProtocol.findUniqueOrThrow({ where: { auctionId } })).pdfFileId).not.toBeNull();
    expect((await ledger().reconcile()).ok).toBe(true);
  });

  it('AT34: nobody fixes — the price reaches 53% at the last level, the session starts at the start price, then as AT01', async () => {
    const t = await startDescent();
    goTo(t.admissionClosesAt, -1500);
    const s = await snap(b1);
    const a = await auction();
    expect(dutchPriceAt(dutchScheduleOf(a)!, new Date(s.serverTime), a.startPriceBp)).toEqual({ level: 47, priceTenge: BigInt(START), nextDropAt: null, discountBp: 4700 });

    goTo(t.admissionClosesAt, 10);
    expect(await engine().tick()).toBe(1);
    expect(await auction()).toMatchObject({ status: 'READY', admittedAtClose: 3, bidsCount: 0, currentPriceTenge: null });
    goTo(t.startsAt, 10);
    expect(await engine().tick()).toBe(1);
    const w = await auction();
    expect(w).toMatchObject({ status: 'WAIT_FIRST_BID', endsAt: null });
    expect(await ctx.prisma.notification.count({ where: { type: 'AUCTION_STARTED', lotId } })).toBe(4);
    expect((await snap()).nextAmountTenge).toBe(START);
    await bid(b3, w.version, START).expect(201);
    ctx.clock.advance(51_000);
    expect(await engine().tick()).toBe(1);
    expect(await ctx.prisma.deal.findFirstOrThrow({ where: { auctionId } })).toMatchObject({ buyerUserId: ids.buyer3, priceTenge: BigInt(START) });
    const protocol = (await ctx.prisma.auctionProtocol.findUniqueOrThrow({ where: { auctionId } })).json as unknown as ProtocolJson;
    expect(protocol.dutch).toMatchObject({ fixedPriceTenge: null, fixedByNo: null, fixedAt: null });
  });

  it('AT35: 20 simultaneous fixes → exactly one bid and one leader; a repeat with the same key returns the same result', async () => {
    const t = await startDescent();
    goTo(t.dutchStartsAt, 10 * MIN + 1000);
    const v = (await auction()).version;
    const agents = [b1, b2, b3];
    const keys = Array.from({ length: 20 }, () => randomUUID());
    const res = await Promise.all(keys.map((k, i) => fix(agents[i % 3]!, v, price(10), { 'Idempotency-Key': k })));
    const ok = res.filter((r) => r.status === 201);
    expect(ok).toHaveLength(1);
    const refused = res.filter((r) => r.status === 409);
    expect(refused).toHaveLength(19);
    expect(new Set(refused.map((r) => r.body.code))).toEqual(new Set(['DUTCH_ALREADY_FIXED']));
    const a = await auction();
    expect(a).toMatchObject({ bidsCount: 1, version: v + 1, currentPriceTenge: BigInt(price(10)) });
    expect(await ctx.prisma.bid.count({ where: { auctionId } })).toBe(1);
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'DUTCH_PRICE_FIXED' } })).toBe(1);

    // The repeat of the accepted fix (same key, a minute later, at another level): the same answer, nothing new.
    const won = res.findIndex((r) => r.status === 201);
    const winner = agents[won % 3]!;
    ctx.clock.advance(MIN);
    const again = await fix(winner, v, price(10), { 'Idempotency-Key': keys[won]! }).expect(201);
    expect(again.body.bid).toEqual(ok[0]!.body.bid);
    expect(again.headers['idempotent-replay']).toBe('true');
    expect(await auction()).toMatchObject({ version: v + 1, bidsCount: 1 });
    const k = key();
    // A new key is a new request: refused, the price is fixed.
    expect((await fix(winner, v + 1, price(11), k).expect(409)).body.code).toBe('DUTCH_ALREADY_FIXED');
  });

  it('race «fix vs stop of applications»: one consistent outcome, and the stop itself belongs to the stop', async () => {
    const adm = await admin();
    for (let round = 0; round < 3; round++) {
      if (round > 0) {
        await resetDb(ctx);
        await flushRedis(ctx);
        ids = await seedDemo(ctx);
        const a0 = await ctx.prisma.auction.findFirstOrThrow({ where: { lot: { asset: { registryKey: DEMO_CADASTRAL.published } } } });
        auctionId = a0.id;
        lotId = a0.lotId;
        b1 = await loginAs(ctx, B1[0], B1[1], `fp-race-${round}`);
      }
      const admR = round === 0 ? adm : await adminLogin(ctx, '850515400002');
      const t = await startDescent();
      goTo(t.dutchStartsAt, 20 * MIN + 1000);
      const v = (await auction()).version;
      const [f, c] = await Promise.all([fix(b1, v, price(20)), admR.post(`/api/v1/admin/demo/auctions/${auctionId}/close-book-now`)]);
      expect(c.status).toBe(200);
      const a = await auction();
      expect(a.status).toBe('READY');
      if (f.status === 201) {
        // The fix came first: it counts, the auction goes to the session with the leader.
        const b = await ctx.prisma.bid.findFirstOrThrow({ where: { auctionId } });
        expect(b.acceptedAt.getTime()).toBeLessThan(a.admissionClosesAt.getTime());
        expect(a).toMatchObject({ bidsCount: 1, currentPriceTenge: BigInt(price(20)) });
      } else {
        // The stop came first: the fix is refused and nothing is recorded.
        expect(f.status).toBe(409);
        expect(f.body.code).toBe('DUTCH_NOT_ACTIVE');
        expect(a).toMatchObject({ bidsCount: 0, currentPriceTenge: null });
        expect(await ctx.prisma.bid.count({ where: { auctionId } })).toBe(0);
      }
    }
    // Exactly at the stop the descent is over: the fix is refused, the tick closes the book.
    const t = await descent();
    goTo(t.dutchStartsAt, 500);
    await engine().tick();
    goTo(t.admissionClosesAt, 0);
    const v = (await auction()).version;
    expect((await fix(b1, v, START).expect(409)).body.code).toBe('DUTCH_NOT_ACTIVE');
  });

  it('race «admission vs stop of applications»: the payment either counts for the quorum or is refunded — never both', async () => {
    const t = await startDescent();
    await ctx.prisma.auction.update({ where: { id: auctionId }, data: { quorumMin: 4 } });
    const b4 = await login(B4);
    const s = await applyAndStart(b4);
    const adm = await admin();
    goTo(t.dutchStartsAt, 30 * MIN);
    const [p, c] = await Promise.all([b4.post(`/api/v1/demo/pay/${s.simId}`, { action: 'success' }), adm.post(`/api/v1/admin/demo/auctions/${auctionId}/close-book-now`)]);
    expect(p.status).toBe(200);
    expect(c.status).toBe(200);
    const a = await auction();
    const part = await ctx.prisma.participation.findUniqueOrThrow({ where: { id: s.participationId } });
    if (a.status === 'READY') {
      expect(part).toMatchObject({ status: 'ADMITTED', pseudonymNo: 4 });
      expect(a.admittedAtClose).toBe(4);
    } else {
      expect(a).toMatchObject({ status: 'NO_QUORUM', admittedAtClose: 3 });
      expect(['REJECTED', 'REFUNDED', 'REFUND_PENDING']).toContain(part.status);
      expect(part.pseudonymNo).toBeNull();
    }
    await drain(ctx);
    expect((await ledger().reconcile()).ok).toBe(true);
  });

  it('AT36: no quorum (with a fixed price) → NO_QUORUM: every deposit and the seller’s fee go back, the lot is closed, no deal', async () => {
    const t = await descent({ quorumMin: 5 });
    goTo(t.dutchStartsAt, 500);
    await engine().tick();
    goTo(t.dutchStartsAt, 2 * MIN + 1000);
    await fix(b2, (await auction()).version, price(2)).expect(201);
    // An application without money is closed as well.
    const b4 = await login(B4);
    const pending = await applyAndStart(b4);
    const before = await ledger().platformBalances();

    goTo(t.admissionClosesAt, 100);
    expect(await engine().tick()).toBe(1);
    const a = await auction();
    expect(a).toMatchObject({ status: 'NO_QUORUM', admittedAtClose: 3, cancelReason: 'NO_QUORUM', bidsCount: 1 });
    expect(a.finishedAt).not.toBeNull();
    expect((await ctx.prisma.lot.findUniqueOrThrow({ where: { id: lotId } })).status).toBe('CLOSED');
    expect(await ctx.prisma.deal.count({ where: { auctionId } })).toBe(0);
    expect(await ctx.prisma.bid.count({ where: { auctionId, kind: 'DUTCH' } })).toBe(1); // stays in the history
    expect((await ctx.prisma.participation.findUniqueOrThrow({ where: { id: pending.participationId } })).status).not.toBe('PENDING_PAYMENT');
    expect(await ctx.prisma.refund.count({ where: { reason: 'NO_QUORUM', participationId: { not: null } } })).toBe(3);
    const fee = await ctx.prisma.listingFee.findFirstOrThrow({ where: { lotId } });
    expect(fee).toMatchObject({ status: 'REFUNDED', settleReason: 'NO_QUORUM' });
    expect(await ctx.prisma.auditEvent.findFirstOrThrow({ where: { action: 'AUCTION_NO_QUORUM', targetId: auctionId } })).toMatchObject({
      dataJson: { admitted: 3, quorumMin: 5, refunded: 4, listingFeeRefunded: true, fixedPriceTenge: String(price(2)) },
    });
    expect(await ctx.prisma.notification.count({ where: { type: 'AUCTION_NO_QUORUM', lotId } })).toBe(3);
    expect(await ctx.prisma.notification.count({ where: { type: 'AUCTION_NO_QUORUM_SELLER', userId: ids.seller } })).toBe(1);
    expect(await snap()).toMatchObject({ phase: 'NO_QUORUM', admittedCount: 3, quorumMin: 5 });
    expect((await fix(b1, a.version, START).expect(409)).body.code).toBe('AUCTION_ENDED');
    expect((await bid(b1, a.version, START).expect(409)).body.code).toBe('AUCTION_ENDED');
    ctx.clock.advance(60 * MIN);
    expect(await engine().tick()).toBe(0);

    await drain(ctx);
    expect(await ctx.prisma.refund.count({ where: { reason: 'NO_QUORUM', status: 'SUCCEEDED' } })).toBe(4); // 3 deposits + the fee
    expect(await ctx.prisma.demoSms.count({ where: { text: { contains: 'нет кворума' } } })).toBe(4);
    for (const u of ['buyer1', 'buyer2', 'buyer3'] as const) expect((await ledger().userBalances(ids[u]!)).frozenTiyn).toBe(0n);
    expect(await ledger().holdBalance(ctx.prisma, ids.seller!, fee.id)).toBe(0n);
    const after = await ledger().platformBalances();
    expect(after.platformRevenueTiyn).toBe(before.platformRevenueTiyn);
    expect((await ledger().reconcile()).ok).toBe(true);
    const refunds = await ctx.prisma.refund.aggregate({ where: { reason: 'NO_QUORUM' }, _sum: { amountTiyn: true } });
    expect(refunds._sum.amountTiyn).toBe(BigInt(3 * DEPOSIT + FEE));
  });

  it('AT37: a deposit paid after the stop of applications is not an admission: the money goes straight back', async () => {
    const t = await startDescent();
    const b4 = await login(B4);
    const s = await applyAndStart(b4);
    goTo(t.admissionClosesAt, 100);
    expect(await engine().tick()).toBe(1);
    expect((await auction()).status).toBe('READY');
    const b4b = await login(B4);
    await pay(b4b, s.simId);
    const st = await b4b.get(`/api/v1/auctions/${auctionId}/participation`).expect(200);
    expect(st.body).toMatchObject({ admissionOpen: false, participation: { status: 'REJECTED', reason: 'ADMISSION_CLOSED', pseudonym: null }, refund: { amountTiyn: DEPOSIT } });
    expect((await auction()).admittedAtClose).toBe(3);
    expect((await snap()).admittedCount).toBe(3);
    // Nobody can apply after the stop.
    const late = await login(['960606300013', '+77000000025']);
    expect((await late.post(`/api/v1/auctions/${auctionId}/participation`, ACCEPT).expect(409)).body.code).toBe('ADMISSION_CLOSED');
    await drain(ctx);
    expect((await ledger().userBalances(ids.buyer4!)).frozenTiyn).toBe(0n);
    expect((await ledger().reconcile()).ok).toBe(true);
  });

  it('who may not fix: the seller, a buyer without admission, a banned or frozen account, a guest; the key is required', async () => {
    const t = await startDescent();
    goTo(t.dutchStartsAt, 3 * MIN + 1000);
    const v = (await auction()).version;
    const seller = await login(SELLER);
    expect((await fix(seller, v, price(3)).expect(403)).body.code).toBe('SELLER_CANNOT_PARTICIPATE');
    const b4 = await login(B4);
    expect((await fix(b4, v, price(3)).expect(403)).body.code).toBe('NOT_ADMITTED');
    await agentFor(ctx).post(`/api/v1/auctions/${auctionId}/dutch-fix`, { expectedVersion: v, amountTenge: price(3) }, key()).expect(401);
    await b1.post(`/api/v1/auctions/${auctionId}/dutch-fix`, { expectedVersion: v, amountTenge: price(3) }).expect(400);
    await ctx.prisma.user.update({ where: { id: ids.buyer3! }, data: { status: 'BANNED' } });
    expect([401, 403]).toContain((await fix(b3, v, price(3))).status);
    await ctx.prisma.user.update({ where: { id: ids.buyer2! }, data: { status: 'FROZEN' } });
    const frozen = await fix(b2, v, price(3));
    expect(frozen.status).toBe(403);
    expect(frozen.body.code).toBe('ACCOUNT_FROZEN');
    expect(await ctx.prisma.bid.count({ where: { auctionId } })).toBe(0);
    // An unknown auction is not found; the admitted buyer still can fix (at the level of this moment).
    expect((await b1.post(`/api/v1/auctions/${randomUUID()}/dutch-fix`, { expectedVersion: 0, amountTenge: START }, key())).status).toBe(404);
    const a = await auction();
    await fix(b1, v, Number(dutchPriceAt(dutchScheduleOf(a)!, ctx.clock.now(), a.startPriceBp).priceTenge)).expect(201);
  });

  it('withdrawal: on the descent without a fix the deposits go back; after a fix it is forbidden', async () => {
    const t = await startDescent();
    const adm = await admin();
    goTo(t.dutchStartsAt, MIN + 1000);
    await adm.post(`/api/v1/admin/lots/${lotId}/withdraw`, { reason: 'Снятие на спуске без фиксации' }).expect(200);
    expect(await auction()).toMatchObject({ status: 'WITHDRAWN' });
    expect(await ctx.prisma.refund.count({ where: { participation: { auctionId } } })).toBe(3);
    await drain(ctx);
    expect((await ledger().reconcile()).ok).toBe(true);

    // Another lot on the descent with a fixed price cannot be withdrawn.
    await seedDemoAssets(ctx.prisma, ids);
    const camry = await ctx.prisma.lot.findFirstOrThrow({ where: { category: 'VEHICLE', status: 'PUBLISHED' }, include: { auction: true } });
    const ca = camry.auction!;
    expect(ca).toMatchObject({ status: 'DUTCH', quorumMin: 5, dutchSteps: 47 });
    const now = ctx.clock.now();
    const p = dutchPriceAt(dutchScheduleOf(ca)!, now, ca.startPriceBp);
    const r = await b1.post(`/api/v1/auctions/${ca.id}/dutch-fix`, { expectedVersion: ca.version, amountTenge: Number(p.priceTenge) }, key());
    if (r.status === 409) {
      // The level changed between the two clocks: confirm at the new price, as the site does.
      expect(r.body.code).toBe('BID_AMOUNT_MISMATCH');
      const q = dutchPriceAt(dutchScheduleOf(ca)!, ctx.clock.now(), ca.startPriceBp);
      await b1.post(`/api/v1/auctions/${ca.id}/dutch-fix`, { expectedVersion: ca.version, amountTenge: Number(q.priceTenge) }, key()).expect(201);
    } else expect(r.status).toBe(201);
    expect((await adm.post(`/api/v1/admin/lots/${camry.id}/withdraw`, { reason: 'Попытка снять после фиксации' }).expect(409)).body.code).toBe('AUCTION_HAS_BIDS');
  });

  it('publication: the schedule defaults (stop 12 h before, descent from now, quorum from the settings) and its checks', async () => {
    const own = await owner();
    // Settings: only the owner, whole numbers in sane ranges; published auctions keep their own values.
    await own.put('/api/v1/admin/settings/auction', { value: { quorumMin: 0 } }).expect(400);
    await own.put('/api/v1/admin/settings/auction', { value: { dutchSteps: 500 } }).expect(400);
    await own.put('/api/v1/admin/settings/auction', { value: { quorumMin: '3' } }).expect(400);
    const adm = await admin();
    await adm.put('/api/v1/admin/settings/auction', { value: { quorumMin: 3 } }).expect(403);
    await own.put('/api/v1/admin/settings/auction', { value: { quorumMin: 3, dutchSteps: 23 } }).expect(200);

    const lot = await ctx.prisma.lot.findFirstOrThrow({ where: { asset: { registryKey: DEMO_CADASTRAL.moderation } } });
    const v = await adm.get(`/api/v1/admin/lots/${lot.id}`).expect(200);
    await adm.put(`/api/v1/admin/lots/${lot.id}/checklist`, { items: Object.fromEntries((v.body.checklist as Array<{ id: string }>).map((c) => [c.id, true])) }).expect(200);
    await adm
      .put(`/api/v1/admin/lots/${lot.id}/translations`, {
        ru: { title: 'Квартира у ботанического сада', description: 'Светлая квартира.' },
        kk: { title: 'Ботаникалық бақ жанындағы пәтер', description: 'Жарық пәтер.' },
        en: { title: 'Flat by the botanical garden', description: 'A bright flat.' },
        'zh-Hans': { title: '植物园旁的公寓', description: '明亮的公寓。' },
      })
      .expect(200);
    const now = ctx.clock.now().getTime();
    const startsAt = new Date(now + 2 * 86_400_000);
    const body = {
      approvedBaseTenge: '30000000',
      selfAdvertising: false,
      visibleFields: ['city', 'rooms', 'areaM2'],
      startsAt: startsAt.toISOString(),
      firstBidDeadlineAt: new Date(startsAt.getTime() + 30 * MIN).toISOString(),
    };
    const publish = (extra: Record<string, unknown>) => adm.post(`/api/v1/admin/lots/${lot.id}/publish`, { ...body, ...extra });
    // The stop after the start; in the past; a descent that starts after the stop or is shorter than its steps.
    expect((await publish({ admissionClosesAt: new Date(startsAt.getTime() + 1000).toISOString() }).expect(400)).body.code).toBe('VALIDATION_FAILED');
    expect((await publish({ admissionClosesAt: new Date(now - 1000).toISOString() }).expect(400)).body).toMatchObject({ code: 'INVALID_SCHEDULE', details: { field: 'admissionClosesAt' } });
    const close = new Date(now + 86_400_000);
    expect((await publish({ admissionClosesAt: close.toISOString(), dutch: { enabled: true, startsAt: close.toISOString() } }).expect(400)).body).toMatchObject({ code: 'INVALID_SCHEDULE', details: { field: 'dutch.startsAt' } });
    expect((await publish({ admissionClosesAt: close.toISOString(), dutch: { enabled: true, startsAt: new Date(close.getTime() - 23_000).toISOString() } }).expect(400)).body.code).toBe('INVALID_SCHEDULE');

    // Defaults: the stop 12 h before the start, the descent from now with the owner's 23 steps, quorum 3.
    await publish({}).expect(200);
    const a = await ctx.prisma.auction.findUniqueOrThrow({ where: { lotId: lot.id } });
    expect(a).toMatchObject({ status: 'SCHEDULED', quorumMin: 3, dutchSteps: 23, basePriceTenge: 30_000_000n, startPriceTenge: 15_900_000n, startPriceBp: 5300 });
    expect(a.admissionClosesAt.getTime()).toBe(startsAt.getTime() - 12 * 3_600_000);
    expect(Math.abs(a.dutchStartsAt!.getTime() - now)).toBeLessThan(10_000);
    // The descent begins at the next tick; the setting changed later does not touch the published auction.
    expect(await engine().tick()).toBeGreaterThanOrEqual(1);
    expect((await ctx.prisma.auction.findUniqueOrThrow({ where: { lotId: lot.id } })).status).toBe('DUTCH');
    await own.put('/api/v1/admin/settings/auction', { value: { quorumMin: 9 } }).expect(200);
    expect((await ctx.prisma.auction.findUniqueOrThrow({ where: { lotId: lot.id } })).quorumMin).toBe(3);
    await drain(ctx);
    expect(await ctx.prisma.notification.count({ where: { type: 'AUCTION_SCHEDULED_DUTCH', lotId: lot.id } })).toBeGreaterThan(0);
    const range = `from=${new Date(now).toISOString()}&to=${new Date(now + 7 * 86_400_000).toISOString()}`;
    const cal = (await adm.get(`/api/v1/admin/calendar?${range}`).expect(200)).body as Array<{ lotId: string; admissionClosesAt: string; dutchStartsAt: string; quorumMin: number }>;
    expect(cal.find((x) => x.lotId === lot.id)).toMatchObject({ admissionClosesAt: a.admissionClosesAt.toISOString(), quorumMin: 3 });
  });

  it('without the descent (dutch off, stop = start) the auction behaves as in the MVP: one tick from SCHEDULED to WAIT_FIRST_BID', async () => {
    const own = await owner();
    await own.put('/api/v1/admin/settings/auction', { value: { quorumMin: 1 } }).expect(200);
    const adm = await admin();
    const lot = await ctx.prisma.lot.findFirstOrThrow({ where: { asset: { registryKey: DEMO_CADASTRAL.moderation } } });
    const v = await adm.get(`/api/v1/admin/lots/${lot.id}`).expect(200);
    await adm.put(`/api/v1/admin/lots/${lot.id}/checklist`, { items: Object.fromEntries((v.body.checklist as Array<{ id: string }>).map((c) => [c.id, true])) }).expect(200);
    await adm
      .put(`/api/v1/admin/lots/${lot.id}/translations`, {
        ru: { title: 'Квартира', description: 'Описание.' },
        kk: { title: 'Пәтер', description: 'Сипаттама.' },
        en: { title: 'Flat', description: 'Description.' },
        'zh-Hans': { title: '公寓', description: '描述。' },
      })
      .expect(200);
    const startsAt = new Date(ctx.clock.now().getTime() + 10 * MIN);
    await adm
      .post(`/api/v1/admin/lots/${lot.id}/publish`, {
        approvedBaseTenge: '20000000',
        selfAdvertising: false,
        visibleFields: ['city', 'rooms'],
        startsAt: startsAt.toISOString(),
        firstBidDeadlineAt: new Date(startsAt.getTime() + 30 * MIN).toISOString(),
        admissionClosesAt: startsAt.toISOString(),
        dutch: { enabled: false },
      })
      .expect(200);
    const a0 = await ctx.prisma.auction.findUniqueOrThrow({ where: { lotId: lot.id } });
    expect(a0).toMatchObject({ dutchStartsAt: null, dutchSteps: null, quorumMin: 1, admissionClosesAt: startsAt });
    await drain(ctx);
    expect(await ctx.prisma.notification.count({ where: { type: 'AUCTION_SCHEDULED', lotId: lot.id } })).toBeGreaterThan(0);
    const id = a0.id;
    const b4 = await login(B4);
    const p = await b4.post(`/api/v1/auctions/${id}/participation`, ACCEPT).expect(200);
    const d = await b4.post(`/api/v1/participations/${p.body.id}/deposit`, {}, key()).expect(200);
    await pay(b4, String(d.body.redirectUrl).split('/').pop()!);
    expect(await engine().tick()).toBe(0); // no descent: nothing happens before the start
    goTo(startsAt, 100);
    expect(await engine().tick()).toBe(1);
    const a = await ctx.prisma.auction.findUniqueOrThrow({ where: { id } });
    expect(a).toMatchObject({ status: 'WAIT_FIRST_BID', admittedAtClose: 1 });
    expect(await ctx.prisma.notification.count({ where: { type: 'AUCTION_READY', lotId: lot.id } })).toBe(0);
    expect(await ctx.prisma.notification.count({ where: { type: 'AUCTION_STARTED', lotId: lot.id } })).toBe(2);
    expect((await b4.post(`/api/v1/auctions/${id}/dutch-fix`, { expectedVersion: a.version, amountTenge: 10_600_000 }, key()).expect(409)).body.code).toBe('DUTCH_NOT_ACTIVE');
    await b4.post(`/api/v1/auctions/${id}/bids`, { expectedVersion: a.version, amountTenge: 10_600_000 }, key()).expect(201);
    ctx.clock.advance(51_000);
    expect(await engine().tick()).toBe(1);
    expect(await ctx.prisma.auction.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'FINISHED' });
  });

  it('demo buttons: «спуск за 2 минуты» restarts the descent; «закрыть приём заявок сейчас» on the car shows «нет кворума»', async () => {
    const adm = await admin();
    const r = await adm.post(`/api/v1/admin/demo/auctions/${auctionId}/dutch-soon`).expect(200);
    const now = ctx.clock.now().getTime();
    let a = await auction();
    expect(a).toMatchObject({ dutchSteps: 47 });
    expect(Math.abs(a.dutchStartsAt!.getTime() - now)).toBeLessThan(5000);
    expect(a.admissionClosesAt.getTime() - a.dutchStartsAt!.getTime()).toBe(120_000);
    expect(a.startsAt.getTime() - a.dutchStartsAt!.getTime()).toBe(150_000);
    expect(a.firstBidDeadlineAt.getTime() - a.startsAt.getTime()).toBe(30 * MIN); // the window keeps its length
    expect(r.body).toMatchObject({ phase: 'SCHEDULED' });
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'DEMO_AUCTION_DUTCH_SOON', targetId: auctionId } })).toBe(1);
    expect(await engine().tick()).toBeGreaterThanOrEqual(1);
    expect((await auction()).status).toBe('DUTCH');
    // The price drops every 2.5 s.
    ctx.clock.advance(60_000);
    a = await auction();
    expect(dutchPriceAt(dutchScheduleOf(a)!, ctx.clock.now(), a.startPriceBp).level).toBe(24);

    // The car: two admitted of five → the stop now cancels the auction and returns everything.
    await seedDemoAssets(ctx.prisma, ids);
    const camry = await ctx.prisma.lot.findFirstOrThrow({ where: { category: 'VEHICLE', status: 'PUBLISHED' }, include: { auction: true } });
    const c = await adm.post(`/api/v1/admin/demo/auctions/${camry.auction!.id}/close-book-now`).expect(200);
    expect(c.body).toMatchObject({ phase: 'NO_QUORUM', admittedCount: 2, quorumMin: 5 });
    expect((await ctx.prisma.lot.findUniqueOrThrow({ where: { id: camry.id } })).status).toBe('CLOSED');
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'DEMO_AUCTION_BOOK_CLOSED', targetId: camry.auction!.id } })).toBe(1);
    // Nothing more to move: both buttons refuse a finished auction.
    expect((await adm.post(`/api/v1/admin/demo/auctions/${camry.auction!.id}/close-book-now`).expect(409)).body.code).toBe('INVALID_STATE_TRANSITION');
    expect((await adm.post(`/api/v1/admin/demo/auctions/${camry.auction!.id}/dutch-soon`).expect(409)).body.code).toBe('INVALID_STATE_TRANSITION');
    await drain(ctx);
    expect((await ledger().reconcile()).ok).toBe(true);
  });
});
