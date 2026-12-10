// Stage 15 («до ТОО», docs/09 §2): payment by requisites with a receipt, the balance, payouts sent by hand.
// The file runs the API with PAYMENT_PROVIDER=manual; other files keep the card simulator (test/setup-env.ts).
process.env.PAYMENT_PROVIDER = 'manual';

import { randomUUID } from 'node:crypto';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import type { Prisma } from '@prisma/client';
import { DEFAULT_MANUAL_PAYMENTS, REF_CODE_RE, type PaymentRequisites } from '@jso/shared';
import {
  adminLogin,
  agentFor,
  createTestApp,
  drain,
  flushRedis,
  lastCode,
  loginAs,
  resetDb,
  seedDemo,
  type Agent,
  type TestCtx,
} from './helpers';
import { DEMO_CADASTRAL } from '../src/seed/demo-lots';
import { LedgerService } from '../src/modules/ledger/ledger.service';
import { AuctionEngine } from '../src/modules/auctions/auction.engine';
import { ManualTransfersService } from '../src/modules/manual-payments/manual-transfers.service';
import { ManualPayoutsService } from '../src/modules/manual-payments/manual-payouts.service';
import { OpsMetricsService } from '../src/modules/health/ops-metrics.service';
import { RefundsService } from '../src/modules/wallet/refunds.service';
import { TxService } from '../src/common/db/tx.service';
import { SettingsService } from '../src/common/settings/settings.service';

const HOUR = 3_600_000;
const B1 = ['960606300013', '+77000000025'] as const;
const B2 = ['970707300034', '+77000000026'] as const;
const B3 = ['980808300055', '+77000000027'] as const;
const SELLER = ['880808400000', '+77000000010'] as const;
const OWNER_IIN = '900101300007';
const OWNER_PHONE = '+77000000001';
const ACCEPT = { acceptDepositTerms: true, acceptPublicOffer: true };
const key = () => ({ 'Idempotency-Key': randomUUID() });

/** Example requisites: the IBAN is the registry's sample for Kazakhstan, never a real account. */
const REQUISITES: PaymentRequisites = {
  recipient: 'ТОО «Тест Получатель»',
  iinBin: '150540000126',
  bank: 'АО «Тест Банк»',
  iban: 'KZ86125KZT5004100100',
  bik: 'TESTKZKA',
  kbe: '17',
  purposeTemplate: 'Оплата по оферте ЖСО, код {code}',
};

