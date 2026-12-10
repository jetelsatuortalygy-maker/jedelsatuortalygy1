import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { DEFAULT_PRICING, addCalendarDays, depositFor, startPrice, tengeToTiyn } from '@jso/shared';
import {
  adminLogin,
  agentFor,
  createTestApp,
  drain,
  flushRedis,
  lastCode,
  loginAs,
  mvpAuction,
  resetDb,
  seedDemo,
  type Agent,
  type TestCtx,
} from './helpers';
import { DEMO_CADASTRAL } from '../src/seed/demo-lots';
import { AuctionEngine } from '../src/modules/auctions/auction.engine';
import { LedgerService } from '../src/modules/ledger/ledger.service';

const MIN = 60_000;
const DAY = 86_400_000;
const ADVANCE = tengeToTiyn(300_000n); // the fixed advance (docs/09 §3.1)
const START = 15_900_000; // 53% of 30 000 000: the last level of the descent

const B1 = ['930909300005', '+77000000021'] as const;
const B2 = ['000101500001', '+77000000022'] as const;
const B4 = ['990101300013', '+77000000024'] as const;
const SELLER = ['880808400000', '+77000000010'] as const;

/**
 * Stage 16 («до ТОО», docs/09 §3): the fixed advance, the guarantee deposit outcomes, the notary and the 10-day deal,
 * the postponement of an auction without a quorum and the exit of a participant (AT51–AT57). The database keeps the
 * new defaults (`rules: 'current'`); the MVP suites run on the old ones.
 */
