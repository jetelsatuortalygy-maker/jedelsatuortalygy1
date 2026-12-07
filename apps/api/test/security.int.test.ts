import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { adminLogin, agentFor, drain, flushRedis, lastCode, loginAs, resetDb, seedDemo, createTestApp, type Agent, type TestCtx } from './helpers';
import { DEMO_CADASTRAL } from '../src/seed/demo-lots';
import { AuctionEngine } from '../src/modules/auctions/auction.engine';
import { DealService } from '../src/modules/deals/deal.service';
import { LedgerService } from '../src/modules/ledger/ledger.service';
import { SanctionsService } from '../src/modules/sanctions/sanctions.service';
import { SanctionsAdminService } from '../src/modules/security/sanctions-admin.service';
import { CryptoService } from '../src/common/crypto/crypto.service';

const START = 15_900_000;
const SECOND = 16_377_000;
const THIRD = 16_868_310;
const DEPOSIT = 159_000_000; // tiyn
const FEE = 84_341_600;
/** The seller's entry fee of the published flat counts towards the fee (docs/08 §2.3). */
const LFEE = 50_000_000;
const NET = DEPOSIT - (FEE - LFEE); // 1 246 584 ₸
/** The seller's other flat (in moderation) keeps its entry fee frozen throughout. */
const MOD = 50_000_000n;
const HOUR = 3_600_000;
const CARD = '4400430000000007'; // passes the Luhn check

const IBAN = 'KZ86125KZT5004100100';

const SELLER = ['880808400000', '+77000000010'] as const;
const B1 = ['930909300005', '+77000000021'] as const;
const B2 = ['000101500001', '+77000000022'] as const;
const B3 = ['890101300012', '+77000000023'] as const;
const BANNED_IIN = '800101300958';