describe('stage 15: payment by requisites, the balance and payouts by hand', () => {
  let ctx: TestCtx;
  let ids: Record<string, string>;
  let auctionId: string;
  let lotId: string;
  let depositTiyn: bigint;
  let startsAt: Date;
  let jpeg: Buffer;

  beforeAll(async () => {
    ctx = await createTestApp();
    jpeg = await sharp({ create: { width: 320, height: 480, channels: 3, background: '#dde' } })
      .jpeg()
      .toBuffer();
  });
  afterAll(async () => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx);
    await flushRedis(ctx);
    ids = await seedDemo(ctx);
    const a = await ctx.prisma.auction.findFirstOrThrow({
      where: { lot: { asset: { registryKey: DEMO_CADASTRAL.published } } },
      include: { lot: true },
    });
    auctionId = a.id;
    lotId = a.lotId;
    depositTiyn = a.lot.depositTiyn ?? 0n;
    // Applications stop a day before the session that starts in two days (stage 11 timing, no descent).
    startsAt = new Date(ctx.clock.now().getTime() + 48 * HOUR);
    await ctx.prisma.auction.update({
      where: { id: auctionId },
      data: {
        status: 'SCHEDULED',
        startsAt,
        firstBidDeadlineAt: new Date(startsAt.getTime() + 30 * 60_000),
        admissionClosesAt: new Date(startsAt.getTime() - 24 * HOUR),
        dutchStartsAt: null,
        dutchSteps: null,
        quorumMin: 1,
      },
    });
  });

  const ledger = () => ctx.get(LedgerService);
  const reconciled = async () => {
    await drain(ctx);
    const r = await ledger().reconcile();
    expect(r.ok, JSON.stringify(r)).toBe(true);
  };
  const balances = (userId: string) => ledger().userBalances(userId);
  const admin1 = () => adminLogin(ctx, '850515400002');
  const admin2 = () => adminLogin(ctx, '920303300009');
  const setClock = (at: Date) => ctx.clock.advance(at.getTime() - ctx.clock.now().getTime());
  const login = (who: readonly [string, string]) => {
    ctx.clock.advance(61_000);
    return loginAs(ctx, who[0], who[1]);
  };
  /** A fresh SMS code (codes to one phone are at least a minute apart). */
  const code = async (a: Agent, url: string, phone: string, body: unknown = {}) => {
    ctx.clock.advance(61_000);
    await a.post(url, body).expect(200);
    return lastCode(ctx, phone);
  };
  const setRequisites = (r: PaymentRequisites | Record<string, unknown> = REQUISITES) =>
    ctx.prisma.operatorSetting.upsert({
      where: { key: 'paymentRequisites' },
      create: { key: 'paymentRequisites', valueJson: r as unknown as Prisma.InputJsonValue },
      update: { valueJson: r as unknown as Prisma.InputJsonValue },
    });
  function expectStatus(r: Response, status: number, errCode?: string): Response {
    const got = { status: r.status, code: (r.body as { code?: string }).code };
    expect(got, JSON.stringify(r.body).slice(0, 400)).toMatchObject(
      errCode ? { status, code: errCode } : { status },
    );
    return r;
  }

  async function upload(a: Agent, kind = 'RECEIPT'): Promise<string> {
    const r = await a.agent
      .post('/api/v1/files')
      .set('X-CSRF-Token', a.csrf())
      .field('kind', kind)
      .attach('file', jpeg, 'receipt.jpg')
      .expect(201);
    return r.body.id as string;
  }

  /** Applies with the SMS code that accepts the advance terms; returns the participation id. */
  async function apply(a: Agent, phone: string, extra: Record<string, unknown> = {}): Promise<Response> {
    const c = await code(
      a,
      `/api/v1/auctions/${auctionId}/participation/code`,
      phone,
      extra.payFrom ? { payFrom: extra.payFrom } : {},
    );
    return a.post(`/api/v1/auctions/${auctionId}/participation?lang=ru`, { ...ACCEPT, code: c, ...extra });
  }

  /** Application + transfer opened: returns the payment and transfer. */
  async function openTransfer(a: Agent, phone: string) {
    const p = expectStatus(await apply(a, phone), 200);
    const d = expectStatus(await a.post(`/api/v1/participations/${p.body.id}/deposit`, {}, key()), 200);
    const paymentId = d.body.paymentId as string;
    const transfer = await ctx.prisma.manualTransfer.findUniqueOrThrow({ where: { paymentId } });
    return {
      participationId: p.body.id as string,
      paymentId,
      transfer,
      redirectUrl: d.body.redirectUrl as string,
    };
  }

  /** Test set-up: the lot waiting for moderation becomes a second published auction in the same timing. */
  async function secondAuction() {
    const first = await ctx.prisma.auction.findUniqueOrThrow({ where: { id: auctionId } });
    const lot = await ctx.prisma.lot.findFirstOrThrow({
      where: { asset: { registryKey: DEMO_CADASTRAL.moderation } },
    });
    await ctx.prisma.lot.update({
      where: { id: lot.id },
      data: {
        status: 'PUBLISHED',
        approvedBaseTenge: first.basePriceTenge,
        startPriceTenge: first.startPriceTenge,
        depositTiyn,
        publishedAt: ctx.clock.now(),
      },
    });
    return ctx.prisma.auction.create({
      data: {
        lotId: lot.id,
        status: 'SCHEDULED',
        startsAt,
        firstBidDeadlineAt: new Date(startsAt.getTime() + 30 * 60_000),
        admissionClosesAt: new Date(startsAt.getTime() - 24 * HOUR),
        quorumMin: 1,
        basePriceTenge: first.basePriceTenge,
        startPriceBp: first.startPriceBp,
        startPriceTenge: first.startPriceTenge,
        rulesVersion: 0,
      },
    });
  }

  async function sendReceipt(a: Agent, paymentId: string, payerName = 'Тестов Тест') {
    const fileId = await upload(a);
    return a.post(
      `/api/v1/payments/${paymentId}/transfer/receipt`,
      { receiptFileId: fileId, payerName },
      key(),
    );
  }

  it('tells the site that payments go by requisites; without requisites no transfer opens; the terms need the SMS code', async () => {
    expect((await agentFor(ctx).get('/api/v1/meta').expect(200)).body.payments).toBe('manual');
    // The requisites are never in the public operator card nor in the free-form owner settings.
    await setRequisites();
    const pub = await agentFor(ctx).get('/api/v1/operator').expect(200);
    expect(JSON.stringify(pub.body)).not.toContain('KZ86125KZT5004100100');
    const owner = await adminLogin(ctx, OWNER_IIN);
    expect(JSON.stringify((await owner.get('/api/v1/admin/operator').expect(200)).body)).not.toContain(
      'KZ86',
    );
    expectStatus(
      await owner.put('/api/v1/admin/operator', { paymentRequisites: REQUISITES }),
      400,
      'FIELD_NOT_ALLOWED',
    );

    await setRequisites({ ...REQUISITES, iban: '[IBAN]' });
    const b = await login(B1);
    expectStatus(
      await b.post(`/api/v1/auctions/${auctionId}/participation`, ACCEPT),
      400,
      'TERMS_CODE_REQUIRED',
    );
    const p = expectStatus(await apply(b, B1[1]), 200);
    const sms = await ctx.prisma.demoSms.findFirstOrThrow({
      where: { phone: B1[1] },
      orderBy: { createdAt: 'desc' },
    });
    expect(sms.text).toContain('аванса');
    // The consents carry the code as their proof (docs/09 §1.2).
    const consents = await ctx.prisma.consent.findMany({
      where: {
        userId: ids.buyer5,
        documentType: { in: ['DEPOSIT_TERMS', 'PUBLIC_OFFER'] },
        method: 'SMS_CODE',
      },
    });
    expect(consents).toHaveLength(2);
    for (const c of consents)
      expect(c).toMatchObject({ method: 'SMS_CODE', phoneMasked: expect.stringContaining('*') });
    expectStatus(
      await b.post(`/api/v1/participations/${p.body.id}/deposit`, {}, key()),
      409,
      'PAYMENT_REQUISITES_MISSING',
    );
    expect(await ctx.prisma.payment.count({ where: { participationId: p.body.id } })).toBe(0);
    // A second application returns the same participation without a new code.
    expect((await b.post(`/api/v1/auctions/${auctionId}/participation`, ACCEPT).expect(200)).body.id).toBe(
      p.body.id,
    );
  });

  it('AT43: transfer → receipt → the admin confirms against the statement → admission, agreement PDF, ledger reconciled', async () => {
    await setRequisites();
    const b = await login(B1);
    const { participationId, paymentId, transfer, redirectUrl } = await openTransfer(b, B1[1]);
    expect(redirectUrl).toMatch(new RegExp(`/pay/${paymentId}$`));
    expect(transfer).toMatchObject({ status: 'AWAITING_RECEIPT', amountTiyn: depositTiyn, attempts: 0 });
    expect(transfer.refCode).toMatch(REF_CODE_RE);
    // Until the stop minus the review time, and at most 24 hours from now.
    // 24 hours for the receipt, but never later than «stop of applications − review time» (here the earlier one).
    expect(transfer.receiptDeadlineAt.getTime()).toBe(
      startsAt.getTime() - 24 * HOUR - DEFAULT_MANUAL_PAYMENTS.reviewHours * HOUR,
    );

    const page = await b.get(`/api/v1/payments/${paymentId}/transfer`).expect(200);
    expect(page.body).toMatchObject({
      status: 'AWAITING_RECEIPT',
      purpose: 'DEPOSIT',
      refCode: transfer.refCode,
      requisites: {
        iban: REQUISITES.iban,
        purpose: `Оплата по оферте ЖСО, код ${transfer.refCode}`,
        demo: false,
      },
    });
    // The wallet lists it among the payments waiting for the transfer; another user does not see it.
    const open = await b.get('/api/v1/me/transfers').expect(200);
    expect(open.body).toEqual([
      expect.objectContaining({ paymentId, status: 'AWAITING_RECEIPT', refCode: transfer.refCode, amountTiyn: Number(depositTiyn), purpose: 'DEPOSIT' }),
    ]);
    // Someone else's payment page does not exist for them.
    const other = await login(B2);
    await other.get(`/api/v1/payments/${paymentId}/transfer`).expect(404);
    expect((await other.get('/api/v1/me/transfers').expect(200)).body).toEqual([]);
    // Someone else's file is not a receipt.
    const strangerFile = await upload(other);
    expectStatus(
      await b.post(
        `/api/v1/payments/${paymentId}/transfer/receipt`,
        { receiptFileId: strangerFile, payerName: 'Тест' },
        key(),
      ),
      400,
      'RECEIPT_FILE_INVALID',
    );

    const sent = expectStatus(await sendReceipt(b, paymentId), 200);
    expect(sent.body).toMatchObject({ status: 'ON_REVIEW', attempts: 1 });
    const t1 = await ctx.prisma.manualTransfer.findUniqueOrThrow({ where: { paymentId } });
    expect(t1.reviewDueAt!.getTime() - t1.submittedAt!.getTime()).toBe(
      DEFAULT_MANUAL_PAYMENTS.reviewHours * HOUR,
    );
    // A repeated upload while on review changes nothing.
    expectStatus(await sendReceipt(b, paymentId), 200);
    expect((await ctx.prisma.manualTransfer.findUniqueOrThrow({ where: { paymentId } })).attempts).toBe(1);
    expect(
      await ctx.prisma.participation.findUniqueOrThrow({ where: { id: participationId } }),
    ).toMatchObject({ status: 'PENDING_PAYMENT' });

    const a1 = await admin1();
    const list = await a1.get('/api/v1/admin/manual-transfers').expect(200);
    expect(list.body.items).toEqual([
      expect.objectContaining({
        id: transfer.id,
        refCode: transfer.refCode,
        amountTiyn: Number(depositTiyn),
        fullName: expect.any(String),
        status: 'ON_REVIEW',
      }),
    ]);
    expect((await a1.get('/api/v1/admin/manual-transfers/counters').expect(200)).body).toMatchObject({
      onReview: 1,
      overdue: 0,
    });
    const card = await a1.get(`/api/v1/admin/manual-transfers/${transfer.id}`).expect(200);
    expect(card.body).toMatchObject({
      payerName: 'Тестов Тест',
      history: [expect.objectContaining({ no: 1, decision: null })],
    });
    // The deal board does not show the review task: «Чеки» is its screen.
    expect(await ctx.prisma.adminTask.count({ where: { type: 'RECEIPT_TO_REVIEW', status: 'OPEN' } })).toBe(
      1,
    );

    // «Я вижу деньги в выписке» is mandatory.
    await a1
      .post(
        `/api/v1/admin/manual-transfers/${transfer.id}/confirm`,
        { receivedTenge: Number(depositTiyn / 100n), bankRef: 'OP-1001' },
        key(),
      )
      .expect(400);
    const k = key();
    const body = { receivedTenge: Number(depositTiyn / 100n), bankRef: 'OP-1001', seenInStatement: true };
    const ok = await a1.post(`/api/v1/admin/manual-transfers/${transfer.id}/confirm`, body, k).expect(200);
    expect(ok.body).toMatchObject({ status: 'CONFIRMED', paymentStatus: 'PAID', bankRef: 'OP-1001' });
    expect(
      (await a1.post(`/api/v1/admin/manual-transfers/${transfer.id}/confirm`, body, k).expect(200)).body,
    ).toEqual(ok.body);
    expectStatus(
      await a1.post(`/api/v1/admin/manual-transfers/${transfer.id}/reject`, { reason: 'UNREADABLE' }, key()),
      409,
      'TRANSFER_WRONG_STATE',
    );

    const part = await ctx.prisma.participation.findUniqueOrThrow({ where: { id: participationId } });
    expect(part.status).toBe('ADMITTED');
    expect(await balances(ids.buyer5!)).toEqual({ availableTiyn: 0n, frozenTiyn: depositTiyn });
    expect(await ctx.prisma.adminTask.count({ where: { type: 'RECEIPT_TO_REVIEW', status: 'OPEN' } })).toBe(
      0,
    );
    await reconciled();

    // The agreement: a number from the sequence, a snapshot with the code proof, a PDF the buyer (and admins) can open.
    const agreement = await ctx.prisma.depositAgreement.findUniqueOrThrow({ where: { paymentId } });
    expect(agreement).toMatchObject({ kind: 'BUYER_ADVANCE', userId: ids.buyer5, lotId });
    expect(agreement.number).toMatch(/^СВ-\d{4}-\d{6}$/);
    expect(agreement.fileId).toBeTruthy();
    const snap = agreement.snapshotJson as {
      amountWords: string;
      bankRef: string;
      consent: { phoneMasked: string | null };
      payer: { idMasked: string | null };
    };
    expect(snap.bankRef).toBe('OP-1001');
    expect(snap.amountWords).toMatch(/тенге/);
    expect(snap.consent.phoneMasked).toContain('*');
    expect(snap.payer.idMasked).toContain('*');
    const mine = await b.get('/api/v1/me/agreements').expect(200);
    expect(mine.body).toEqual([
      expect.objectContaining({ id: agreement.id, number: agreement.number, ready: true }),
    ]);
    expect((await b.get(`/api/v1/me/agreements/${agreement.id}/file`).expect(200)).body.url).toBeTruthy();
    await other.get(`/api/v1/me/agreements/${agreement.id}/file`).expect(404);
    expect((await a1.get(`/api/v1/admin/agreements/${agreement.id}/file`).expect(200)).body.url).toBeTruthy();
    // The agreement row is immutable.
    await expect(
      ctx.prisma.depositAgreement.update({ where: { id: agreement.id }, data: { number: 'X' } }),
    ).rejects.toThrow();
    for (const type of ['PAYMENT_CONFIRMED', 'AGREEMENT_READY'])
      expect(await ctx.prisma.notification.count({ where: { userId: ids.buyer5, type } })).toBe(1);
    expect(
      await ctx.prisma.auditEvent.count({
        where: { action: 'MANUAL_TRANSFER_CONFIRMED', targetId: transfer.id },
      }),
    ).toBe(1);
  });

  it('AT46: a rejected receipt can be sent again; after the last attempt the payment fails', async () => {
    await setRequisites();
    const b = await login(B1);
    const { participationId, paymentId, transfer } = await openTransfer(b, B1[1]);
    const a1 = await admin1();
    expectStatus(await sendReceipt(b, paymentId), 200);
    // OTHER needs a note.
    await a1
      .post(`/api/v1/admin/manual-transfers/${transfer.id}/reject`, { reason: 'OTHER' }, key())
      .expect(400);
    const r1 = await a1
      .post(`/api/v1/admin/manual-transfers/${transfer.id}/reject`, { reason: 'UNREADABLE' }, key())
      .expect(200);
    expect(r1.body).toMatchObject({
      status: 'REJECTED',
      rejectReason: 'UNREADABLE',
      paymentStatus: 'PENDING',
    });
    const page = await b.get(`/api/v1/payments/${paymentId}/transfer`).expect(200);
    expect(page.body).toMatchObject({
      status: 'REJECTED',
      rejectReason: 'UNREADABLE',
      attempts: 1,
      maxAttempts: 3,
      history: [expect.objectContaining({ decision: 'REJECTED' })],
    });
    await drain(ctx);
    expect(
      await ctx.prisma.notification.count({ where: { userId: ids.buyer5, type: 'RECEIPT_REJECTED' } }),
    ).toBe(1);
    expect(await ctx.prisma.demoSms.count({ where: { phone: B1[1], text: { contains: 'не принят' } } })).toBe(
      1,
    );

    expectStatus(await sendReceipt(b, paymentId), 200);
    await a1
      .post(`/api/v1/admin/manual-transfers/${transfer.id}/reject`, { reason: 'NOT_IN_STATEMENT' }, key())
      .expect(200);
    expectStatus(await sendReceipt(b, paymentId), 200);
    const last = await a1
      .post(
        `/api/v1/admin/manual-transfers/${transfer.id}/reject`,
        { reason: 'WRONG_RECIPIENT', note: 'Перевод ушёл на другой счёт' },
        key(),
      )
      .expect(200);
    expect(last.body).toMatchObject({ status: 'FAILED_ATTEMPTS', paymentStatus: 'FAILED' });
    expectStatus(await sendReceipt(b, paymentId), 409, 'TRANSFER_WRONG_STATE');
    expect(
      (
        await ctx.prisma.manualTransferAttempt.findMany({
          where: { transferId: transfer.id },
          orderBy: { no: 'asc' },
        })
      ).map((x) => x.decision),
    ).toEqual(['REJECTED', 'REJECTED', 'REJECTED']);
    // The participation still awaits payment: a new transfer opens with a new code.
    expect(
      (await ctx.prisma.participation.findUniqueOrThrow({ where: { id: participationId } })).status,
    ).toBe('PENDING_PAYMENT');
    const again = await b.post(`/api/v1/participations/${participationId}/deposit`, {}, key()).expect(200);
    expect(again.body.paymentId).not.toBe(paymentId);
    const t2 = await ctx.prisma.manualTransfer.findUniqueOrThrow({
      where: { paymentId: again.body.paymentId },
    });
    expect(t2.refCode).not.toBe(transfer.refCode);
    await reconciled();
  });

  it('AT44: «Подтвердить» and «Отклонить» on one receipt at the same moment: exactly one decision', async () => {
    await setRequisites();
    const b = await login(B1);
    const x = await openTransfer(b, B1[1]);
    expectStatus(await sendReceipt(b, x.paymentId), 200);
    const [a1, a2] = [await admin1(), await admin2()];
    const both = await Promise.all([
      a1.post(
        `/api/v1/admin/manual-transfers/${x.transfer.id}/confirm`,
        { receivedTenge: Number(depositTiyn / 100n), bankRef: 'OP-R1', seenInStatement: true },
        key(),
      ),
      a2.post(`/api/v1/admin/manual-transfers/${x.transfer.id}/reject`, { reason: 'NOT_IN_STATEMENT' }, key()),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(both.find((r) => r.status === 409)!.body.code).toBe('TRANSFER_WRONG_STATE');
    const t = await ctx.prisma.manualTransfer.findUniqueOrThrow({ where: { id: x.transfer.id } });
    const confirmed = t.status === 'CONFIRMED';
    expect(t.status).toBe(confirmed ? 'CONFIRMED' : 'REJECTED');
    const attempts = await ctx.prisma.manualTransferAttempt.findMany({ where: { transferId: t.id } });
    expect(attempts.map((a) => a.decision)).toEqual([confirmed ? 'CONFIRMED' : 'REJECTED']);
    expect(
      await ctx.prisma.auditEvent.count({
        where: { targetId: t.id, action: { in: ['MANUAL_TRANSFER_CONFIRMED', 'MANUAL_TRANSFER_REJECTED'] } },
      }),
    ).toBe(1);
    expect(
      (await ctx.prisma.participation.findUniqueOrThrow({ where: { id: x.participationId } })).status,
    ).toBe(confirmed ? 'ADMITTED' : 'PENDING_PAYMENT');
    expect(
      await ctx.prisma.journalEntry.count({ where: { type: 'DEPOSIT_IN', refId: x.participationId } }),
    ).toBe(confirmed ? 1 : 0);
    await reconciled();
  });

  it('AT58: after a switch of PAYMENT_PROVIDER each payment goes back the way it came: a card payment to the card, a transfer to the balance', async () => {
    await setRequisites();
    // Buyer 1 pays by transfer while the site takes transfers.
    const b1 = await login(B1);
    const x1 = await openTransfer(b1, B1[1]);
    expectStatus(await sendReceipt(b1, x1.paymentId), 200);
    await (
      await admin1()
    )
      .post(
        `/api/v1/admin/manual-transfers/${x1.transfer.id}/confirm`,
        { receivedTenge: Number(depositTiyn / 100n), bankRef: 'OP-SW1', seenInStatement: true },
        key(),
      )
      .expect(200);

    // The same database served by an API that takes cards (go-live §7): another app with PAYMENT_PROVIDER=simulator.
    process.env.PAYMENT_PROVIDER = 'simulator';
    const card = await createTestApp();
    process.env.PAYMENT_PROVIDER = 'manual';
    try {
      card.clock.advance(ctx.clock.now().getTime() - card.clock.now().getTime());
      expect((await request(card.http).get('/api/v1/meta').expect(200)).body.payments).toBe('card');
      // Buyer 2 pays by card there.
      card.clock.advance(61_000);
      const b2 = await loginAs(card, B2[0], B2[1]);
      // Card payments keep the stage 4 application: the terms by tick boxes, no SMS code.
      const p2 = await b2.post(`/api/v1/auctions/${auctionId}/participation?lang=ru`, ACCEPT).expect(200);
      const d2 = await b2.post(`/api/v1/participations/${p2.body.id}/deposit`, {}, key()).expect(200);
      const simId = String(d2.body.redirectUrl).split('/').pop();
      await b2.post(`/api/v1/demo/pay/${simId}`, { action: 'success' }).expect(200);
      const cardPayment = await ctx.prisma.payment.findUniqueOrThrow({ where: { id: d2.body.paymentId } });
      expect(cardPayment).toMatchObject({ provider: 'simulator', status: 'PAID' });

      // The card API returns the transfer: to the balance at once, no bank call.
      const transferPayment = await ctx.prisma.payment.findUniqueOrThrow({ where: { id: x1.paymentId } });
      await card.get(TxService).run((db) =>
        card.get(RefundsService).create(db, transferPayment, depositTiyn, 'AT58', { lotTitle: 'AT58' }),
      );
      expect(await ctx.prisma.refund.findFirstOrThrow({ where: { paymentId: x1.paymentId } })).toMatchObject({
        destination: 'BALANCE',
        status: 'SUCCEEDED',
      });
      expect(await balances(ids.buyer5!)).toEqual({ availableTiyn: depositTiyn, frozenTiyn: 0n });

      // The transfer API returns the card payment: through the card simulator, to the card.
      await ctx.get(TxService).run((db) =>
        ctx.get(RefundsService).create(db, cardPayment, depositTiyn, 'AT58', { lotTitle: 'AT58' }),
      );
      await drain(ctx); // refund.execute → the simulator answers «processing»
      await drain(ctx); // its signed notification → done
      expect(await ctx.prisma.refund.findFirstOrThrow({ where: { paymentId: cardPayment.id } })).toMatchObject({
        destination: 'SOURCE',
        status: 'SUCCEEDED',
      });
      expect(await balances(ids.buyer6!)).toEqual({ availableTiyn: 0n, frozenTiyn: 0n });
      expect(await ctx.prisma.demoPspOperation.count({ where: { kind: 'REFUND', description: cardPayment.providerPaymentId! } })).toBe(1);

      // A payout approved on the transfer API is sent by hand even when the worker already takes cards (S211).
      const rc = await code(b1, '/api/v1/me/requisites/code', B1[1]);
      await b1.post('/api/v1/me/requisites', { type: 'IBAN', value: 'KZ86125KZT5004100100', code: rc }).expect(200);
      ctx.clock.advance(24 * HOUR + 60_000);
      card.clock.advance(ctx.clock.now().getTime() - card.clock.now().getTime());
      const s1 = await login(B1);
      const pc = await code(s1, '/api/v1/me/payouts/code', B1[1], { amountTiyn: String(depositTiyn) });
      const po = await s1
        .post('/api/v1/me/payouts', { amountTiyn: String(depositTiyn), code: pc }, key())
        .expect(200);
      const ap = await (await admin1())
        .post(`/api/v1/admin/payouts/${po.body.id}/approve`, { reason: 'AT58' }, key())
        .expect(200);
      await (await admin2())
        .post(`/api/v1/admin/approvals/${ap.body.approvalId}/decide`, { approve: true }, key())
        .expect(200);
      expect(await ctx.prisma.payout.findUniqueOrThrow({ where: { id: po.body.id } })).toMatchObject({
        status: 'APPROVED',
        provider: 'manual',
      });
      await drain(card);
      expect(await ctx.prisma.manualPayout.findUniqueOrThrow({ where: { payoutId: po.body.id } })).toMatchObject({
        status: 'TODO',
        amountTiyn: depositTiyn,
      });
      await reconciled();
    } finally {
      await card.close();
    }
  });

  it('AT45: the bank operation is used once; an admin never confirms their own payment; an unverified payer is not admitted', async () => {
    await setRequisites();
    const b1 = await login(B1);
    const x1 = await openTransfer(b1, B1[1]);
    const b2 = await login(B2);
    const x2 = await openTransfer(b2, B2[1]);
    expectStatus(await sendReceipt(b1, x1.paymentId), 200);
    expectStatus(await sendReceipt(b2, x2.paymentId), 200);
    const a1 = await admin1();
    const amount = Number(depositTiyn / 100n);
    await a1
      .post(
        `/api/v1/admin/manual-transfers/${x1.transfer.id}/confirm`,
        { receivedTenge: amount, bankRef: 'OP-7', seenInStatement: true },
        key(),
      )
      .expect(200);
    expectStatus(
      await a1.post(
        `/api/v1/admin/manual-transfers/${x2.transfer.id}/confirm`,
        { receivedTenge: amount, bankRef: 'OP-7', seenInStatement: true },
        key(),
      ),
      409,
      'BANK_REF_ALREADY_USED',
    );

    // Own payment: refused before anything changes (the database refuses it as well).
    const svc = ctx.get(ManualTransfersService);
    await expect(
      svc.confirm({ userId: ids.buyer6!, ip: '127.0.0.1' }, x2.transfer.id, {
        receivedTenge: amount,
        bankRef: 'OP-8',
      }),
    ).rejects.toMatchObject({ code: 'OWN_PAYMENT_DECISION' });
    await expect(
      svc.reject({ userId: ids.buyer6!, ip: '127.0.0.1' }, x2.transfer.id, { reason: 'UNREADABLE' }),
    ).rejects.toMatchObject({ code: 'OWN_PAYMENT_DECISION' });

    // The анкета was withdrawn for a re-check: no admission until it is verified again.
    await ctx.prisma.personProfile.update({ where: { userId: ids.buyer6 }, data: { kycStatus: 'PENDING' } });
    expectStatus(
      await a1.post(
        `/api/v1/admin/manual-transfers/${x2.transfer.id}/confirm`,
        { receivedTenge: amount, bankRef: 'OP-8', seenInStatement: true },
        key(),
      ),
      409,
      'KYC_REQUIRED',
    );
    await ctx.prisma.personProfile.update({ where: { userId: ids.buyer6 }, data: { kycStatus: 'VERIFIED' } });

    // Two administrators confirm the same receipt at once: one decision, one admission, one ledger entry.
    const both = await Promise.all([
      a1.post(
        `/api/v1/admin/manual-transfers/${x2.transfer.id}/confirm`,
        { receivedTenge: amount, bankRef: 'OP-9', seenInStatement: true },
        key(),
      ),
      (await admin2()).post(
        `/api/v1/admin/manual-transfers/${x2.transfer.id}/confirm`,
        { receivedTenge: amount, bankRef: 'OP-10', seenInStatement: true },
        key(),
      ),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(
      await ctx.prisma.journalEntry.count({ where: { type: 'DEPOSIT_IN', refId: x2.participationId } }),
    ).toBe(1);
    expect(
      (await ctx.prisma.participation.findUniqueOrThrow({ where: { id: x2.participationId } })).status,
    ).toBe('ADMITTED');
    await reconciled();
  });

  it('a wrong amount that did arrive is credited and returned to the balance (S26); the advance is then paid from the balance', async () => {
    await setRequisites();
    const b = await login(B1);
    const { participationId, paymentId, transfer } = await openTransfer(b, B1[1]);
    expectStatus(await sendReceipt(b, paymentId), 200);
    const a1 = await admin1();
    const more = Number(depositTiyn / 100n) + 100_000;
    const r = await a1
      .post(
        `/api/v1/admin/manual-transfers/${transfer.id}/confirm`,
        { receivedTenge: more, bankRef: 'OP-55', seenInStatement: true },
        key(),
      )
      .expect(200);
    expect(r.body.status).toBe('CONFIRMED');
    await drain(ctx);
    // Not admitted; the money is on the balance at once (no bank refund in this mode).
    expect(
      (await ctx.prisma.participation.findUniqueOrThrow({ where: { id: participationId } })).status,
    ).toBe('PENDING_PAYMENT');
    const refund = await ctx.prisma.refund.findFirstOrThrow({ where: { paymentId } });
    expect(refund).toMatchObject({
      destination: 'BALANCE',
      status: 'SUCCEEDED',
      amountTiyn: BigInt(more) * 100n,
    });
    expect(await balances(ids.buyer5!)).toEqual({ availableTiyn: BigInt(more) * 100n, frozenTiyn: 0n });
    expect(await ctx.prisma.depositAgreement.count({ where: { paymentId } })).toBe(0);
    expect(
      await ctx.prisma.notification.count({ where: { userId: ids.buyer5, type: 'REFUND_TO_BALANCE' } }),
    ).toBe(1);
    await reconciled();

    // The advance from the balance: one SMS code, admission at once, no receipt.
    const st = await b.get(`/api/v1/auctions/${auctionId}/participation?lang=ru`).expect(200);
    expect(st.body.availableTiyn).toBe(more * 100);
    const c = await code(b, `/api/v1/participations/${participationId}/deposit/from-balance/code`, B1[1]);
    expect(
      (await ctx.prisma.demoSms.findFirstOrThrow({ where: { phone: B1[1] }, orderBy: { createdAt: 'desc' } }))
        .text,
    ).toContain('с баланса');
    const k = key();
    const paid = await b
      .post(`/api/v1/participations/${participationId}/deposit/from-balance?lang=ru`, { code: c }, k)
      .expect(200);
    expect(paid.body).toMatchObject({ status: 'PAID', accepted: true });
    expect(
      (
        await b
          .post(`/api/v1/participations/${participationId}/deposit/from-balance?lang=ru`, { code: c }, k)
          .expect(200)
      ).body,
    ).toEqual(paid.body);
    expect(
      (await ctx.prisma.participation.findUniqueOrThrow({ where: { id: participationId } })).status,
    ).toBe('ADMITTED');
    expect(await balances(ids.buyer5!)).toEqual({ availableTiyn: 100_000_00n, frozenTiyn: depositTiyn });
    expect(await ctx.prisma.journalEntry.count({ where: { type: 'DEPOSIT_FROM_BALANCE' } })).toBe(1);
    await drain(ctx);
    expect(await ctx.prisma.depositAgreement.count({ where: { paymentId: paid.body.paymentId } })).toBe(1);
    await reconciled();
  });

  it('pays the advance from the balance with the same code as the application; a short balance and an open receipt are refused', async () => {
    await setRequisites();
    // Buyer 2 has money on the balance from an earlier, refused transfer (the S26 path).
    const b2 = await login(B2);
    const prior = await openTransfer(b2, B2[1]);
    expectStatus(await sendReceipt(b2, prior.paymentId), 200);
    const a1 = await admin1();
    await a1
      .post(
        `/api/v1/admin/manual-transfers/${prior.transfer.id}/confirm`,
        { receivedTenge: 1000, bankRef: 'OP-SHORT', seenInStatement: true },
        key(),
      )
      .expect(200);
    await drain(ctx);
    expect(await balances(ids.buyer6!)).toEqual({ availableTiyn: 1000_00n, frozenTiyn: 0n });
    // Too little on the balance: the error says so, the application stays and a transfer is still possible.
    const c = await code(
      b2,
      `/api/v1/participations/${prior.participationId}/deposit/from-balance/code`,
      B2[1],
    );
    expectStatus(
      await b2.post(
        `/api/v1/participations/${prior.participationId}/deposit/from-balance`,
        { code: c },
        key(),
      ),
      409,
      'INSUFFICIENT_BALANCE',
    );

    // Buyer 1: enough money arrives on the balance, then applies and pays with one code.
    const b1 = await login(B1);
    const x = await openTransfer(b1, B1[1]);
    expectStatus(await sendReceipt(b1, x.paymentId), 200);
    await a1
      .post(
        `/api/v1/admin/manual-transfers/${x.transfer.id}/confirm`,
        { receivedTenge: Number(depositTiyn / 100n) * 2, bankRef: 'OP-DOUBLE', seenInStatement: true },
        key(),
      )
      .expect(200);
    await drain(ctx);
    expect((await balances(ids.buyer5!)).availableTiyn).toBe(depositTiyn * 2n);
    // A second auction to apply to with the balance: the lot waiting for moderation is published for this test.
    const other = await secondAuction();
    ctx.clock.advance(61_000);
    await b1.post(`/api/v1/auctions/${other.id}/participation/code`, { payFrom: 'BALANCE' }).expect(200);
    const one = await lastCode(ctx, B1[1]);
    const r = await b1
      .post(`/api/v1/auctions/${other.id}/participation?lang=ru`, {
        ...ACCEPT,
        code: one,
        payFrom: 'BALANCE',
      })
      .expect(200);
    expect(r.body.payment).toMatchObject({ status: 'PAID', accepted: true });
    expect((await ctx.prisma.participation.findUniqueOrThrow({ where: { id: r.body.id } })).status).toBe(
      'ADMITTED',
    );
    expect((await balances(ids.buyer5!)).availableTiyn).toBe(depositTiyn);
    await reconciled();
  });

  it('paying from the balance closes an unsent transfer, but not one whose receipt is on review; parallel clicks charge once', async () => {
    await setRequisites();
    const b = await login(B1);
    // Money on the balance from a listing that was confirmed with too much (S26 path).
    const x = await openTransfer(b, B1[1]);
    expectStatus(await sendReceipt(b, x.paymentId), 200);
    const a1 = await admin1();
    await a1
      .post(
        `/api/v1/admin/manual-transfers/${x.transfer.id}/confirm`,
        { receivedTenge: Number(depositTiyn / 100n) + 1, bankRef: 'OP-PLUS', seenInStatement: true },
        key(),
      )
      .expect(200);
    await drain(ctx);

    // A new transfer is opened and its receipt sent: the balance cannot be used meanwhile.
    const again = await b.post(`/api/v1/participations/${x.participationId}/deposit`, {}, key()).expect(200);
    expectStatus(await sendReceipt(b, again.body.paymentId), 200);
    let c = await code(b, `/api/v1/participations/${x.participationId}/deposit/from-balance/code`, B1[1]);
    expectStatus(
      await b.post(`/api/v1/participations/${x.participationId}/deposit/from-balance`, { code: c }, key()),
      409,
      'RECEIPT_ON_REVIEW',
    );
    const t2 = await ctx.prisma.manualTransfer.findUniqueOrThrow({
      where: { paymentId: again.body.paymentId },
    });
    await a1
      .post(`/api/v1/admin/manual-transfers/${t2.id}/reject`, { reason: 'NOT_IN_STATEMENT' }, key())
      .expect(200);

    // A rejected (not yet failed) transfer is closed when the balance pays; two parallel clicks pay once.
    c = await code(b, `/api/v1/participations/${x.participationId}/deposit/from-balance/code`, B1[1]);
    const res = await Promise.all([
      b.post(`/api/v1/participations/${x.participationId}/deposit/from-balance`, { code: c }, key()),
      b.post(`/api/v1/participations/${x.participationId}/deposit/from-balance`, { code: c }, key()),
    ]);
    expect(res.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await ctx.prisma.journalEntry.count({ where: { type: 'DEPOSIT_FROM_BALANCE' } })).toBe(1);
    expect((await ctx.prisma.manualTransfer.findUniqueOrThrow({ where: { id: t2.id } })).status).toBe(
      'CANCELLED',
    );
    expect(await balances(ids.buyer5!)).toEqual({ availableTiyn: 100n, frozenTiyn: depositTiyn });
    await reconciled();
  });

  it('AT47: an unsent receipt expires; a late review alerts once; cancelling is possible only before the receipt', async () => {
    await setRequisites();
    const b1 = await login(B1);
    const x1 = await openTransfer(b1, B1[1]);
    const b2 = await login(B2);
    const x2 = await openTransfer(b2, B2[1]);
    expectStatus(await sendReceipt(b2, x2.paymentId), 200);
    expectStatus(
      await b2.post(`/api/v1/payments/${x2.paymentId}/transfer/cancel`),
      409,
      'TRANSFER_WRONG_STATE',
    );
    // Cancel: only before the receipt; the payment fails, a new transfer can be opened later.
    const b3 = await login(B3);
    const x3 = await openTransfer(b3, B3[1]);
    expect((await b3.post(`/api/v1/payments/${x3.paymentId}/transfer/cancel`).expect(200)).body.status).toBe(
      'CANCELLED',
    );
    expect((await ctx.prisma.payment.findUniqueOrThrow({ where: { id: x3.paymentId } })).status).toBe(
      'FAILED',
    );

    // Review is late: one alert to the payer and the admins, one task, however many sweeps run.
    ctx.clock.advance(DEFAULT_MANUAL_PAYMENTS.reviewHours * HOUR + 60_000);
    const svc = ctx.get(ManualTransfersService);
    expect((await svc.sweep()).overdue).toBe(1);
    expect((await svc.sweep()).overdue).toBe(0);
    await drain(ctx);
    expect(
      await ctx.prisma.notification.count({ where: { userId: ids.buyer6, type: 'RECEIPT_DELAYED' } }),
    ).toBe(1);
    expect(
      await ctx.prisma.notification.count({ where: { userId: ids.admin1, type: 'RECEIPT_OVERDUE' } }),
    ).toBe(1);
    expect(await ctx.prisma.adminTask.count({ where: { type: 'RECEIPT_OVERDUE', status: 'OPEN' } })).toBe(1);
    const a1 = await admin1();
    expect((await a1.get('/api/v1/admin/manual-transfers/counters').expect(200)).body).toMatchObject({
      onReview: 1,
      overdue: 1,
    });
    // The monitoring sees the same numbers (alert ReceiptsOverdue); no money came by transfer yet.
    expect(await ctx.get(OpsMetricsService).snapshot()).toMatchObject({
      receiptsOnReview: 1,
      receiptsOverdue: 1,
      bankCheckAgeSeconds: -1,
    });
    // The overdue task is on the deal board as well.
    const board = await a1.get('/api/v1/admin/deals').expect(200);
    expect(JSON.stringify(board.body)).toContain('RECEIPT_OVERDUE');

    // No receipt within 24 hours: the transfer expires, the payment fails, nothing moved in the ledger.
    ctx.clock.advance(DEFAULT_MANUAL_PAYMENTS.awaitReceiptHours * HOUR);
    expect((await svc.sweep()).expired).toBe(1);
    expect(
      await ctx.prisma.manualTransfer.findUniqueOrThrow({ where: { id: x1.transfer.id } }),
    ).toMatchObject({ status: 'EXPIRED' });
    expect((await ctx.prisma.payment.findUniqueOrThrow({ where: { id: x1.paymentId } })).status).toBe(
      'FAILED',
    );
    expectStatus(await sendReceipt(b1, x1.paymentId), 409, 'TRANSFER_WRONG_STATE');
    await reconciled();
  });

  it('AT48: no new receipt after the deadline; the stop of applications waits for receipts on review, but not past the boundary', async () => {
    await setRequisites();
    const b1 = await login(B1);
    const x1 = await openTransfer(b1, B1[1]);
    expectStatus(await sendReceipt(b1, x1.paymentId), 200);
    const b2 = await login(B2);
    const x2 = await openTransfer(b2, B2[1]);
    const closes = new Date(startsAt.getTime() - 24 * HOUR);

    // After «stop − review time» no new receipt and no new transfer.
    setClock(new Date(closes.getTime() - DEFAULT_MANUAL_PAYMENTS.reviewHours * HOUR + 60_000));
    expectStatus(await sendReceipt(b2, x2.paymentId), 409, 'RECEIPT_DEADLINE_PASSED');

    // At the stop: the receipt of buyer 1 is still on review, so the book stays open…
    setClock(new Date(closes.getTime() + 1000));
    const engine = ctx.get(AuctionEngine);
    expect(await engine.closeBook(auctionId)).toBe(false);
    expect((await ctx.prisma.auction.findUniqueOrThrow({ where: { id: auctionId } })).status).toBe(
      'SCHEDULED',
    );
    // …and the confirmation still admits (the receipt came in time).
    const a1 = await admin1();
    await a1
      .post(
        `/api/v1/admin/manual-transfers/${x1.transfer.id}/confirm`,
        { receivedTenge: Number(depositTiyn / 100n), bankRef: 'OP-IN-TIME', seenInStatement: true },
        key(),
      )
      .expect(200);
    expect(
      (await ctx.prisma.participation.findUniqueOrThrow({ where: { id: x1.participationId } })).status,
    ).toBe('ADMITTED');
    expect(await engine.closeBook(auctionId)).toBe(true);
    expect((await ctx.prisma.auction.findUniqueOrThrow({ where: { id: auctionId } })).status).toBe('READY');
    await reconciled();
  });

  it('AT48: past the boundary the book closes; a late confirmation is credited and returned to the balance (S26)', async () => {
    await setRequisites();
    const b1 = await login(B1);
    const x1 = await openTransfer(b1, B1[1]);
    expectStatus(await sendReceipt(b1, x1.paymentId), 200);
    const grace = DEFAULT_MANUAL_PAYMENTS.closeBookGraceMinutes * 60_000;
    setClock(new Date(startsAt.getTime() - grace + 1000));
    const engine = ctx.get(AuctionEngine);
    expect(await engine.closeBook(auctionId)).toBe(true);
    const a = await ctx.prisma.auction.findUniqueOrThrow({ where: { id: auctionId } });
    expect(['READY', 'CANCELLED_NO_QUORUM']).toContain(a.status);
    const a1 = await admin1();
    await a1
      .post(
        `/api/v1/admin/manual-transfers/${x1.transfer.id}/confirm`,
        { receivedTenge: Number(depositTiyn / 100n), bankRef: 'OP-LATE', seenInStatement: true },
        key(),
      )
      .expect(200);
    await drain(ctx);
    expect(
      (await ctx.prisma.participation.findUniqueOrThrow({ where: { id: x1.participationId } })).status,
    ).not.toBe('ADMITTED');
    expect(await balances(ids.buyer5!)).toEqual({ availableTiyn: depositTiyn, frozenTiyn: 0n });
    expect(await ctx.prisma.depositAgreement.count({ where: { paymentId: x1.paymentId } })).toBe(0);
    await reconciled();
  });

  it("the seller's guarantee deposit: by transfer with the code, refunded to the balance, then paid from the balance", async () => {
    await setRequisites();
    const seller = await login(SELLER);
    const created = await seller
      .post('/api/v1/seller/lots', {
        category: 'APARTMENT',
        city: 'Алматы',
        addressFull: 'Алматы, ул. Сатпаева 30, кв. 7',
        addressPublic: 'Бостандыкский р-н, ул. Сатпаева',
        attrs: { cadastralNumber: '20:316:100:901', areaM2: '48,5', rooms: 2, floor: 3, floorsTotal: 9 },
        proposedBaseTenge: '28000000',
        selfAdvertising: false,
        sourceLang: 'ru',
        title: 'Двухкомнатная квартира на Сатпаева',
        description: 'Светлая квартира рядом с метро, документы готовы к сделке.',
      })
      .expect(201);
    const draft = { id: created.body.id as string };
    // A new payment needs the code that accepts the guarantee deposit terms.
    expectStatus(
      await seller.post(`/api/v1/lots/${draft.id}/listing-fee/pay`, {}, key()),
      400,
      'TERMS_CODE_REQUIRED',
    );
    const c = await code(seller, `/api/v1/lots/${draft.id}/listing-fee/code`, SELLER[1]);
    expect(
      (
        await ctx.prisma.demoSms.findFirstOrThrow({
          where: { phone: SELLER[1] },
          orderBy: { createdAt: 'desc' },
        })
      ).text,
    ).toContain('гарантийного взноса');
    const p = await seller
      .post(`/api/v1/lots/${draft.id}/listing-fee/pay?lang=ru`, { code: c }, key())
      .expect(200);
    expect(p.body.redirectUrl).toMatch(/\/pay\//);
    const paymentId = p.body.paymentId as string;
    // Continuing the open transfer needs no new code.
    expect(
      (await seller.post(`/api/v1/lots/${draft.id}/listing-fee/pay`, {}, key()).expect(200)).body.paymentId,
    ).toBe(paymentId);
    expect(
      await ctx.prisma.consent.count({
        where: { userId: ids.seller, documentType: 'SELLER_AGREEMENT', method: 'SMS_CODE' },
      }),
    ).toBe(1);

    expectStatus(await sendReceipt(seller, paymentId, 'Продавцов Продавец'), 200);
    const t = await ctx.prisma.manualTransfer.findUniqueOrThrow({ where: { paymentId } });
    const fee = await ctx.prisma.listingFee.findFirstOrThrow({ where: { lotId: draft.id } });
    const a1 = await admin1();
    await a1
      .post(
        `/api/v1/admin/manual-transfers/${t.id}/confirm`,
        { receivedTenge: Number(fee.amountTiyn / 100n), bankRef: 'OP-FEE', seenInStatement: true },
        key(),
      )
      .expect(200);
    await drain(ctx);
    expect((await ctx.prisma.listingFee.findUniqueOrThrow({ where: { id: fee.id } })).status).toBe('PAID');
    expect(await ctx.prisma.depositAgreement.findUniqueOrThrow({ where: { paymentId } })).toMatchObject({
      kind: 'SELLER_DEPOSIT',
      lotId: draft.id,
    });
    await reconciled();

    // «Вернуть взнос» on a draft: back to the balance at once.
    await seller.post(`/api/v1/lots/${draft.id}/listing-fee/refund`, {}, key()).expect(200);
    await drain(ctx);
    expect(await ctx.prisma.refund.findFirstOrThrow({ where: { paymentId } })).toMatchObject({
      destination: 'BALANCE',
      status: 'SUCCEEDED',
    });
    expect((await balances(ids.seller!)).availableTiyn).toBeGreaterThanOrEqual(fee.amountTiyn);
    await reconciled();

    // The same deposit again, from the balance with one code.
    const view = await seller.get(`/api/v1/lots/${draft.id}/listing-fee`).expect(200);
    expect(BigInt(view.body.availableTiyn)).toBeGreaterThanOrEqual(fee.amountTiyn);
    const bc = await code(seller, `/api/v1/lots/${draft.id}/listing-fee/pay-from-balance/code`, SELLER[1]);
    const paid = await seller
      .post(`/api/v1/lots/${draft.id}/listing-fee/pay-from-balance?lang=ru`, { code: bc }, key())
      .expect(200);
    expect(paid.body).toMatchObject({ status: 'PAID', accepted: true });
    expect(await ctx.prisma.journalEntry.count({ where: { type: 'LISTING_FEE_FROM_BALANCE' } })).toBe(1);
    await reconciled();
  });

  it('AT49: the loser of an auction gets the advance on the balance at once and pays the next application with it, without a receipt', async () => {
    await setRequisites();
    const a1 = await admin1();
    const pay = async (who: readonly [string, string], ref: string) => {
      const b = await login(who);
      const x = await openTransfer(b, who[1]);
      expectStatus(await sendReceipt(b, x.paymentId), 200);
      await a1
        .post(
          `/api/v1/admin/manual-transfers/${x.transfer.id}/confirm`,
          { receivedTenge: Number(depositTiyn / 100n), bankRef: ref, seenInStatement: true },
          key(),
        )
        .expect(200);
      return { b, ...x };
    };
    const winner = await pay(B1, 'OP-W1');
    const loser = await pay(B2, 'OP-L1');
    await drain(ctx);

    // The auction: applications stop, the session starts, buyer 5 bids the start price, the timer runs out.
    const engine = ctx.get(AuctionEngine);
    const a = await ctx.prisma.auction.findUniqueOrThrow({ where: { id: auctionId } });
    setClock(new Date(a.admissionClosesAt!.getTime() + 1000));
    await engine.tick();
    setClock(new Date(startsAt.getTime() + 1500));
    await engine.tick();
    const b1 = await login(B1);
    const v = (await ctx.prisma.auction.findUniqueOrThrow({ where: { id: auctionId } })).version;
    await b1
      .post(`/api/v1/auctions/${auctionId}/bids`, { expectedVersion: v, amountTenge: Number(a.startPriceTenge) }, key())
      .expect(201);
    ctx.clock.advance(50_001);
    expect(await engine.tick()).toBe(1);
    await drain(ctx);
    expect((await ctx.prisma.auction.findUniqueOrThrow({ where: { id: auctionId } })).status).toBe('FINISHED');

    // The loser: on the available balance at once, no bank refund; the winner's advance goes on to the deal.
    expect(await ctx.prisma.refund.findFirstOrThrow({ where: { paymentId: loser.paymentId } })).toMatchObject({
      destination: 'BALANCE',
      status: 'SUCCEEDED',
    });
    expect(await balances(ids.buyer6!)).toEqual({ availableTiyn: depositTiyn, frozenTiyn: 0n });
    expect(
      (await ctx.prisma.participation.findUniqueOrThrow({ where: { id: winner.participationId } })).status,
    ).toBe('APPLIED_TO_DEAL');
    expect(
      await ctx.prisma.notification.count({ where: { userId: ids.buyer6, type: 'REFUND_TO_BALANCE' } }),
    ).toBe(1);
    await reconciled();

    // The next auction: the application and the advance with one code from the balance — admitted without a receipt.
    const other = await secondAuction();
    // The first session is over, so the next one is set two days ahead of the current clock.
    const next = new Date(ctx.clock.now().getTime() + 48 * HOUR);
    await ctx.prisma.auction.update({
      where: { id: other.id },
      data: {
        startsAt: next,
        firstBidDeadlineAt: new Date(next.getTime() + 30 * 60_000),
        admissionClosesAt: new Date(next.getTime() - 24 * HOUR),
      },
    });
    const b2 = await login(B2);
    ctx.clock.advance(61_000);
    await b2.post(`/api/v1/auctions/${other.id}/participation/code`, { payFrom: 'BALANCE' }).expect(200);
    const r = await b2
      .post(`/api/v1/auctions/${other.id}/participation?lang=ru`, {
        ...ACCEPT,
        code: await lastCode(ctx, B2[1]),
        payFrom: 'BALANCE',
      })
      .expect(200);
    expect(r.body.payment).toMatchObject({ status: 'PAID', accepted: true });
    expect((await ctx.prisma.participation.findUniqueOrThrow({ where: { id: r.body.id } })).status).toBe(
      'ADMITTED',
    );
    expect(await ctx.prisma.manualTransfer.count({ where: { userId: ids.buyer6 } })).toBe(1); // only the first one
    expect(await balances(ids.buyer6!)).toEqual({ availableTiyn: 0n, frozenTiyn: depositTiyn });
    await reconciled();
  });

  it('AT49: a payout is sent by hand: reveal is audited, «Отправлено» needs the operation and the bank proof, «Не прошло» returns the money', async () => {
    await setRequisites();
    // Money on the balance (S26 path), payout requisites, the 24-hour pause after setting them.
    const b = await login(B1);
    const x = await openTransfer(b, B1[1]);
    expectStatus(await sendReceipt(b, x.paymentId), 200);
    let a1 = await admin1();
    await a1
      .post(
        `/api/v1/admin/manual-transfers/${x.transfer.id}/confirm`,
        { receivedTenge: 5000, bankRef: 'OP-P1', seenInStatement: true },
        key(),
      )
      .expect(200);
    await drain(ctx);
    const rc = await code(b, '/api/v1/me/requisites/code', B1[1]);
    await b
      .post('/api/v1/me/requisites', { type: 'IBAN', value: 'KZ86125KZT5004100100', code: rc })
      .expect(200);
    ctx.clock.advance(24 * HOUR + 60_000);
    const s = await login(B1);
    a1 = await admin1();

    const requestPayout = async (amountTiyn: number) => {
      const c = await code(s, '/api/v1/me/payouts/code', B1[1], { amountTiyn: String(amountTiyn) });
      const r = await s
        .post('/api/v1/me/payouts', { amountTiyn: String(amountTiyn), code: c }, key())
        .expect(200);
      const ap = await a1
        .post(`/api/v1/admin/payouts/${r.body.id}/approve`, { reason: 'Возврат остатка' }, key())
        .expect(200);
      await (
        await admin2()
      )
        .post(`/api/v1/admin/approvals/${ap.body.approvalId}/decide`, { approve: true }, key())
        .expect(200);
      await drain(ctx);
      return r.body.id as string;
    };

    const payoutId = await requestPayout(3000_00);
    const mp = await ctx.prisma.manualPayout.findUniqueOrThrow({ where: { payoutId } });
    expect(mp).toMatchObject({ status: 'TODO', amountTiyn: 3000_00n });
    expect((await ctx.prisma.payout.findUniqueOrThrow({ where: { id: payoutId } })).status).toBe('APPROVED');
    expect((await s.get('/api/v1/me/payouts').expect(200)).body[0]).toMatchObject({
      id: payoutId,
      dueAt: expect.any(String),
    });
    const list = await a1.get('/api/v1/admin/manual-payouts').expect(200);
    expect(list.body.items).toEqual([
      expect.objectContaining({ id: mp.id, requisitesMasked: expect.stringContaining('*'), status: 'TODO' }),
    ]);
    expect(JSON.stringify(list.body)).not.toContain('KZ86125KZT5004100100');
    const rev = await a1.post(`/api/v1/admin/manual-payouts/${mp.id}/reveal`).expect(200);
    expect(rev.body.value).toBe('KZ86125KZT5004100100');
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'PII_VIEWED', targetId: mp.id } })).toBe(1);

    // A user file is not a bank proof; the admin's BANK_PROOF upload is.
    const userFile = await upload(s);
    expectStatus(
      await a1.post(
        `/api/v1/admin/manual-payouts/${mp.id}/sent`,
        { bankRef: 'OUT-1', proofFileId: userFile },
        key(),
      ),
      400,
    );
    const proof = await a1.agent
      .post('/api/v1/admin/files')
      .set('X-CSRF-Token', a1.csrf())
      .field('kind', 'BANK_PROOF')
      .attach('file', jpeg, 'proof.jpg')
      .expect(201);
    const k = key();
    await a1
      .post(`/api/v1/admin/manual-payouts/${mp.id}/sent`, { bankRef: 'OUT-1', proofFileId: proof.body.id }, k)
      .expect(200);
    await a1
      .post(`/api/v1/admin/manual-payouts/${mp.id}/sent`, { bankRef: 'OUT-1', proofFileId: proof.body.id }, k)
      .expect(200);
    expect((await ctx.prisma.payout.findUniqueOrThrow({ where: { id: payoutId } })).status).toBe('SENT');
    expect(await ctx.prisma.journalEntry.count({ where: { type: 'PAYOUT', refId: payoutId } })).toBe(1);
    expectStatus(
      await a1.post(`/api/v1/admin/manual-payouts/${mp.id}/failed`, { reason: 'Счёт закрыт' }, key()),
      409,
      'MANUAL_PAYOUT_WRONG_STATE',
    );
    await drain(ctx);
    expect(
      await ctx.prisma.notification.count({ where: { userId: ids.buyer5, type: 'PAYOUT_SENT_MANUAL' } }),
    ).toBe(1);
    expect((await s.get('/api/v1/me/payouts').expect(200)).body[0]).toMatchObject({
      status: 'SENT',
      bankRef: 'OUT-1',
    });
    expect(await balances(ids.buyer5!)).toEqual({ availableTiyn: 2000_00n, frozenTiyn: 0n });

    // Overdue: one alert to the admins.
    const second = await requestPayout(1000_00);
    const mp2 = await ctx.prisma.manualPayout.findUniqueOrThrow({ where: { payoutId: second } });
    ctx.clock.advance(DEFAULT_MANUAL_PAYMENTS.payoutHours * HOUR + 60_000);
    const pays = ctx.get(ManualPayoutsService);
    expect(await pays.sweepOverdue()).toBe(1);
    expect(await pays.sweepOverdue()).toBe(0);
    // Monitoring (alerts ManualPayoutsOverdue and BankStatementCheckStale): no statement check since the first
    // confirmed transfer two days ago.
    const ops = await ctx.get(OpsMetricsService).snapshot();
    expect(ops).toMatchObject({ manualPayoutsTodo: 1, manualPayoutsOverdue: 1 });
    expect(ops.bankCheckAgeSeconds).toBeGreaterThanOrEqual(48 * 3600);
    await drain(ctx);
    a1 = await admin1(); // the admin session does not last a day
    expect(
      await ctx.prisma.notification.count({ where: { userId: ids.admin1, type: 'MANUAL_PAYOUT_OVERDUE' } }),
    ).toBe(1);

    // «Не прошло»: the money is available again, the user is told why.
    await a1
      .post(`/api/v1/admin/manual-payouts/${mp2.id}/failed`, { reason: 'Счёт получателя закрыт' }, key())
      .expect(200);
    await drain(ctx);
    expect((await ctx.prisma.payout.findUniqueOrThrow({ where: { id: second } })).status).toBe('FAILED');
    expect(await balances(ids.buyer5!)).toEqual({ availableTiyn: 2000_00n, frozenTiyn: 0n });
    expect(
      await ctx.prisma.notification.count({
        where: { userId: ids.buyer5, type: 'PAYOUT_FAILED_REQUISITES' },
      }),
    ).toBe(1);
    expect((await s.get('/api/v1/me/payouts').expect(200)).body[0]).toMatchObject({
      status: 'FAILED',
      closeReason: 'Счёт получателя закрыт',
    });
    await reconciled();
  });

  it('AT50: recipient requisites change only by the owner with a code and a second administrator; the bank balance check stops payouts on a difference', async () => {
    const owner = await adminLogin(ctx, OWNER_IIN);
    const a1 = await admin1();
    expect((await a1.get('/api/v1/admin/operator/payment-requisites').expect(200)).body).toMatchObject({
      filled: false,
      pending: null,
    });
    // Not the owner → refused.
    await a1.post('/api/v1/admin/operator/payment-requisites/code').expect(403);
    ctx.clock.advance(61_000);
    await owner.post('/api/v1/admin/operator/payment-requisites/code').expect(200);
    const c = await lastCode(ctx, OWNER_PHONE);
    // Validation: a broken IBAN is refused before anything is stored.
    await owner
      .put('/api/v1/admin/operator/payment-requisites', {
        requisites: { ...REQUISITES, iban: 'KZ00125KZT5004100100' },
        code: c,
        reason: 'Первичное заполнение',
      })
      .expect(400);
    const req = await owner
      .put('/api/v1/admin/operator/payment-requisites', {
        requisites: REQUISITES,
        code: c,
        reason: 'Первичное заполнение',
      })
      .expect(200);
    expect(req.body.status).toBe('PENDING');
    // Still not in force: no transfer can open yet.
    expect((await a1.get('/api/v1/admin/operator/payment-requisites').expect(200)).body).toMatchObject({
      filled: false,
      pending: { approvalId: req.body.approvalId },
    });
    expectStatus(
      await owner.post(`/api/v1/admin/approvals/${req.body.approvalId}/decide`, { approve: true }, key()),
      403,
      'APPROVAL_SAME_ADMIN',
    );
    await a1
      .post(`/api/v1/admin/approvals/${req.body.approvalId}/decide`, { approve: true }, key())
      .expect(200);
    const view = await a1.get('/api/v1/admin/operator/payment-requisites').expect(200);
    expect(view.body).toMatchObject({ filled: true, current: { iban: REQUISITES.iban }, pending: null });
    const audit = await ctx.prisma.auditEvent.findFirstOrThrow({
      where: { action: 'PAYMENT_REQUISITES_CHANGED' },
    });
    expect(JSON.stringify(audit.dataJson)).not.toContain(REQUISITES.iban);
    await drain(ctx);
    expect(
      await ctx.prisma.notification.count({ where: { type: 'PAYMENT_REQUISITES_CHANGED' } }),
    ).toBeGreaterThanOrEqual(3);

    // One confirmed transfer: the money on the account by the books grows by exactly that amount. (The demo seed
    // also holds card payments of the simulator in the same clearing account, so the base is read first.)
    const far = new Date(Date.now() + 10 * 24 * HOUR);
    const before = await ledger().clearingAt(far);
    const b = await login(B1);
    const x = await openTransfer(b, B1[1]);
    expectStatus(await sendReceipt(b, x.paymentId), 200);
    await a1
      .post(
        `/api/v1/admin/manual-transfers/${x.transfer.id}/confirm`,
        { receivedTenge: Number(depositTiyn / 100n), bankRef: 'OP-B1', seenInStatement: true },
        key(),
      )
      .expect(200);
    const books = await ledger().clearingAt(far);
    expect(books - before).toBe(depositTiyn);
    const today = new Date(ctx.clock.now().getTime() + 5 * HOUR).toISOString().slice(0, 10);
    const statement = Number(books / 100n);
    const okCheck = await a1
      .post('/api/v1/admin/finance/bank-balance', { date: today, balanceTenge: statement })
      .expect(200);
    expect(okCheck.body).toMatchObject({ ok: true, differenceTiyn: 0 });
    await reconciled();
    // /metrics: the statement was just checked; the queues of this mode are reported, without personal data.
    const text = (await request(ctx.http).get('/metrics').expect(200)).text;
    const metric = (name: string) => Number(text.split('\n').find((l) => l.startsWith(`${name} `))?.split(' ')[1]);
    expect(metric('jso_bank_balance_check_age_seconds')).toBeLessThan(60);
    expect(metric('jso_receipts_on_review')).toBe(0);
    expect(metric('jso_receipts_overdue')).toBe(0);
    expect(metric('jso_manual_payouts_todo')).toBe(0);
    expect(metric('jso_manual_payouts_overdue')).toBe(0);
    expect(text).not.toContain(REQUISITES.iban);
    const bad = await a1
      .post('/api/v1/admin/finance/bank-balance', { date: today, balanceTenge: statement - 1000 })
      .expect(200);
    expect(bad.body).toMatchObject({ ok: false, differenceTiyn: -100_000 });
    expect((await ledger().reconcile()).ok).toBe(false);
    await drain(ctx);
    expect(
      await ctx.prisma.notification.count({ where: { userId: ids.owner, type: 'LEDGER_MISMATCH' } }),
    ).toBe(1);
    // A corrected entry for the same day clears the stop.
    await a1.post('/api/v1/admin/finance/bank-balance', { date: today, balanceTenge: statement }).expect(200);
    await reconciled();
  });

  it('the settings of this mode are validated and kept in the database', async () => {
    const owner = await adminLogin(ctx, OWNER_IIN);
    await owner
      .put('/api/v1/admin/settings/manualPayments', {
        value: { ...DEFAULT_MANUAL_PAYMENTS, reviewHours: 0 },
        reason: 'тест',
      })
      .expect(400);
    await owner
      .put('/api/v1/admin/settings/manualPayments', {
        value: { ...DEFAULT_MANUAL_PAYMENTS, reviewHours: 4, workHours: { from: '09:00', to: '18:00' } },
        reason: 'Рабочее время',
      })
      .expect(200);
    ctx.get(SettingsService).invalidate();
    expect((await ctx.get(SettingsService).get('manualPayments')).reviewHours).toBe(4);
  });
});