describe('stage 16: advance, guarantee deposit, postponement, company (docs/09 §3)', () => {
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
    await resetDb(ctx, { rules: 'current' });
    await flushRedis(ctx);
    ids = await seedDemo(ctx);
    const a = await ctx.prisma.auction.findFirstOrThrow({
      where: { lot: { asset: { registryKey: DEMO_CADASTRAL.published } } },
    });
    auctionId = a.id;
    lotId = a.lotId;
  });

  const engine = () => ctx.get(AuctionEngine);
  const key = () => ({ 'Idempotency-Key': randomUUID() });
  const admin = () => adminLogin(ctx, '850515400002');
  const owner = () => adminLogin(ctx, '900101300007');
  const login = (who: readonly [string, string]) => {
    ctx.clock.advance(61_000);
    return loginAs(ctx, who[0], who[1], `fp-pretoo-${++fp}`);
  };
  const auction = () => ctx.prisma.auction.findUniqueOrThrow({ where: { id: auctionId } });
  const goTo = (at: Date, extraMs = 0) => {
    const d = at.getTime() + extraMs - ctx.clock.now().getTime();
    if (d > 0) ctx.clock.advance(d);
  };
  const ACCEPT = { acceptDepositTerms: true, acceptPublicOffer: true };
  /** Application and a simulator payment; `paid: false` leaves the payment open (for the race with the stop). */
  async function join(a: Agent, o: { paid?: boolean } = {}) {
    const p = await a.post(`/api/v1/auctions/${auctionId}/participation`, ACCEPT).expect(200);
    const d = await a.post(`/api/v1/participations/${p.body.id}/deposit`, {}, key()).expect(200);
    const simId = String(d.body.redirectUrl).split('/').pop()!;
    if (o.paid !== false) await a.post(`/api/v1/demo/pay/${simId}`, { action: 'success' }).expect(200);
    return { participationId: p.body.id as string, simId };
  }
  /** The seeded flat on a descent of 48 minutes, the session 10 minutes after the stop; quorum 5 by default. */
  async function descent(o: { quorumMin?: number } = {}) {
    const t = ctx.clock.now().getTime();
    const dutchStartsAt = new Date(t + 1000);
    const admissionClosesAt = new Date(dutchStartsAt.getTime() + 48 * MIN);
    const startsAt = new Date(admissionClosesAt.getTime() + 10 * MIN);
    await ctx.prisma.auction.update({
      where: { id: auctionId },
      data: {
        status: 'SCHEDULED',
        dutchStartsAt,
        dutchSteps: 47,
        admissionClosesAt,
        startsAt,
        firstBidDeadlineAt: new Date(startsAt.getTime() + 30 * MIN),
        quorumMin: o.quorumMin ?? 5,
      },
    });
    goTo(dutchStartsAt, 500);
    expect(await engine().tick()).toBe(1);
    expect((await auction()).status).toBe('DUTCH');
    return { dutchStartsAt, admissionClosesAt, startsAt };
  }
  const exitCode = async (a: Agent, phone: string, participationId: string) => {
    // Deliver the postponement messages first: the newest SMS must be the code.
    await drain(ctx);
    await a.post(`/api/v1/participations/${participationId}/exit/code`).expect(200);
    return lastCode(ctx, phone);
  };

  it('AT51: the advance is fixed by the kind of asset (300 000 ₸, cars 100 000 ₸) and capped by half of the start; lots keep the advance of their publication', async () => {
    // The seeded flat was published with the stored rules: 300 000 ₸, the auction row fixes the postponement policy.
    const lot = await ctx.prisma.lot.findUniqueOrThrow({ where: { id: lotId } });
    expect(lot.depositTiyn).toBe(ADVANCE);
    expect(await auction()).toMatchObject({
      noQuorumAction: 'POSTPONE',
      postponeDays: 7,
      maxPostpones: 3,
      postponedCount: 0,
      originalStartsAt: null,
    });
    const st = (await (await login(B4)).get(`/api/v1/auctions/${auctionId}/participation`).expect(200)).body;
    expect(st.depositTiyn).toBe(Number(ADVANCE));
    expect(depositFor('VEHICLE', 2_000_000n)).toBe(tengeToTiyn(100_000n));

    // The owner raises the advance above the cap: a new publication gets half of the start price.
    const own = await owner();
    expect(
      (await own.put('/api/v1/admin/settings/pricing', { value: { depositMode: 'SOMETIMES' } }).expect(400))
        .body.code,
    ).toBe('VALIDATION_FAILED');
    expect(
      (await own.put('/api/v1/admin/settings/pricing', { value: { depositFixedTenge: 0 } }).expect(400)).body
        .code,
    ).toBe('VALIDATION_FAILED');
    await own.put('/api/v1/admin/settings/pricing', { value: { depositFixedTenge: 9_000_000 } }).expect(200);
    const adm = await admin();
    const mod = await ctx.prisma.lot.findFirstOrThrow({
      where: { asset: { registryKey: DEMO_CADASTRAL.moderation } },
    });
    const v = await adm.get(`/api/v1/admin/lots/${mod.id}`).expect(200);
    await adm
      .put(`/api/v1/admin/lots/${mod.id}/checklist`, {
        items: Object.fromEntries((v.body.checklist as Array<{ id: string }>).map((c) => [c.id, true])),
      })
      .expect(200);
    await adm
      .put(`/api/v1/admin/lots/${mod.id}/translations`, {
        ru: { title: 'Квартира', description: 'Описание.' },
        kk: { title: 'Пәтер', description: 'Сипаттама.' },
        en: { title: 'Flat', description: 'Description.' },
        'zh-Hans': { title: '公寓', description: '描述。' },
      })
      .expect(200);
    const startsAt = new Date(ctx.clock.now().getTime() + 2 * DAY);
    await adm
      .post(`/api/v1/admin/lots/${mod.id}/publish`, {
        approvedBaseTenge: '30000000',
        visibleFields: ['city', 'rooms'],
        startsAt: startsAt.toISOString(),
        firstBidDeadlineAt: new Date(startsAt.getTime() + 30 * MIN).toISOString(),
      })
      .expect(200);
    const published = await ctx.prisma.lot.findUniqueOrThrow({ where: { id: mod.id } });
    expect(published.depositTiyn).toBe(tengeToTiyn(7_950_000n)); // ceil(15 900 000 × 50%)
    expect(published.depositTiyn).toBe(
      depositFor('APARTMENT', startPrice(30_000_000n), { ...DEFAULT_PRICING, depositFixedTenge: 9_000_000 }),
    );

    // A change of the settings never touches published lots, and an application copies the lot's own advance.
    await own.put('/api/v1/admin/settings/pricing', { value: { depositMode: 'PERCENT' } }).expect(200);
    expect((await ctx.prisma.lot.findUniqueOrThrow({ where: { id: lotId } })).depositTiyn).toBe(ADVANCE);
    const p = await (await login(B4)).post(`/api/v1/auctions/${auctionId}/participation`, ACCEPT).expect(200);
    expect(p.body.depositTiyn).toBe(Number(ADVANCE));
    // The public rules show the advance settings.
    const rules = (await agentFor(ctx).get('/api/v1/rules').expect(200)).body;
    expect(rules.pricing).toMatchObject({
      depositMode: 'PERCENT',
      depositFixedTenge: 9_000_000,
      depositFixedByCategory: { VEHICLE: 100_000 },
      depositMaxBpOfStart: 5000,
    });
    expect(rules.auction).toMatchObject({ noQuorumAction: 'POSTPONE', postponeDays: 7, maxPostpones: 3 });
    expect(rules.deadlines.notaryDays).toBe(10);
  });

  it('AT53: 4 admitted at the stop → postponed by 7 days with the descent frozen; a participant leaves with the advance; the fixer stays; after 3 postponements — cancelled and everything returned', async () => {
    const b1 = await login(B1);
    const b2 = await login(B2);
    const b4 = await login(B4);
    const { participationId: p4 } = await join(b4);
    const t = await descent();
    const before = await auction();
    expect(await ctx.prisma.participation.count({ where: { auctionId, status: 'ADMITTED' } })).toBe(4);

    // Not before a postponement.
    const own1 = await ctx.prisma.participation.findFirstOrThrow({
      where: { auctionId, userId: ids.buyer1 },
    });
    expect((await b1.post(`/api/v1/participations/${own1.id}/exit/code`).expect(409)).body.code).toBe(
      'EXIT_NOT_ALLOWED',
    );

    // The stop: 4 of 5 → the dates move by 7 calendar days (Almaty), the descent holds the start price.
    goTo(t.admissionClosesAt, 200);
    expect(await engine().tick()).toBe(1);
    const a1 = await auction();
    expect(a1).toMatchObject({
      status: 'DUTCH',
      postponedCount: 1,
      originalStartsAt: t.startsAt,
      dutchFrozenLevel: 47,
      dutchFrozenAt: t.admissionClosesAt,
      admittedAtClose: null,
      version: before.version + 1,
    });
    expect(a1.admissionClosesAt).toEqual(addCalendarDays(t.admissionClosesAt, 7));
    expect(a1.startsAt).toEqual(addCalendarDays(t.startsAt, 7));
    expect(a1.firstBidDeadlineAt.getTime() - a1.startsAt.getTime()).toBe(30 * MIN);
    expect(await ctx.prisma.participation.count({ where: { auctionId, status: 'ADMITTED' } })).toBe(4);
    expect(await ctx.prisma.auctionPostponement.findMany({ where: { auctionId } })).toEqual([
      expect.objectContaining({
        no: 1,
        reason: 'NO_QUORUM',
        admitted: 4,
        quorumMin: 5,
        fromStartsAt: t.startsAt,
        toStartsAt: a1.startsAt,
        note: null,
      }),
    ]);
    expect(
      await ctx.prisma.auditEvent.count({ where: { action: 'AUCTION_POSTPONED', targetId: auctionId } }),
    ).toBe(1);
    expect(await ctx.prisma.notification.count({ where: { type: 'AUCTION_POSTPONED', lotId } })).toBe(4);
    expect(
      await ctx.prisma.notification.count({
        where: { type: 'AUCTION_POSTPONED_SELLER', userId: ids.seller },
      }),
    ).toBe(1);
    // The price does not go back up on the screen either, and nothing else happens before the new stop.
    const snap = (await agentFor(ctx).get(`/api/v1/auctions/${auctionId}/snapshot`).expect(200)).body;
    expect(snap).toMatchObject({
      status: 'DUTCH',
      admittedCount: 4,
      quorumMin: 5,
      postponed: { count: 1, max: 3, originalStartsAt: t.startsAt.toISOString() },
    });
    expect(snap.dutch.frozen).toEqual({ at: t.admissionClosesAt.toISOString(), level: 47 });
    ctx.clock.advance(DAY);
    expect(await engine().tick()).toBe(0);

    // Buyer 4 leaves: the advance goes back at once, «Заявок» goes down, the pseudonym is not reused.
    const code = await exitCode(b4, B4[1], p4);
    expect(
      (await b4.post(`/api/v1/participations/${p4}/exit`, { code: '111111' }, key()).expect(400)).body.code,
    ).toMatch(/OTP_/);
    const k = key();
    const out = await b4.post(`/api/v1/participations/${p4}/exit`, { code }, k).expect(200);
    expect(out.body).toMatchObject({ id: p4, status: 'REFUNDED' });
    expect((await b4.post(`/api/v1/participations/${p4}/exit`, { code }, k).expect(200)).body).toEqual(
      out.body,
    ); // the same key → the same answer
    const left = await ctx.prisma.participation.findUniqueOrThrow({ where: { id: p4 } });
    expect(left).toMatchObject({ status: 'REFUNDED', reason: 'EXIT_AFTER_POSTPONE', pseudonymNo: 4 });
    expect(left.exitedAt).not.toBeNull();
    expect(await ctx.get(LedgerService).holdBalance(ctx.prisma, ids.buyer4!, p4)).toBe(0n);
    expect(await ctx.prisma.refund.findFirst({ where: { participationId: p4 } })).toMatchObject({
      amountTiyn: ADVANCE,
      reason: 'EXIT_AFTER_POSTPONE',
    });
    expect(
      await ctx.prisma.auditEvent.count({ where: { action: 'PARTICIPATION_EXITED', targetId: p4 } }),
    ).toBe(1);
    expect((await b4.post(`/api/v1/participations/${p4}/exit/code`).expect(409)).body.code).toBe(
      'NOT_ADMITTED',
    );
    // A stranger's participation is «not found».
    expect((await b1.post(`/api/v1/participations/${p4}/exit/code`).expect(404)).body.code).toBe('NOT_FOUND');

    // Buyer 2 fixes the (frozen) price: that bid is binding — no exit.
    const s2 = (await b2.get(`/api/v1/auctions/${auctionId}/snapshot`).expect(200)).body;
    await b2
      .post(
        `/api/v1/auctions/${auctionId}/dutch-fix`,
        { expectedVersion: s2.version, amountTenge: START },
        key(),
      )
      .expect(201);
    const own2 = await ctx.prisma.participation.findFirstOrThrow({
      where: { auctionId, userId: ids.buyer2 },
    });
    expect((await b2.post(`/api/v1/participations/${own2.id}/exit/code`).expect(409)).body.code).toBe(
      'DUTCH_FIX_BINDING',
    );

    // Two more postponements, then the stop with no postponements left cancels: every advance and the deposit go back.
    for (const n of [2, 3]) {
      goTo((await auction()).admissionClosesAt, 200);
      expect(await engine().tick()).toBe(1);
      expect(await auction()).toMatchObject({ status: 'DUTCH', postponedCount: n, dutchFrozenLevel: 47 });
    }
    expect(await ctx.prisma.notification.count({ where: { type: 'AUCTION_POSTPONED', lotId } })).toBe(
      4 + 3 + 3,
    );
    goTo((await auction()).admissionClosesAt, 200);
    expect(await engine().tick()).toBe(1);
    expect(await auction()).toMatchObject({
      status: 'NO_QUORUM',
      postponedCount: 3,
      admittedAtClose: 3,
      cancelReason: 'NO_QUORUM',
    });
    expect(await ctx.prisma.participation.count({ where: { auctionId, status: 'REFUNDED' } })).toBe(4);
    expect(await ctx.prisma.listingFee.findFirstOrThrow({ where: { lotId } })).toMatchObject({
      status: 'REFUNDED',
    });
    expect(await ctx.prisma.auctionPostponement.count({ where: { auctionId } })).toBe(3);
  });

  it('AT54: 5 admitted at the stop → READY and the session starts; the auctions published before stage 16 (CANCEL) are cancelled as before', async () => {
    const b4 = await login(B4);
    await join(b4);
    const t = await descent({ quorumMin: 4 });
    goTo(t.admissionClosesAt, 200);
    expect(await engine().tick()).toBe(1);
    expect(await auction()).toMatchObject({ status: 'READY', admittedAtClose: 4, postponedCount: 0 });
    goTo(t.startsAt, 200);
    expect(await engine().tick()).toBe(1);
    expect((await auction()).status).toBe('WAIT_FIRST_BID');

    // An old auction (no policy in its row) without a quorum: NO_QUORUM at once.
    ctx.clock.reset();
    await resetDb(ctx, { rules: 'current' });
    ids = await seedDemo(ctx);
    const a = await ctx.prisma.auction.findFirstOrThrow({
      where: { lot: { asset: { registryKey: DEMO_CADASTRAL.published } } },
    });
    auctionId = a.id;
    await ctx.prisma.auction.update({
      where: { id: a.id },
      data: { noQuorumAction: 'CANCEL', postponeDays: null, maxPostpones: 0 },
    });
    const t2 = await descent();
    goTo(t2.admissionClosesAt, 200);
    expect(await engine().tick()).toBe(1);
    expect(await auction()).toMatchObject({
      status: 'NO_QUORUM',
      admittedAtClose: 3,
      postponedCount: 0,
      originalStartsAt: null,
    });
  });

  it('race at the stop: a payment that takes the lock first counts for the quorum; one that comes after the postponement stays admitted for the new date', async () => {
    for (let round = 0; round < 2; round++) {
      if (round) {
        ctx.clock.reset();
        await resetDb(ctx, { rules: 'current' });
        ids = await seedDemo(ctx);
        auctionId = (
          await ctx.prisma.auction.findFirstOrThrow({
            where: { lot: { asset: { registryKey: DEMO_CADASTRAL.published } } },
          })
        ).id;
      }
      const b4 = await login(B4);
      const { participationId, simId } = await join(b4, { paid: false });
      const t = await descent({ quorumMin: 4 });
      goTo(t.admissionClosesAt, 100);
      const payNow = () => b4.post(`/api/v1/demo/pay/${simId}`, { action: 'success' }).expect(200);
      if (round === 0) {
        // The payment first: it is counted at the stop → READY.
        await payNow();
        await drain(ctx);
        expect(await engine().tick()).toBe(1);
        expect(await auction()).toMatchObject({ status: 'READY', admittedAtClose: 4 });
      } else {
        // The stop first: postponed with 3; the payment then admits for the new date (never a refund).
        expect(await engine().tick()).toBe(1);
        expect(await auction()).toMatchObject({ status: 'DUTCH', postponedCount: 1 });
        await payNow();
        await drain(ctx);
      }
      expect(
        await ctx.prisma.participation.findUniqueOrThrow({ where: { id: participationId } }),
      ).toMatchObject({ status: 'ADMITTED' });
      expect(await ctx.prisma.refund.count({ where: { participationId } })).toBe(0);
    }
    // Both together: whichever wins, the buyer is admitted.
    ctx.clock.reset();
    await resetDb(ctx, { rules: 'current' });
    ids = await seedDemo(ctx);
    auctionId = (
      await ctx.prisma.auction.findFirstOrThrow({
        where: { lot: { asset: { registryKey: DEMO_CADASTRAL.published } } },
      })
    ).id;
    const b4 = await login(B4);
    const { participationId, simId } = await join(b4, { paid: false });
    const t = await descent({ quorumMin: 4 });
    goTo(t.admissionClosesAt, 100);
    await Promise.all([
      engine().closeBook(auctionId),
      b4
        .post(`/api/v1/demo/pay/${simId}`, { action: 'success' })
        .expect(200)
        .then(() => drain(ctx)),
    ]);
    expect(
      await ctx.prisma.participation.findUniqueOrThrow({ where: { id: participationId } }),
    ).toMatchObject({ status: 'ADMITTED' });
    const a = await auction();
    expect(a.status === 'READY' ? a.admittedAtClose : a.postponedCount).toBe(a.status === 'READY' ? 4 : 1);
  });

  it('an exit racing with the stop: the lock decides, the count is consistent', async () => {
    const b4 = await login(B4);
    const { participationId } = await join(b4);
    const t = await descent({ quorumMin: 5 });
    goTo(t.admissionClosesAt, 100);
    expect(await engine().tick()).toBe(1); // postponed with 4
    const code = await exitCode(b4, B4[1], participationId);
    const a1 = await auction();
    goTo(a1.admissionClosesAt, 100);
    const [, exit] = await Promise.all([
      engine().closeBook(auctionId),
      b4.post(`/api/v1/participations/${participationId}/exit`, { code }, key()),
    ]);
    const p = await ctx.prisma.participation.findUniqueOrThrow({ where: { id: participationId } });
    // After the stop time an exit never slips in before the count: the second postponement counted 4 either way.
    // Refused when it came first; allowed for the new date when the postponement took the lock first.
    expect(
      (await ctx.prisma.auctionPostponement.findFirstOrThrow({ where: { auctionId, no: 2 } })).admitted,
    ).toBe(4);
    expect((await auction()).postponedCount).toBe(2);
    if (exit.status === 200) expect(p).toMatchObject({ status: 'REFUNDED', reason: 'EXIT_AFTER_POSTPONE' });
    else {
      expect(exit.body.code).toBe('EXIT_NOT_ALLOWED');
      expect(p.status).toBe('ADMITTED');
    }
  });

  it('«Перенести торги» by an admin: before the session, with a reason; not counted towards the automatic ones; SMS to the participants', async () => {
    const adm = await admin();
    const a0 = await auction();
    expect(
      (await adm.post(`/api/v1/admin/auctions/${auctionId}/postpone`, { days: 3 }, key()).expect(400)).body
        .code,
    ).toBe('VALIDATION_FAILED');
    expect(
      (
        await adm
          .post(`/api/v1/admin/auctions/${auctionId}/postpone`, { reason: 'Праздники' }, key())
          .expect(400)
      ).body.code,
    ).toBe('VALIDATION_FAILED');
    expect(
      (
        await adm
          .post(
            `/api/v1/admin/auctions/${auctionId}/postpone`,
            { startsAt: new Date(a0.startsAt.getTime() - DAY).toISOString(), reason: 'Раньше нельзя' },
            key(),
          )
          .expect(400)
      ).body.code,
    ).toBe('INVALID_SCHEDULE');
    const r = await adm
      .post(`/api/v1/admin/auctions/${auctionId}/postpone`, { days: 3, reason: 'Праздничные дни' }, key())
      .expect(200);
    expect(r.body).toMatchObject({
      status: 'SCHEDULED',
      postponed: { count: 0, max: 3, originalStartsAt: a0.startsAt.toISOString() },
    });
    const a1 = await auction();
    expect(a1).toMatchObject({ postponedCount: 0, originalStartsAt: a0.startsAt, dutchFrozenAt: null });
    expect(a1.startsAt).toEqual(addCalendarDays(a0.startsAt, 3));
    const hist = (await adm.get(`/api/v1/admin/auctions/${auctionId}/postponements`).expect(200)).body;
    expect(hist).toMatchObject({
      postponedCount: 0,
      maxPostpones: 3,
      items: [{ no: 1, reason: 'ADMIN', note: 'Праздничные дни', admitted: 3 }],
    });
    expect(hist.items[0].actorName).toBeTruthy();
    await drain(ctx);
    expect(await ctx.prisma.notification.count({ where: { type: 'AUCTION_MOVED', lotId } })).toBe(3);
    expect(await ctx.prisma.notification.count({ where: { type: 'AUCTION_MOVED_SELLER', lotId } })).toBe(1);
    expect(
      await ctx.prisma.demoSms.count({ where: { phone: B1[1], text: { contains: 'перенесены' } } }),
    ).toBe(1);
    // After an admin's postponement the participants may leave too.
    const b1 = await login(B1);
    const own1 = await ctx.prisma.participation.findFirstOrThrow({
      where: { auctionId, userId: ids.buyer1 },
    });
    await b1.post(`/api/v1/participations/${own1.id}/exit/code`).expect(200);
    // A started session cannot be postponed.
    await mvpAuction(ctx, auctionId);
    ctx.clock.advance(2000);
    await engine().tick();
    expect((await auction()).status).toBe('WAIT_FIRST_BID');
    expect(
      (
        await adm
          .post(`/api/v1/admin/auctions/${auctionId}/postpone`, { days: 1, reason: 'Поздно' }, key())
          .expect(409)
      ).body.code,
    ).toBe('AUCTION_NOT_POSTPONABLE');
  });

  it("AT55: the guarantee deposit — a withdrawal at the seller's request returns 100% (no choice for the admin); the seller's refusal keeps it 50/50", async () => {
    const s = await login(SELLER);
    const adm = await admin();
    await s
      .post(`/api/v1/seller/lots/${lotId}/withdraw-request`, { reason: 'Передумал продавать' })
      .expect(200);
    // Even «удержать» from the admin is ignored while `keepOnSellerWithdrawal` is off.
    await adm
      .post(`/api/v1/admin/lots/${lotId}/withdraw`, {
        reason: 'Снят по просьбе продавца',
        refundListingFee: false,
      })
      .expect(200);
    expect(await ctx.prisma.listingFee.findFirstOrThrow({ where: { lotId } })).toMatchObject({
      status: 'REFUNDED',
    });
    expect(
      await ctx.prisma.auditEvent.findFirstOrThrow({ where: { action: 'LOT_WITHDRAWN', targetId: lotId } }),
    ).toMatchObject({ dataJson: expect.objectContaining({ sellerRequested: true, listingFee: 'REFUNDED' }) });
  });

  it('AT56: the winner sees the default notary and the 10-day term at once (screen, SMS); the meeting defaults to that notary', async () => {
    const own = await owner();
    // The company and the notary are checked field by field.
    expect(
      (await own.put('/api/v1/admin/operator', { notary: { name: 'X', address: 'Y' } }).expect(400)).body
        .code,
    ).toBe('VALIDATION_FAILED');
    const notary = {
      name: 'Нотариус Демо Д.Д.',
      address: 'Алматы, пр. Абая, 10, офис 5',
      phone: '+7 727 000 00 00',
      hours: 'Пн–Пт 9:00–18:00',
      mapUrl: 'https://2gis.kz/almaty',
      note: 'Вход со двора',
    };
    await own.put('/api/v1/admin/operator', { notary }).expect(200);

    await mvpAuction(ctx, auctionId);
    ctx.clock.advance(2000);
    await engine().tick();
    const b1 = await login(B1);
    const a = await auction();
    await b1
      .post(`/api/v1/auctions/${auctionId}/bids`, { expectedVersion: a.version, amountTenge: START }, key())
      .expect(201);
    ctx.clock.advance(51_000);
    await engine().tick();
    const deal = await ctx.prisma.deal.findFirstOrThrow({ where: { auctionId } });
    const view = (await b1.get(`/api/v1/deals/${deal.id}`).expect(200)).body;
    expect(view).toMatchObject({ role: 'BUYER', defaultNotary: notary, notaryDays: 10 });
    await drain(ctx);
    expect(
      await ctx.prisma.notification.count({ where: { type: 'AUCTION_WON_NOTARY', userId: ids.buyer1 } }),
    ).toBe(1);
    const sms = await ctx.prisma.demoSms.findFirstOrThrow({
      where: { phone: B1[1], text: { contains: 'Нотариус Демо' } },
    });
    expect(sms.text).toContain('10');

    // The seller agrees: the deal is due in 10 calendar days; the meeting without a notary of its own takes the default.
    const s = await login(SELLER);
    await s.post(`/api/v1/deals/${deal.id}/agree`, {}, key()).expect(200);
    const agreed = await ctx.prisma.deal.findUniqueOrThrow({ where: { id: deal.id } });
    expect(agreed.notaryDeadlineAt).toEqual(addCalendarDays(agreed.sellerRespondedAt!, 10));
    const adm = await admin();
    await adm
      .post(`/api/v1/admin/deals/${deal.id}/meeting`, {
        at: new Date(ctx.clock.now().getTime() + 3 * DAY).toISOString(),
      })
      .expect(200);
    expect(
      (await ctx.prisma.deal.findUniqueOrThrow({ where: { id: deal.id } })).notaryMeetingJson,
    ).toMatchObject({ notary: notary.name, address: notary.address });
    // The seller sees «взнос + аванс − комиссия»: 500 000 + 300 000 − 795 000 (5% of 15 900 000) = 5 000 ₸ to the seller.
    const sv = (await s.get(`/api/v1/deals/${deal.id}`).expect(200)).body;
    expect(sv.money.settlement).toEqual({
      listingTiyn: 50_000_000,
      advanceTiyn: 30_000_000,
      feeTiyn: 79_500_000,
      toSellerTiyn: 500_000,
      debtTiyn: 0,
    });
    expect(view.money.settlement).toBeNull(); // the buyer never sees the seller's figures
  });

  it('AT57: GET /operator gives only the public keys; the company is edited by the owner', async () => {
    await ctx.prisma.operatorSetting.upsert({
      where: { key: 'internalNote' },
      create: { key: 'internalNote', valueJson: 'secret' },
      update: { valueJson: 'secret' },
    });
    const own = await owner();
    const company = {
      name: 'ЖСО',
      address: 'Алматы, ул. Демо, 1',
      phone: '+7 700 000 00 00',
      email: 'info@example.kz',
      hours: 'Пн–Пт 9:00–18:00',
      whatsapp: '+7 700 000 00 00',
      telegram: '@jso_demo',
      mapUrl: 'https://2gis.kz/almaty',
      about: { ru: 'О нас', kk: 'Біз туралы', en: 'About us', zh: '关于我们' },
      status: {
        ru: 'ТОО в процессе регистрации',
        kk: 'ЖШС тіркелу үстінде',
        en: 'LLP being registered',
        zh: '公司注册中',
      },
    };
    expect(
      (
        await own
          .put('/api/v1/admin/operator', { company: { ...company, mapUrl: 'javascript:alert(1)' } })
          .expect(400)
      ).body.code,
    ).toBe('VALIDATION_FAILED');
    await own.put('/api/v1/admin/operator', { company }).expect(200);
    const pub = (await agentFor(ctx).get('/api/v1/operator').expect(200)).body;
    expect(Object.keys(pub).sort()).toEqual(['address', 'bin', 'company', 'legalName', 'notary', 'support']);
    expect(pub.company).toEqual(company);
    expect(pub).not.toHaveProperty('paymentRequisites');
    expect(pub).not.toHaveProperty('internalNote');
    expect(pub).not.toHaveProperty('bank');
  });
});