describe('stage 7: security, payouts, disputes, sanctions', () => {
  let ctx: TestCtx;
  let ids: Record<string, string>;
  let auctionId: string;
  let lotId: string;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => ctx.close());
  beforeEach(async () => {
    ctx.clock.reset();
    await resetDb(ctx);
    await flushRedis(ctx);
    ctx.get(SanctionsService).invalidateIpCache();
    ids = await seedDemo(ctx);
    const a = await ctx.prisma.auction.findFirstOrThrow({ where: { lot: { asset: { registryKey: DEMO_CADASTRAL.published } } } });
    auctionId = a.id;
    lotId = a.lotId;
    const startsAt = new Date(ctx.clock.now().getTime() + 1000);
    await ctx.prisma.auction.update({ where: { id: auctionId }, data: { startsAt, firstBidDeadlineAt: new Date(startsAt.getTime() + 30 * 60_000) } });
  });

  const ledger = () => ctx.get(LedgerService);
  const key = () => ({ 'Idempotency-Key': randomUUID() });
  /** Signs in from the device the account already knows (no «new device» block) after the SMS resend interval. */
  const login = (who: readonly [string, string], fingerprint = 'fp-test-device-1') => {
    ctx.clock.advance(61_000);
    return loginAs(ctx, who[0], who[1], fingerprint);
  };
  const admin1 = () => adminLogin(ctx, '850515400002');
  const admin2 = () => adminLogin(ctx, '920303300009');
  const balances = (userKey: string) => ledger().userBalances(ids[userKey]!);
  const user = (userKey: string) => ctx.prisma.user.findUniqueOrThrow({ where: { id: ids[userKey] } });
  const reconciled = async () => {
    await drain(ctx);
    expect((await ledger().reconcile()).ok).toBe(true);
  };
  /** A fresh SMS code for the next confirmation (codes to one phone are at least a minute apart). */
  const code = async (a: Agent, url: string, phone: string, body: unknown = {}) => {
    ctx.clock.advance(61_000);
    await a.post(url, body).expect(200);
    return lastCode(ctx, phone);
  };

  async function finishAuction(): Promise<string> {
    const engine = ctx.get(AuctionEngine);
    ctx.clock.advance(1500);
    await engine.tick();
    const bid = async (who: readonly [string, string], amountTenge: number) => {
      const a = await loginAs(ctx, who[0], who[1]);
      const v = (await ctx.prisma.auction.findUniqueOrThrow({ where: { id: auctionId } })).version;
      await a.post(`/api/v1/auctions/${auctionId}/bids`, { expectedVersion: v, amountTenge }, key()).expect(201);
    };
    await bid(B1, START);
    await bid(B2, SECOND);
    await bid(B3, THIRD);
    ctx.clock.advance(50_001);
    expect(await engine.tick()).toBe(1);
    await drain(ctx);
    return (await ctx.prisma.deal.findFirstOrThrow({ where: { auctionId } })).id;
  }

  /** The whole main example up to the completed deal: the seller has 746 584 ₸ available. */
  async function completedDeal(): Promise<{ dealId: string; seller: Agent }> {
    const dealId = await finishAuction();
    const seller = await login(SELLER);
    await seller.post(`/api/v1/deals/${dealId}/agree`, {}, key()).expect(200);
    const adm = await admin1();
    await adm.post(`/api/v1/admin/deals/${dealId}/signed`, {}, key()).expect(200);
    const buyer = await login(B3);
    await seller.post(`/api/v1/deals/${dealId}/confirm`, {}, key()).expect(200);
    await buyer.post(`/api/v1/deals/${dealId}/confirm`, {}, key()).expect(200);
    await adm.post(`/api/v1/admin/deals/${dealId}/complete`, { paymentChecked: true, documentsChecked: true }, key()).expect(200);
    await drain(ctx);
    expect(await balances('seller')).toEqual({ availableTiyn: BigInt(NET), frozenTiyn: MOD });
    return { dealId, seller };
  }

  async function addRequisites(a: Agent, phone: string, type: 'CARD' | 'IBAN' = 'CARD', value = CARD) {
    const c = await code(a, '/api/v1/me/requisites/code', phone);
    return a.post('/api/v1/me/requisites', { type, value, code: c }).expect(200);
  }

  async function requestPayout(a: Agent, phone: string, amountTiyn: number) {
    const c = await code(a, '/api/v1/me/payouts/code', phone, { amountTiyn: String(amountTiyn) });
    return a.post('/api/v1/me/payouts', { amountTiyn: String(amountTiyn), code: c }, key());
  }

  it('requisites: an SMS code is required, the holder is the account owner, any change closes withdrawals for 24 hours', async () => {
    const { seller } = await completedDeal();
    expect((await seller.get('/api/v1/me/requisites').expect(200)).body).toMatchObject({ requisites: null, blockedUntil: null });
    // No requisites → no withdrawal, not even a code.
    expect((await seller.post('/api/v1/me/payouts/code', { amountTiyn: String(NET) }).expect(409)).body.code).toBe('REQUISITES_REQUIRED');

    // Wrong code, broken card number.
    await code(seller, '/api/v1/me/requisites/code', SELLER[1]);
    expect((await seller.post('/api/v1/me/requisites', { type: 'CARD', value: CARD, code: '111111' }).expect(400)).body.code).toBe('OTP_INVALID');
    expect((await seller.post('/api/v1/me/requisites', { type: 'CARD', value: '4400430000000003', code: '111111' }).expect(400)).body.code).toBe('REQUISITES_INVALID');
    expect(await ctx.prisma.payoutRequisite.count()).toBe(0);

    const t0 = ctx.clock.now().getTime();
    const r = await addRequisites(seller, SELLER[1]);
    expect(r.body).toMatchObject({ type: 'CARD', masked: '4400 43** **** 0007' });
    const row = await ctx.prisma.payoutRequisite.findFirstOrThrow({ where: { userId: ids.seller } });
    expect(row.holderName).toBe((await ctx.prisma.personProfile.findUniqueOrThrow({ where: { userId: ids.seller } })).fullName);
    // The number is stored encrypted, never in clear.
    expect(Buffer.from(row.valueEnc).toString('latin1')).not.toContain(CARD);
    expect(ctx.get(CryptoService).decrypt(row.valueEnc)).toBe(CARD);
    const u = await user('seller');
    expect(u.payoutBlockedReason).toBe('REQUISITES_CHANGED');
    expect(u.payoutBlockedUntil!.getTime() - t0).toBeGreaterThanOrEqual(24 * HOUR);
    expect(await ctx.prisma.notification.count({ where: { userId: ids.seller, type: 'REQUISITES_CHANGED' } })).toBe(1);
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'REQUISITES_ADDED', targetId: ids.seller } })).toBe(1);

    // Within 24 hours a withdrawal is refused (the roadmap's own test) — and no code is sent for it.
    expect((await seller.post('/api/v1/me/payouts/code', { amountTiyn: String(NET) }).expect(409)).body).toMatchObject({ code: 'PAYOUT_COOLDOWN', details: { reason: 'REQUISITES_CHANGED' } });
    ctx.clock.advance(23 * HOUR);
    expect((await seller.post('/api/v1/me/payouts/code', { amountTiyn: String(NET) }).expect(409)).body.code).toBe('PAYOUT_COOLDOWN');
    ctx.clock.advance(HOUR + 60_000);
    const seller2 = await login(SELLER);
    expect((await requestPayout(seller2, SELLER[1], NET)).status).toBe(200);

    // Replacing the requisites starts the 24 hours again and keeps one active record.
    await addRequisites(seller2, SELLER[1], 'IBAN', IBAN);
    expect(await ctx.prisma.payoutRequisite.count({ where: { userId: ids.seller, status: 'ACTIVE' } })).toBe(1);
    expect(await ctx.prisma.payoutRequisite.count({ where: { userId: ids.seller, status: 'REPLACED' } })).toBe(1);
    expect((await seller2.get('/api/v1/me/requisites').expect(200)).body).toMatchObject({ requisites: { type: 'IBAN' }, blockedReason: 'REQUISITES_CHANGED' });
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'REQUISITES_CHANGED', targetId: ids.seller } })).toBe(1);
    // The database itself keeps one active record per user.
    await expect(ctx.prisma.payoutRequisite.create({ data: { userId: ids.seller!, type: 'CARD', masked: 'x', valueEnc: Buffer.from('x'), holderName: 'x' } })).rejects.toThrow();
  });

  it('withdrawal: SMS code with the amount → frozen → two different admins → the bank; the same admin cannot approve their own request', async () => {
    const { seller } = await completedDeal();
    await addRequisites(seller, SELLER[1]);
    ctx.clock.advance(24 * HOUR + 60_000);
    const s = await login(SELLER);

    // The code is bound to the amount: a code for one amount does not confirm another.
    const c = await code(s, '/api/v1/me/payouts/code', SELLER[1], { amountTiyn: String(NET) });
    const sms = await ctx.prisma.demoSms.findFirstOrThrow({ where: { phone: SELLER[1] }, orderBy: { createdAt: 'desc' } });
    expect(sms.text).toMatch(/1\s246\s584/);
    expect((await s.post('/api/v1/me/payouts', { amountTiyn: String(NET - 100_00), code: c }, key()).expect(400)).body.code).toMatch(/OTP_/);
    expect((await s.post('/api/v1/me/payouts', { amountTiyn: String(NET + 50), code: c }, key()).expect(400)).body.code).toBe('VALIDATION_FAILED');
    expect((await s.post('/api/v1/me/payouts/code', { amountTiyn: String(NET + 100_00) }).expect(409)).body.code).toBe('PAYOUT_INSUFFICIENT_FUNDS');

    const k = key();
    const body = { amountTiyn: String(NET), code: c };
    const p = await s.post('/api/v1/me/payouts', body, k).expect(200);
    expect(p.body).toMatchObject({ status: 'AWAITING_APPROVAL', amountTiyn: NET });
    // The same request again returns the same payout; the money is frozen once.
    expect((await s.post('/api/v1/me/payouts', body, k).expect(200)).body.id).toBe(p.body.id);
    expect(await ctx.prisma.payout.count()).toBe(1);
    const payoutId = p.body.id as string;
    expect(await balances('seller')).toEqual({ availableTiyn: 0n, frozenTiyn: BigInt(NET) + MOD });
    const holds = (await s.get('/api/v1/me/wallet').expect(200)).body.holds;
    expect(holds).toHaveLength(2);
    expect(holds).toEqual(expect.arrayContaining([expect.objectContaining({ holdRef: payoutId, kind: 'PAYOUT', amountTiyn: NET }), expect.objectContaining({ kind: 'LISTING_FEE', amountTiyn: Number(MOD) })]));
    // Nothing left to ask for a second time.
    expect((await s.post('/api/v1/me/payouts/code', { amountTiyn: '10000' }).expect(409)).body.code).toBe('PAYOUT_INSUFFICIENT_FUNDS');
    // A stranger cannot cancel or see it.
    const stranger = await login(B1);
    await stranger.del(`/api/v1/me/payouts/${payoutId}`).expect(404);
    expect((await stranger.get('/api/v1/me/payouts').expect(200)).body).toEqual([]);
    await stranger.get('/api/v1/admin/payouts').expect(401);

    // Admin 1 asks; admin 1 cannot approve; nothing has gone to the bank.
    const a1 = await admin1();
    const a2 = await admin2();
    const list = (await a1.get('/api/v1/admin/payouts?status=AWAITING_APPROVAL').expect(200)).body;
    expect(list).toEqual([expect.objectContaining({ id: payoutId, amountTiyn: NET, requisites: expect.objectContaining({ masked: '4400 43** **** 0007' }), approval: null })]);
    expect(JSON.stringify(list)).not.toContain(CARD);
    expect((await a1.post(`/api/v1/admin/payouts/${payoutId}/approve`, {}, key()).expect(400)).body.code).toBe('VALIDATION_FAILED'); // a reason is mandatory
    const ap = await a1.post(`/api/v1/admin/payouts/${payoutId}/approve`, { reason: 'Сделка завершена, реквизиты проверены' }, key()).expect(200);
    expect((await a1.post(`/api/v1/admin/payouts/${payoutId}/approve`, { reason: 'ещё раз' }, key()).expect(409)).body.code).toBe('APPROVAL_ALREADY_REQUESTED');
    expect((await a1.post(`/api/v1/admin/approvals/${ap.body.approvalId}/decide`, { approve: true }, key()).expect(403)).body.code).toBe('APPROVAL_SAME_ADMIN');
    await drain(ctx);
    expect((await ctx.prisma.payout.findUniqueOrThrow({ where: { id: payoutId } })).status).toBe('AWAITING_APPROVAL');
    expect(await ctx.prisma.journalEntry.count({ where: { type: 'PAYOUT' } })).toBe(0);
    expect((await a2.get('/api/v1/admin/approvals').expect(200)).body).toEqual([expect.objectContaining({ id: ap.body.approvalId, actionType: 'PAYOUT', requestedBy: ids.admin1 })]);
    // The database refuses «approved by the one who asked» as well.
    await expect(ctx.prisma.approval.update({ where: { id: ap.body.approvalId }, data: { status: 'APPROVED', approvedBy: ids.admin1 } })).rejects.toThrow();
    // …and a payout cannot be marked as approved without an approval.
    await expect(ctx.prisma.payout.update({ where: { id: payoutId }, data: { status: 'APPROVED' } })).rejects.toThrow(/payouts_approved_chk/);

    // Admin 2 approves: the payout goes to the bank after the commit, many clicks send it once.
    const dk = key();
    const d = await a2.post(`/api/v1/admin/approvals/${ap.body.approvalId}/decide`, { approve: true }, dk).expect(200);
    expect(d.body).toMatchObject({ status: 'APPROVED', actionType: 'PAYOUT', payoutStatus: 'APPROVED' });
    await a2.post(`/api/v1/admin/approvals/${ap.body.approvalId}/decide`, { approve: true }, dk).expect(200);
    expect((await a2.post(`/api/v1/admin/approvals/${ap.body.approvalId}/decide`, { approve: true }, key()).expect(409)).body.code).toBe('APPROVAL_NOT_PENDING');
    // Too late to cancel.
    expect((await s.del(`/api/v1/me/payouts/${payoutId}`).expect(409)).body.code).toBe('PAYOUT_WRONG_STATE');
    await drain(ctx);
    const sent = await ctx.prisma.payout.findUniqueOrThrow({ where: { id: payoutId } });
    expect(sent).toMatchObject({ status: 'SENT', approvalId: ap.body.approvalId });
    expect(sent.providerPayoutId).toBeTruthy();
    expect(await balances('seller')).toEqual({ availableTiyn: 0n, frozenTiyn: MOD });
    const entry = await ctx.prisma.journalEntry.findFirstOrThrow({ where: { type: 'PAYOUT', refId: payoutId } });
    expect(entry).toMatchObject({ createdBy: ids.admin1, approvedBy: ids.admin2 });
    expect(await ctx.prisma.journalEntry.count({ where: { type: 'PAYOUT' } })).toBe(1);
    expect(await ctx.prisma.notification.count({ where: { userId: ids.seller, type: 'PAYOUT_SENT' } })).toBe(1);
    expect((await s.get('/api/v1/me/payouts').expect(200)).body).toEqual([expect.objectContaining({ id: payoutId, status: 'SENT', masked: '4400 43** **** 0007' })]);
    const actions = (await ctx.prisma.auditEvent.findMany({ where: { targetType: 'payout', targetId: payoutId }, orderBy: { at: 'asc' } })).map((e) => e.action);
    expect(actions).toEqual(['PAYOUT_REQUESTED', 'PAYOUT_APPROVED', 'PAYOUT_SENT']);
    await reconciled();
  });

  it('withdrawal outcomes: the owner cancels, an admin refuses, the second admin rejects, the bank declines — the money always returns to «доступно» exactly once', async () => {
    const { seller } = await completedDeal();
    await addRequisites(seller, SELLER[1]);
    ctx.clock.advance(24 * HOUR + 60_000);
    const s = await login(SELLER);
    const a1 = await admin1();
    const a2 = await admin2();
    const available = async () => (await balances('seller')).availableTiyn;

    // 1. The owner changes their mind.
    let id = (await requestPayout(s, SELLER[1], 100_000_00)).body.id as string;
    expect(await available()).toBe(BigInt(NET - 100_000_00));
    expect((await s.del(`/api/v1/me/payouts/${id}`).expect(200)).body.status).toBe('CANCELLED');
    await s.del(`/api/v1/me/payouts/${id}`).expect(200);
    expect(await available()).toBe(BigInt(NET));

    // 2. One admin refuses with a reason (no money leaves, so one admin is enough); a pending request is closed.
    id = (await requestPayout(s, SELLER[1], 100_000_00)).body.id as string;
    const ap0 = await a1.post(`/api/v1/admin/payouts/${id}/approve`, { reason: 'к выплате' }, key()).expect(200);
    expect((await a2.post(`/api/v1/admin/payouts/${id}/reject`, { reason: 'Реквизиты вызывают сомнения' }, key()).expect(200)).body.status).toBe('REJECTED');
    expect((await ctx.prisma.approval.findUniqueOrThrow({ where: { id: ap0.body.approvalId } })).status).toBe('CANCELLED');
    expect((await a2.post(`/api/v1/admin/approvals/${ap0.body.approvalId}/decide`, { approve: true }, key()).expect(409)).body.code).toBe('APPROVAL_NOT_PENDING');
    expect(await available()).toBe(BigInt(NET));
    expect((await s.get('/api/v1/me/payouts').expect(200)).body[0]).toMatchObject({ status: 'REJECTED', closeReason: 'Реквизиты вызывают сомнения' });

    // 3. The second admin rejects the request of the first.
    id = (await requestPayout(s, SELLER[1], 100_000_00)).body.id as string;
    const ap1 = await a1.post(`/api/v1/admin/payouts/${id}/approve`, { reason: 'к выплате' }, key()).expect(200);
    expect((await a2.post(`/api/v1/admin/approvals/${ap1.body.approvalId}/decide`, { approve: false, note: 'Нужна проверка' }, key()).expect(200)).body).toMatchObject({ status: 'REJECTED', payoutStatus: 'REJECTED' });
    expect(await available()).toBe(BigInt(NET));

    // 4. The bank declines (the simulator refuses amounts ending in 13 ₸).
    id = (await requestPayout(s, SELLER[1], 100_013_00)).body.id as string;
    const ap2 = await a1.post(`/api/v1/admin/payouts/${id}/approve`, { reason: 'к выплате' }, key()).expect(200);
    await a2.post(`/api/v1/admin/approvals/${ap2.body.approvalId}/decide`, { approve: true }, key()).expect(200);
    await drain(ctx);
    expect((await ctx.prisma.payout.findUniqueOrThrow({ where: { id } })).status).toBe('FAILED');
    expect(await available()).toBe(BigInt(NET));
    expect(await ctx.prisma.notification.count({ where: { userId: ids.seller, type: 'PAYOUT_FAILED' } })).toBe(1);

    expect(await ctx.prisma.journalEntry.count({ where: { type: 'PAYOUT_HOLD' } })).toBe(4);
    expect(await ctx.prisma.journalEntry.count({ where: { type: 'PAYOUT_RELEASE' } })).toBe(4);
    expect(await ctx.prisma.journalEntry.count({ where: { type: 'PAYOUT' } })).toBe(0);
    expect(await balances('seller')).toEqual({ availableTiyn: BigInt(NET), frozenTiyn: MOD });
    await reconciled();
  });

  it('who cannot withdraw: a frozen or banned owner, a banned owner at the moment of approval, a sign-in from a new device, a broken reconciliation', async () => {
    const { seller } = await completedDeal();
    await addRequisites(seller, SELLER[1]);
    ctx.clock.advance(24 * HOUR + 60_000);
    let s = await login(SELLER);
    const a1 = await admin1();
    const a2 = await admin2();

    // A new device closes withdrawals for 24 hours and says so by SMS.
    s = await login(SELLER, 'fp-unknown-laptop');
    expect((await user('seller')).payoutBlockedReason).toBe('NEW_DEVICE');
    expect((await s.post('/api/v1/me/payouts/code', { amountTiyn: String(NET) }).expect(409)).body).toMatchObject({ code: 'PAYOUT_COOLDOWN', details: { reason: 'NEW_DEVICE' } });
    // Demo button of the admin panel lifts the block (and is written to the journal).
    await a1.post(`/api/v1/admin/users/${ids.seller}/demo/lift-payout-cooldown`, {}).expect(200);
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'DEMO_PAYOUT_COOLDOWN_LIFTED', targetId: ids.seller } })).toBe(1);

    // Frozen account.
    await ctx.prisma.user.update({ where: { id: ids.seller }, data: { status: 'FROZEN', frozenReason: 'TEST' } });
    expect((await s.post('/api/v1/me/payouts/code', { amountTiyn: String(NET) }).expect(403)).body.code).toBe('ACCOUNT_FROZEN');
    await ctx.prisma.user.update({ where: { id: ids.seller }, data: { status: 'ACTIVE', frozenReason: null } });

    // A payout requested honestly; the owner is banned while it waits → the second admin's approval is refused.
    const id = (await requestPayout(s, SELLER[1], NET)).body.id as string;
    const ap = await a1.post(`/api/v1/admin/payouts/${id}/approve`, { reason: 'к выплате' }, key()).expect(200);
    const ban = await a1.post('/api/v1/admin/sanctions', { subjectType: 'IIN', userId: ids.seller, reason: 'Подозрение в мошенничестве' }, key()).expect(200);
    expect((await a2.post(`/api/v1/admin/approvals/${ap.body.approvalId}/decide`, { approve: true }, key()).expect(403)).body.code).toBe('ACCOUNT_BANNED');
    expect((await ctx.prisma.payout.findUniqueOrThrow({ where: { id } })).status).toBe('AWAITING_APPROVAL');
    expect((await ctx.prisma.approval.findUniqueOrThrow({ where: { id: ap.body.approvalId } })).status).toBe('PENDING');
    // The ban killed the session at once.
    await s.get('/api/v1/me/payouts').expect(401);
    expect(ban.body.status).toBe('ACTIVE');
    await a2.post(`/api/v1/admin/payouts/${id}/reject`, { reason: 'Владелец заблокирован' }, key()).expect(200);
    expect(await balances('seller')).toEqual({ availableTiyn: BigInt(NET), frozenTiyn: MOD });
    await reconciled();
  });

  it('a broken reconciliation stops money leaving: no new requests and no second approval until the books balance again', async () => {
    const { seller } = await completedDeal();
    await addRequisites(seller, SELLER[1]);
    ctx.clock.advance(24 * HOUR + 60_000);
    const s = await login(SELLER);
    const a1 = await admin1();
    const a2 = await admin2();
    const id = (await requestPayout(s, SELLER[1], NET - 50_000)).body.id as string;
    const ap = await a1.post(`/api/v1/admin/payouts/${id}/approve`, { reason: 'к выплате' }, key()).expect(200);

    // The bank reports a payment the ledger does not know about = the books do not balance.
    const part = await ctx.prisma.participation.findFirstOrThrow();
    const ghost = await ctx.prisma.payment.create({
      data: { userId: part.userId, participationId: part.id, provider: 'simulator', amountTiyn: 100n, paidTiyn: 100n, status: 'PAID' },
    });
    expect((await a2.post(`/api/v1/admin/approvals/${ap.body.approvalId}/decide`, { approve: true }, key()).expect(503)).body.code).toBe('PAYOUTS_PAUSED');
    expect((await ctx.prisma.payout.findUniqueOrThrow({ where: { id } })).status).toBe('AWAITING_APPROVAL');
    const c = await code(s, '/api/v1/me/payouts/code', SELLER[1], { amountTiyn: '50000' });
    expect((await s.post('/api/v1/me/payouts', { amountTiyn: '50000', code: c }, key()).expect(503)).body.code).toBe('PAYOUTS_PAUSED');

    // Fixed → the same approval goes through.
    await ctx.prisma.payment.delete({ where: { id: ghost.id } });
    await a2.post(`/api/v1/admin/approvals/${ap.body.approvalId}/decide`, { approve: true }, key()).expect(200);
    expect((await ctx.prisma.payout.findUniqueOrThrow({ where: { id } })).status).toMatch(/APPROVED|SENT/);
  });

  it('phone change: code to the old number, code to the new one, 24 hours without withdrawals, SMS to the old number; the old number no longer signs in', async () => {
    const b = await login(B1);
    const NEW = '+77011112233';
    // Without the old phone's code nothing starts.
    expect((await b.post('/api/v1/me/phone/change/start', { newPhone: NEW, code: '123456' }).expect(400)).body.code).toMatch(/OTP_/);
    expect((await b.post('/api/v1/me/phone/change/complete', { newPhone: NEW, code: '123456' }).expect(409)).body.code).toBe('PHONE_CHANGE_NOT_STARTED');
    // A number that belongs to somebody else is refused.
    let c = await code(b, '/api/v1/me/phone/change/code', B1[1]);
    expect((await b.post('/api/v1/me/phone/change/start', { newPhone: B2[1], code: c }).expect(409)).body.code).toBe('PHONE_ALREADY_USED');

    c = await code(b, '/api/v1/me/phone/change/code', B1[1]);
    await b.post('/api/v1/me/phone/change/start', { newPhone: NEW, code: c }).expect(200);
    const c2 = await lastCode(ctx, NEW);
    // The new number's code works only for the number it was sent to.
    expect((await b.post('/api/v1/me/phone/change/complete', { newPhone: '+77011112244', code: c2 }).expect(409)).body.code).toBe('PHONE_CHANGE_NOT_STARTED');
    expect((await b.post('/api/v1/me/phone/change/complete', { newPhone: NEW, code: c2 === '111111' ? '222222' : '111111' }).expect(400)).body.code).toBe('OTP_INVALID');
    const t0 = ctx.clock.now().getTime();
    const done = await b.post('/api/v1/me/phone/change/complete', { newPhone: NEW, code: c2 }).expect(200);
    expect(done.body.maskedPhone).not.toContain('1112');
    // A repeat does nothing.
    expect((await b.post('/api/v1/me/phone/change/complete', { newPhone: NEW, code: c2 }).expect(409)).body.code).toBe('PHONE_CHANGE_NOT_STARTED');

    const phones = await ctx.prisma.phone.findMany({ where: { userId: ids.buyer1 }, orderBy: { createdAt: 'asc' } });
    expect(phones.map((p) => p.isPrimary)).toEqual([false, true]);
    const u = await user('buyer1');
    expect(u.payoutBlockedReason).toBe('PHONE_CHANGED');
    expect(u.payoutBlockedUntil!.getTime() - t0).toBeGreaterThanOrEqual(24 * HOUR);
    await drain(ctx);
    const old = await ctx.prisma.demoSms.findFirstOrThrow({ where: { phone: B1[1] }, orderBy: { createdAt: 'desc' } });
    expect(old.text).not.toMatch(/\b\d{6}\b/); // a notice, not a code
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'PHONE_CHANGED', targetId: ids.buyer1 } })).toBe(1);
    // Sign-in codes now go to the new number.
    ctx.clock.advance(61_000);
    const again = agentFor(ctx);
    await again.post('/api/v1/auth/code', { identifier: B1[0] }).expect(200);
    await again.post('/api/v1/auth/verify', { identifier: B1[0], code: await lastCode(ctx, NEW), fingerprint: 'fp-test-device-1' }).expect(200);
  });

  it('dispute: a party opens it, the clock of the deal stops, completion and the penalty wait; strangers see nothing (AT24); the admin resolves and the clock runs again', async () => {
    const dealId = await finishAuction();
    const seller = await login(SELLER);
    const buyer = await login(B3);
    const stranger = await login(B1);
    // Before the seller has agreed there is nothing to dispute.
    expect((await buyer.get(`/api/v1/deals/${dealId}/disputes`).expect(200)).body).toMatchObject({ canOpen: false, disputes: [] });
    expect((await buyer.post(`/api/v1/deals/${dealId}/disputes`, { reason: 'Продавец не отвечает' }, key()).expect(409)).body.code).toBe('DISPUTE_NOT_ALLOWED');
    await seller.post(`/api/v1/deals/${dealId}/agree`, {}, key()).expect(200);
    const before = (await ctx.prisma.deal.findUniqueOrThrow({ where: { id: dealId } })).notaryDeadlineAt!;

    // A file of the dispute.
    const up = await buyer.agent
      .post('/api/v1/files')
      .set('X-CSRF-Token', buyer.csrf())
      .field('kind', 'DISPUTE')
      .attach('file', Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'), { filename: 'chat.pdf', contentType: 'application/pdf' })
      .expect(201);
    const fileId = up.body.id as string;
    // Strangers cannot open a dispute on somebody else's deal, nor attach somebody else's file.
    expect((await stranger.post(`/api/v1/deals/${dealId}/disputes`, { reason: 'Хочу поспорить' }, key()).expect(404)).body.code).toBe('DEAL_NOT_FOUND');
    expect((await seller.post(`/api/v1/deals/${dealId}/disputes`, { reason: 'Чужой файл', fileIds: [fileId] }, key()).expect(400)).body.code).toBe('VALIDATION_FAILED');

    ctx.clock.advance(24 * HOUR);
    const opened = await buyer.post(`/api/v1/deals/${dealId}/disputes`, { reason: 'Продавец просит доплату сверх цены торгов', fileIds: [fileId] }, key()).expect(200);
    const disputeId = opened.body.id as string;
    expect((await seller.post(`/api/v1/deals/${dealId}/disputes`, { reason: 'Встречный спор' }, key()).expect(409)).body.code).toBe('DISPUTE_ALREADY_OPEN');
    let d = await ctx.prisma.deal.findUniqueOrThrow({ where: { id: dealId } });
    expect(d.notaryDeadlineAt).toBeNull();
    expect(await ctx.prisma.adminTask.count({ where: { dealId, type: 'DISPUTE', status: 'OPEN' } })).toBe(1);
    expect(await ctx.prisma.notification.count({ where: { userId: ids.seller, type: 'DISPUTE_OPENED' } })).toBe(1);

    // The clock stands still: ten days later nothing is overdue.
    ctx.clock.advance(10 * 24 * HOUR);
    expect(await ctx.get(DealService).tick()).toBe(0);
    expect((await ctx.prisma.deal.findUniqueOrThrow({ where: { id: dealId } })).status).toBe('NOTARY_PENDING');

    // Both parties and the admin talk; a stranger sees neither the dispute nor its file.
    const s2 = await login(SELLER);
    const b2 = await login(B3);
    const st2 = await login(B1);
    await s2.post(`/api/v1/disputes/${disputeId}/messages`, { body: 'Доплату не просил, это ошибка' }, key()).expect(200);
    expect((await st2.post(`/api/v1/disputes/${disputeId}/messages`, { body: 'я тут мимо' }, key()).expect(404)).body.code).toBe('DISPUTE_NOT_FOUND');
    await st2.get(`/api/v1/deals/${dealId}/disputes`).expect(404);
    await st2.get(`/api/v1/files/${fileId}/url`).expect(404);
    await agentFor(ctx).get(`/api/v1/files/${fileId}/url`).expect(404);
    await s2.get(`/api/v1/files/${fileId}/url`).expect(200); // the other party of the deal may read it
    // Admin sessions live 8 hours: after ten days the admins sign in again.
    const a1 = await admin1();
    const a2 = await admin2();
    await a1.post(`/api/v1/admin/disputes/${disputeId}/messages`, { body: 'Принято в работу, свяжемся с обеими сторонами' }, key()).expect(200);
    const view = (await b2.get(`/api/v1/deals/${dealId}/disputes`).expect(200)).body;
    expect(view.disputes[0]).toMatchObject({ id: disputeId, status: 'IN_REVIEW' });
    expect(view.disputes[0].messages.map((m: { authorRole: string }) => m.authorRole)).toEqual(['BUYER', 'SELLER', 'ADMIN']);
    expect((await a1.get('/api/v1/admin/disputes').expect(200)).body).toEqual([expect.objectContaining({ id: disputeId, dealId, status: 'IN_REVIEW' })]);
    expect((await a1.get(`/api/v1/admin/disputes/${disputeId}`).expect(200)).body.messages).toHaveLength(3);

    // While the dispute is open: no completion, and a penalty approved by two admins does not go through.
    await a1.post(`/api/v1/admin/deals/${dealId}/signed`, {}, key()).expect(200);
    await s2.post(`/api/v1/deals/${dealId}/confirm`, {}, key()).expect(200);
    await b2.post(`/api/v1/deals/${dealId}/confirm`, {}, key()).expect(200);
    expect((await a1.post(`/api/v1/admin/deals/${dealId}/complete`, { paymentChecked: true, documentsChecked: true }, key()).expect(409)).body.code).toBe('DISPUTE_OPEN');
    expect(await balances('seller')).toEqual({ availableTiyn: 0n, frozenTiyn: BigInt(DEPOSIT + LFEE) + MOD });

    // The admin resolves; the parties cannot.
    await b2.post(`/api/v1/admin/disputes/${disputeId}/resolve`, { resolution: 'сам решу' }, key()).expect(401);
    await a2.post(`/api/v1/admin/disputes/${disputeId}/resolve`, { resolution: 'Доплата не подтверждена. Сделка продолжается на условиях торгов.' }, key()).expect(200);
    expect((await s2.post(`/api/v1/disputes/${disputeId}/messages`, { body: 'ещё вопрос' }, key()).expect(409)).body.code).toBe('DISPUTE_CLOSED');
    expect(await ctx.prisma.adminTask.count({ where: { dealId, type: 'DISPUTE', status: 'OPEN' } })).toBe(0);
    expect(await ctx.prisma.notification.count({ where: { type: 'DISPUTE_RESOLVED', dealId } })).toBe(2);
    await a1.post(`/api/v1/admin/deals/${dealId}/complete`, { paymentChecked: true, documentsChecked: true }, key()).expect(200);
    d = await ctx.prisma.deal.findUniqueOrThrow({ where: { id: dealId } });
    expect(d.status).toBe('COMPLETED');
    expect(before.getTime()).toBeGreaterThan(0);
    await reconciled();
  });

  it('dispute pause: the notary term continues from where it stopped (never less than 24 hours); a dispute during the review blocks the penalty', async () => {
    const dealId = await finishAuction();
    const seller = await login(SELLER);
    await seller.post(`/api/v1/deals/${dealId}/agree`, {}, key()).expect(200);
    const d0 = await ctx.prisma.deal.findUniqueOrThrow({ where: { id: dealId } });
    const total = d0.notaryDeadlineAt!.getTime() - ctx.clock.now().getTime();
    ctx.clock.advance(2 * 24 * HOUR);
    const buyer = await login(B3);
    const left = d0.notaryDeadlineAt!.getTime() - ctx.clock.now().getTime();
    const id1 = (await buyer.post(`/api/v1/deals/${dealId}/disputes`, { reason: 'Нотариус перенёс встречу' }, key()).expect(200)).body.id as string;
    ctx.clock.advance(7 * 24 * HOUR);
    await (await admin1()).post(`/api/v1/admin/disputes/${id1}/resolve`, { resolution: 'Встреча назначена заново' }, key()).expect(200);
    let d = await ctx.prisma.deal.findUniqueOrThrow({ where: { id: dealId } });
    const restored = d.notaryDeadlineAt!.getTime() - ctx.clock.now().getTime();
    expect(Math.abs(restored - left)).toBeLessThan(5000);
    expect(restored).toBeLessThan(total);

    // The term passes → review. The buyer disputes → two admins cannot fine them until it is resolved.
    ctx.clock.advance(restored + 1000);
    expect(await ctx.get(DealService).tick()).toBe(1);
    expect((await ctx.prisma.deal.findUniqueOrThrow({ where: { id: dealId } })).status).toBe('BUYER_DEFAULT_REVIEW');
    const b = await login(B3);
    const id2 = (await b.post(`/api/v1/deals/${dealId}/disputes`, { reason: 'Я был у нотариуса, продавец не пришёл' }, key()).expect(200)).body.id as string;
    const a1 = await admin1();
    const a2 = await admin2();
    const ap = await a1.post(`/api/v1/admin/deals/${dealId}/default`, { percent: 100, reason: 'Не явился к нотариусу' }, key()).expect(200);
    expect((await a2.post(`/api/v1/admin/approvals/${ap.body.approvalId}/decide`, { approve: true }, key()).expect(409)).body.code).toBe('DISPUTE_OPEN');
    d = await ctx.prisma.deal.findUniqueOrThrow({ where: { id: dealId } });
    expect(d.status).toBe('BUYER_DEFAULT_REVIEW');
    expect(await ctx.prisma.penalty.count()).toBe(0);
    expect((await ctx.prisma.approval.findUniqueOrThrow({ where: { id: ap.body.approvalId } })).status).toBe('PENDING');
    await a1.post(`/api/v1/admin/disputes/${id2}/resolve`, { resolution: 'Явка покупателя не подтверждена' }, key()).expect(200);
    expect((await a2.post(`/api/v1/admin/approvals/${ap.body.approvalId}/decide`, { approve: true }, key()).expect(200)).body).toMatchObject({ status: 'APPROVED', dealStatus: 'BUYER_DEFAULTED' });
    await reconciled();
  });

  it('manual ban by an admin: reason and term, sessions die at once, every door is closed; lifting needs two different admins; a timed ban ends on time', async () => {
    const b = await login(B1);
    const a1 = await admin1();
    const a2 = await admin2();
    // A reason is mandatory; nobody bans themselves.
    expect((await a1.post('/api/v1/admin/sanctions', { subjectType: 'IIN', userId: ids.buyer1 }, key()).expect(400)).body.code).toBe('VALIDATION_FAILED');
    expect((await a1.post('/api/v1/admin/sanctions', { subjectType: 'IIN', userId: ids.admin1, reason: 'сам себя' }, key()).expect(400)).body.code).toBe('VALIDATION_FAILED');
    await b.post('/api/v1/admin/sanctions', { subjectType: 'IIN', userId: ids.buyer2, reason: 'месть' }, key()).expect(401);

    const until = new Date(ctx.clock.now().getTime() + 30 * 24 * HOUR).toISOString();
    const ban = await a1.post('/api/v1/admin/sanctions', { subjectType: 'IIN', userId: ids.buyer1, reason: 'Сговор на торгах', until }, key()).expect(200);
    expect((await a1.post('/api/v1/admin/sanctions', { subjectType: 'IIN', userId: ids.buyer1, reason: 'ещё раз' }, key()).expect(409)).body.code).toBe('BAN_ALREADY_ACTIVE');
    expect(await ctx.prisma.blacklistedEntity.count({ where: { reason: 'Сговор на торгах', status: 'ACTIVE' } })).toBe(1);
    // The session is dead; signing in again shows the reason and the term.
    await b.get('/api/v1/me').expect(401);
    ctx.clock.advance(61_000);
    const refused = await agentFor(ctx).post('/api/v1/auth/code', { identifier: B1[0] }).expect(403);
    expect(refused.body).toMatchObject({ code: 'ACCOUNT_BANNED', details: { reason: 'Сговор на торгах', subjectType: 'IIN', until } });
    // The demo one-click sign-in is no back door either.
    expect((await agentFor(ctx).post('/api/v1/demo/login', { userId: ids.buyer1 }).expect(403)).body).toMatchObject({ code: 'ACCOUNT_BANNED', details: { reason: 'Сговор на торгах' } });

    // The registry for the admins: who, why, until when — without the full ИИН.
    const reg = (await a2.get('/api/v1/admin/sanctions').expect(200)).body;
    const row = reg.bans.find((x: { id: string }) => x.id === ban.body.id);
    expect(row).toMatchObject({ subjectType: 'IIN', reason: 'Сговор на торгах', status: 'ACTIVE', permanent: false, source: 'ADMIN', approval: null });
    expect(row.subject.masked).toMatch(/\*/);
    expect(JSON.stringify(reg)).not.toContain(B1[0]);

    // Lifting: admin 1 asks, cannot approve; admin 2 approves.
    const ap = await a1.post(`/api/v1/admin/sanctions/${ban.body.id}/unban`, { reason: 'Проверка показала ошибку' }, key()).expect(200);
    expect((await a1.post(`/api/v1/admin/approvals/${ap.body.approvalId}/decide`, { approve: true }, key()).expect(403)).body.code).toBe('APPROVAL_SAME_ADMIN');
    await agentFor(ctx).post('/api/v1/auth/code', { identifier: B1[0] }).expect(403);
    expect((await a2.post(`/api/v1/admin/approvals/${ap.body.approvalId}/decide`, { approve: true }, key()).expect(200)).body).toMatchObject({ actionType: 'UNBAN', banStatus: 'LIFTED' });
    expect((await a1.post(`/api/v1/admin/sanctions/${ban.body.id}/unban`, { reason: 'ещё раз' }, key()).expect(409)).body.code).toBe('BAN_NOT_FOUND');
    await login(B1);
    const audit = (await ctx.prisma.auditEvent.findMany({ where: { targetType: 'ban', targetId: ban.body.id }, orderBy: { at: 'asc' } })).map((e) => e.action);
    expect(audit).toEqual(['BAN_CREATED', 'BAN_LIFTED']);

    // A timed ban works to the minute and is then marked as expired.
    const until2 = new Date(ctx.clock.now().getTime() + 2 * HOUR).toISOString();
    const ban2 = await a1.post('/api/v1/admin/sanctions', { subjectType: 'IIN', userId: ids.buyer2, reason: 'Спам ставками', until: until2 }, key()).expect(200);
    ctx.clock.advance(2 * HOUR - 120_000);
    await agentFor(ctx).post('/api/v1/auth/code', { identifier: B2[0] }).expect(403);
    ctx.clock.advance(121_000);
    await agentFor(ctx).post('/api/v1/auth/code', { identifier: B2[0] }).expect(200);
    expect(await ctx.get(SanctionsAdminService).expire()).toBe(1);
    expect((await ctx.prisma.blacklistedEntity.findUniqueOrThrow({ where: { id: ban2.body.id } })).status).toBe('EXPIRED');
    expect(await ctx.get(SanctionsAdminService).expire()).toBe(0);
  });

  it('AT23: an IP ban works for its term on every user door and then stops; the admin panel stays reachable; a direct ban is permanent', async () => {
    const a1 = await admin1();
    const b = await login(B1);
    await b.get('/api/v1/me').expect(200);
    const until = new Date(ctx.clock.now().getTime() + 3 * HOUR).toISOString();
    expect((await a1.post('/api/v1/admin/sanctions', { subjectType: 'IP', ip: 'not-an-ip', reason: 'Атака' }, key()).expect(400)).body.code).toBe('VALIDATION_FAILED');
    const ban = await a1.post('/api/v1/admin/sanctions', { subjectType: 'IP', ip: '127.0.0.1', reason: 'Перебор кодов с адреса', until }, key()).expect(200);

    // Signed-in user, guest, sign-in, bids, lots, withdrawals: all refused with the reason and the term.
    const denied = await b.get('/api/v1/me').expect(403);
    expect(denied.body).toMatchObject({ code: 'ACCOUNT_BANNED', details: { subjectType: 'IP', reason: 'Перебор кодов с адреса', until } });
    await agentFor(ctx).post('/api/v1/auth/code', { identifier: B2[0] }).expect(403);
    await agentFor(ctx).get('/api/v1/lots').expect(403);
    await b.post(`/api/v1/auctions/${auctionId}/bids`, { expectedVersion: 0, amountTenge: START }, key()).expect(403);
    await b.post('/api/v1/seller/lots', {}).expect(403);
    await b.post('/api/v1/me/payouts/code', { amountTiyn: '10000' }).expect(403);
    await b.post(`/api/v1/auctions/${auctionId}/participation`, {}).expect(403);
    // The refusal screen can still load the contacts; the admins are not locked out.
    await agentFor(ctx).get('/api/v1/meta').expect(200);
    expect((await a1.get('/api/v1/admin/sanctions').expect(200)).body.bans.find((x: { id: string }) => x.id === ban.body.id)).toMatchObject({ subjectType: 'IP', subject: { label: '127.0.0.1' }, status: 'ACTIVE' });

    // One minute before the term it still holds; after the term the address works again, without any job.
    ctx.clock.advance(3 * HOUR - 60_000);
    await agentFor(ctx).get('/api/v1/lots').expect(403);
    ctx.clock.advance(61_000);
    await agentFor(ctx).get('/api/v1/lots').expect(200);
    expect((await a1.get('/api/v1/admin/sanctions').expect(200)).body.bans.find((x: { id: string }) => x.id === ban.body.id).status).toBe('EXPIRED');
    await login(B1);

    // A direct ban without a term is permanent: years later it still holds.
    await a1.post('/api/v1/admin/sanctions', { subjectType: 'IIN', userId: ids.buyer3, reason: 'Подделка документов' }, key()).expect(200);
    const row = await ctx.prisma.blacklistedEntity.findFirstOrThrow({ where: { reason: 'Подделка документов' } });
    expect(row).toMatchObject({ permanent: true, endsAt: null });
    ctx.clock.advance(5 * 365 * 24 * HOUR);
    expect((await agentFor(ctx).post('/api/v1/auth/code', { identifier: B3[0] }).expect(403)).body.details.until).toBeNull();
    expect(await ctx.get(SanctionsAdminService).expire()).toBe(1); // only the IP ban had a term
  });

  it('a company ban closes the door for everybody acting for it and leaves their personal accounts alone', async () => {
    const a1 = await admin1();
    const org = await ctx.prisma.organization.findFirstOrThrow({ where: { members: { some: { userId: ids.sellerOrg } } } });
    await a1.post('/api/v1/admin/sanctions', { subjectType: 'BIN', orgId: org.id, reason: 'Жалобы покупателей' }, key()).expect(200);
    ctx.clock.advance(61_000);
    const bin = ctx.get(CryptoService).decrypt(org.binEnc);
    expect((await agentFor(ctx).post('/api/v1/auth/code', { identifier: bin }).expect(403)).body).toMatchObject({ code: 'ACCOUNT_BANNED', details: { subjectType: 'BIN' } });
    // The director as a person still signs in.
    await login(['910707300003', '+77000000011']);
  });

  it('AT22: related persons are shown with exact matches, data quality and a mark where the other side is banned; nothing is banned automatically', async () => {
    const a1 = await admin1();
    // The director of the demo company: one company, linked as director and founder.
    const dir = (await a1.get(`/api/v1/admin/users/${ids.sellerOrg}/relations`).expect(200)).body;
    expect(dir.bannedCount).toBe(0);
    expect(dir.items.map((i: { relation: string }) => i.relation).sort()).toEqual(['DIRECTOR', 'FOUNDER']);
    expect(dir.items[0]).toMatchObject({ quality: 'EXACT', company: { label: 'ТОО «Демо Недвижимость»' }, ban: null });
    expect(JSON.stringify(dir)).not.toContain('910707300003');

    // The representative founded a second company whose director is in the ban registry.
    const crypto = ctx.get(CryptoService);
    const bin2 = '190640000157';
    const binHash = crypto.hash('bin', bin2);
    await ctx.prisma.organization.create({ data: { binEnc: crypto.encrypt(bin2), binHash, name: 'ТОО «Связанная Компания»', verifiedAt: ctx.clock.now() } });
    for (const [iin, relation, quality] of [[BANNED_IIN, 'DIRECTOR', 'EXACT'], ['870404400002', 'FOUNDER', 'PARTIAL']] as const) {
      await ctx.prisma.entityRelation.create({ data: { subjectHash: binHash, subjectType: 'BIN', relatedHash: crypto.hash('iin', iin), relatedType: 'IIN', relation, quality, source: 'smartbridge', actualAt: ctx.clock.now() } });
    }
    const rep = (await a1.get(`/api/v1/admin/users/${ids.representative}/relations`).expect(200)).body;
    // Own link (founder, partial data) plus the links of the company they asked to represent.
    expect(rep.items).toHaveLength(3);
    expect(rep.items.filter((i: { company: { label: string } }) => i.company.label === 'ТОО «Связанная Компания»')).toEqual([expect.objectContaining({ relation: 'FOUNDER', quality: 'PARTIAL', ban: null })]);
    expect(rep.bannedCount).toBe(0);
    // The banned person's own card shows the company; the company's side shows the banned director.
    const banned = (await a1.get(`/api/v1/admin/users/${ids.banned}/relations`).expect(200)).body;
    expect(banned.items).toEqual([expect.objectContaining({ relation: 'DIRECTOR', company: expect.objectContaining({ label: 'ТОО «Связанная Компания»' }) })]);
    await ctx.prisma.organizationMember.create({ data: { orgId: (await ctx.prisma.organization.findUniqueOrThrow({ where: { binHash } })).id, userId: ids.representative!, role: 'REPRESENTATIVE', status: 'ACTIVE' } });
    const rep2 = (await a1.get(`/api/v1/admin/users/${ids.representative}/relations`).expect(200)).body;
    expect(rep2.bannedCount).toBe(1);
    expect(rep2.items.find((i: { relation: string }) => i.relation === 'DIRECTOR')).toMatchObject({ otherType: 'IIN', ban: expect.objectContaining({ permanent: true }) });
    // Shown only (D07): the representative is not restricted by the link.
    await login(['870404400002', '+77000000012']);
    expect(await ctx.prisma.blacklistedEntity.count({ where: { source: 'AUTO', createdAt: { gte: new Date(ctx.clock.now().getTime() - 60_000) } } })).toBe(0);
    // The lot card shows the seller's links too.
    expect((await a1.get(`/api/v1/admin/lots/${lotId}/relations`).expect(200)).body).toMatchObject({ items: [], bannedCount: 0 });
    await (await login(B1)).get(`/api/v1/admin/users/${ids.sellerOrg}/relations`).expect(401);
  });

  it('manual correction of a balance: two different admins, covered by real money on both sides, one entry with both names', async () => {
    await completedDeal(); // the platform has earned 843 416 ₸
    const a1 = await admin1();
    const a2 = await admin2();
    const body = { userId: ids.buyer1, amountTiyn: '5000000', reason: 'Компенсация за технический сбой' };
    expect((await a1.post('/api/v1/admin/ledger/adjustments', { ...body, amountTiyn: '0' }, key()).expect(400)).body.code).toBe('VALIDATION_FAILED');
    expect((await a1.post('/api/v1/admin/ledger/adjustments', { ...body, reason: '' }, key()).expect(400)).body.code).toBe('VALIDATION_FAILED');
    expect((await a1.post('/api/v1/admin/ledger/adjustments', { ...body, userId: ids.admin1 }, key()).expect(400)).body.code).toBe('VALIDATION_FAILED');
    // More than the platform has earned / more than the user has: refused.
    expect((await a1.post('/api/v1/admin/ledger/adjustments', { ...body, amountTiyn: String(FEE + 100) }, key()).expect(409)).body).toMatchObject({ code: 'ADJUSTMENT_INSUFFICIENT_FUNDS', details: { side: 'PLATFORM' } });
    expect((await a1.post('/api/v1/admin/ledger/adjustments', { ...body, amountTiyn: '-100' }, key()).expect(409)).body).toMatchObject({ code: 'ADJUSTMENT_INSUFFICIENT_FUNDS', details: { side: 'USER' } });

    const ap = await a1.post('/api/v1/admin/ledger/adjustments', body, key()).expect(200);
    expect(await balances('buyer1')).toEqual({ availableTiyn: 0n, frozenTiyn: 0n }); // nothing moves on a request
    expect((await a1.post(`/api/v1/admin/approvals/${ap.body.approvalId}/decide`, { approve: true }, key()).expect(403)).body.code).toBe('APPROVAL_SAME_ADMIN');
    const dk = key();
    await a2.post(`/api/v1/admin/approvals/${ap.body.approvalId}/decide`, { approve: true }, dk).expect(200);
    await a2.post(`/api/v1/admin/approvals/${ap.body.approvalId}/decide`, { approve: true }, dk).expect(200);
    expect(await balances('buyer1')).toEqual({ availableTiyn: 5_000_000n, frozenTiyn: 0n });
    expect((await ledger().platformBalances()).platformRevenueTiyn).toBe(BigInt(FEE - 5_000_000));
    const entries = await ctx.prisma.journalEntry.findMany({ where: { type: 'ADJUSTMENT' } });
    expect(entries).toEqual([expect.objectContaining({ createdBy: ids.admin1, approvedBy: ids.admin2, memo: 'Компенсация за технический сбой' })]);
    expect(await ctx.prisma.notification.count({ where: { userId: ids.buyer1, type: 'BALANCE_CREDITED' } })).toBe(1);

    // The way back: a debit, rejected by the second admin → nothing moves.
    const ap2 = await a2.post('/api/v1/admin/ledger/adjustments', { ...body, amountTiyn: '-5000000', reason: 'Отмена компенсации' }, key()).expect(200);
    await a1.post(`/api/v1/admin/approvals/${ap2.body.approvalId}/decide`, { approve: false, note: 'Компенсация обоснована' }, key()).expect(200);
    expect(await balances('buyer1')).toEqual({ availableTiyn: 5_000_000n, frozenTiyn: 0n });
    expect(await ctx.prisma.journalEntry.count({ where: { type: 'ADJUSTMENT' } })).toBe(1);
    const decided = (await a1.get('/api/v1/admin/approvals?status=DECIDED').expect(200)).body;
    expect(decided.map((x: { status: string }) => x.status).sort()).toEqual(['APPROVED', 'REJECTED']);
    await reconciled();
  });

  it('forced return of a deposit: only a deposit no deal depends on, only by two admins; the winner’s deposit cannot be returned this way', async () => {
    const dealId = await finishAuction();
    const a1 = await admin1();
    const a2 = await admin2();
    const part = (k: string) => ctx.prisma.participation.findUniqueOrThrow({ where: { auctionId_userId: { auctionId, userId: ids[k]! } } });
    const winner = await part('buyer3');
    const runnerUp = await part('buyer2');
    expect(runnerUp.status).toBe('HELD_RUNNER_UP');
    expect((await a1.post('/api/v1/admin/refund-overrides', { participationId: winner.id, reason: 'Просит вернуть' }, key()).expect(409)).body.code).toBe('REFUND_OVERRIDE_NOT_ALLOWED');
    expect((await a1.get('/api/v1/admin/refund-overrides/candidates').expect(200)).body).toEqual([expect.objectContaining({ participationId: runnerUp.id, status: 'HELD_RUNNER_UP', depositTiyn: DEPOSIT })]);

    const ap = await a1.post('/api/v1/admin/refund-overrides', { participationId: runnerUp.id, reason: 'Покупатель в больнице, просит вернуть задаток' }, key()).expect(200);
    expect((await part('buyer2')).status).toBe('HELD_RUNNER_UP');
    expect((await a1.post(`/api/v1/admin/approvals/${ap.body.approvalId}/decide`, { approve: true }, key()).expect(403)).body.code).toBe('APPROVAL_SAME_ADMIN');
    await a2.post(`/api/v1/admin/approvals/${ap.body.approvalId}/decide`, { approve: true }, key()).expect(200);
    await drain(ctx);
    expect((await part('buyer2')).status).toBe('REFUNDED');
    expect(await balances('buyer2')).toEqual({ availableTiyn: 0n, frozenTiyn: 0n });
    expect(await ctx.prisma.refund.count({ where: { participationId: runnerUp.id, status: 'SUCCEEDED' } })).toBe(1);
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'REFUND_FORCED', targetId: runnerUp.id } })).toBe(1);
    // The deal of the winner goes on untouched.
    expect((await ctx.prisma.deal.findUniqueOrThrow({ where: { id: dealId } })).status).toBe('AWAITING_SELLER');
    expect((await part('buyer3')).status).toBe('APPLIED_TO_DEAL');
    await reconciled();
  });

  it('audit journal: every admin action with its reason, filters, CSV export; the journal cannot be edited; only admins read it', async () => {
    const a1 = await admin1();
    await a1.post('/api/v1/admin/sanctions', { subjectType: 'IIN', userId: ids.buyer1, reason: '=HYPERLINK("http://evil","x")' }, key()).expect(200);
    await a1.post(`/api/v1/admin/users/${ids.buyer2}/reveal`, { reason: 'Звонок по сделке' }).expect(200);

    const all = (await a1.get('/api/v1/admin/audit').expect(200)).body;
    expect(all.total).toBeGreaterThan(2);
    const bans = (await a1.get('/api/v1/admin/audit?action=ban_created').expect(200)).body;
    expect(bans.items).toEqual([expect.objectContaining({ action: 'BAN_CREATED', actorUserId: ids.admin1, actorName: expect.stringMatching(/.+/), targetType: 'ban' })]);
    const mine = (await a1.get(`/api/v1/admin/audit?actorUserId=${ids.admin1}&targetType=user`).expect(200)).body;
    expect(mine.items.map((i: { action: string }) => i.action)).toContain('PII_REVEALED');
    expect((await a1.get(`/api/v1/admin/audit?to=${new Date(ctx.clock.now().getTime() - 365 * 24 * HOUR).toISOString()}`).expect(200)).body.total).toBe(0);
    await a1.get('/api/v1/admin/audit?page=0').expect(400);

    const csv = await a1.get('/api/v1/admin/audit/export.csv?action=BAN_CREATED').expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toContain('audit.csv');
    const lines = csv.text.replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(lines[0]).toBe('at,actor,actor_id,acting_subject,action,target_type,target_id,reason,ip,data');
    expect(lines).toHaveLength(2);
    // A reason that looks like a formula is neutralised for spreadsheets.
    expect(lines[1]).toContain(`"'=HYPERLINK(""http://evil"",""x"")"`);
    expect(csv.text).not.toContain(B1[0]);

    const ev = await ctx.prisma.auditEvent.findFirstOrThrow({ where: { action: 'BAN_CREATED' } });
    await expect(ctx.prisma.auditEvent.update({ where: { id: ev.id }, data: { reason: 'переписано' } })).rejects.toThrow(/append-only/);
    await expect(ctx.prisma.auditEvent.delete({ where: { id: ev.id } })).rejects.toThrow(/append-only/);
    await (await login(B2)).get('/api/v1/admin/audit').expect(401);
    await agentFor(ctx).get('/api/v1/admin/audit/export.csv').expect(401);
  });
});
