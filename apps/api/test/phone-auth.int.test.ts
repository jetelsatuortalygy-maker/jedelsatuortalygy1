// Stage 14 («до ТОО», docs/09 §1): sign-in by phone, the анкета checked by an administrator, bans by phone / passport.
// The file runs the API with IDENTITY_PROVIDER=manual; stages 1–13 keep the simulator (test/setup-env.ts).
process.env.IDENTITY_PROVIDER = 'manual';

import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import {
  adminLogin,
  agentFor,
  createTestApp,
  drain,
  flushRedis,
  lastCode,
  resetDb,
  seedDemo,
  type Agent,
  type TestCtx,
} from './helpers';
import { CryptoService } from '../src/common/crypto/crypto.service';
import { DEMO_CADASTRAL } from '../src/seed/demo-lots';
import { seedDemoKyc } from '../src/seed/demo-kyc';

const DOCS = [
  { type: 'PUBLIC_OFFER', version: 1 },
  { type: 'PERSONAL_DATA_CONSENT', version: 1 },
  { type: 'PRIVACY_POLICY', version: 1 },
];
const ACCEPT = { acceptDepositTerms: true, acceptPublicOffer: true };
const key = () => ({ 'Idempotency-Key': randomUUID() });
// Valid test ИИН (control digit), never used by the seed.
const NEW_IIN = '900101300017';

describe('stage 14: phone sign-in and the анкета', () => {
  let ctx: TestCtx;
  let ids: Record<string, string>;
  let auctionId: string;
  let jpeg: Buffer;
  let pdf: Buffer;
  const crypto = () => ctx.get(CryptoService);

  beforeAll(async () => {
    ctx = await createTestApp();
    jpeg = await sharp({ create: { width: 640, height: 400, channels: 3, background: '#9ab' } })
      .jpeg()
      .toBuffer();
    pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
  });
  afterAll(async () => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx);
    await flushRedis(ctx);
    ids = await seedDemo(ctx);
    const a = await ctx.prisma.auction.findFirstOrThrow({
      where: { lot: { asset: { registryKey: DEMO_CADASTRAL.published } } },
    });
    auctionId = a.id;
  });

  async function requestCode(phone: string, a: Agent = agentFor(ctx)) {
    // A new code for the same number is allowed only after the resend pause.
    ctx.clock.advance(120_000);
    await a.post('/api/v1/auth/phone/code', { phone, lang: 'ru' }).expect(200);
    return { a, code: await lastCode(ctx, phone) };
  }

  async function phoneLogin(phone: string, docs = DOCS) {
    const { a, code } = await requestCode(phone);
    const r = await a
      .post('/api/v1/auth/phone/verify', {
        phone,
        code,
        lang: 'ru',
        acceptedDocuments: docs,
        fingerprint: 'fp-phone-1',
      })
      .expect(200);
    return { a, me: r.body as { id: string; isNew: boolean; kycStatus: string } };
  }

  async function upload(a: Agent, kind: string, body: Buffer, name: string): Promise<string> {
    const r = await a.agent
      .post('/api/v1/files')
      .set('X-CSRF-Token', a.csrf())
      .field('kind', kind)
      .attach('file', body, name)
      .expect(201);
    return r.body.id as string;
  }

  /** The status (and error code) of a response that was awaited outside a supertest chain. */
  function expectStatus(r: Response, status: number, code?: string): Response {
    expect({ status: r.status, code: (r.body as { code?: string }).code }).toMatchObject(
      code ? { status, code } : { status },
    );
    return r;
  }

  async function submitKyc(a: Agent, iin = NEW_IIN, fileIds?: string[]): Promise<Response> {
    const files = fileIds ?? [await upload(a, 'ID_DOC', jpeg, 'id.jpg')];
    return a.post(
      '/api/v1/me/kyc',
      { resident: true, fullName: 'Тестов Тест Тестович', iin, idDocFileIds: files },
      key(),
    );
  }

  async function verificationOf(userId: string): Promise<string> {
    const p = await ctx.prisma.personProfile.findUniqueOrThrow({ where: { userId } });
    return p.verificationId as string;
  }

  const ban = (subjectType: string, subjectHash: string) =>
    ctx.prisma.blacklistedEntity.create({
      data: {
        subjectType,
        subjectHash,
        reason: 'test',
        startsAt: new Date(),
        permanent: true,
        source: 'ADMIN',
      },
    });

  it('tells the site that identity is checked by hand, and turns off the ИИН registration', async () => {
    const meta = await agentFor(ctx).get('/api/v1/meta').expect(200);
    expect(meta.body.identity).toBe('manual');
    await agentFor(ctx)
      .post('/api/v1/auth/register/start', { iin: NEW_IIN, lang: 'ru', acceptedDocuments: DOCS })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('REGISTRATION_BY_PHONE_ONLY'));
  });

  it('AT40: a new number opens an account with consents by SMS code; the same number signs in again', async () => {
    const phone = '+77011112233';
    const { a, me } = await phoneLogin(phone);
    expect(me.isNew).toBe(true);
    expect(me.kycStatus).toBe('NONE');
    expect((await a.get('/api/v1/me').expect(200)).body.id).toBe(me.id);

    const consents = await ctx.prisma.consent.findMany({ where: { userId: me.id } });
    expect(consents.map((c) => c.documentType).sort()).toEqual(DOCS.map((d) => d.type).sort());
    for (const c of consents) {
      expect(c.method).toBe('SMS_CODE');
      expect(c.otpCodeId).toBeTruthy();
      expect(c.phoneMasked).toBe('+7701*****33');
    }
    const reg = await ctx.prisma.auditEvent.findFirst({
      where: { action: 'USER_REGISTERED', actorUserId: me.id },
    });
    expect(reg?.dataJson).toMatchObject({ method: 'PHONE' });

    const again = await phoneLogin(phone);
    expect(again.me.isNew).toBe(false);
    expect(again.me.id).toBe(me.id);
    const hash = crypto().hash('phone', phone);
    expect(await ctx.prisma.phone.count({ where: { phoneHash: hash } })).toBe(1);
    // Sign-in by phone never re-records consents that are already there.
    expect(await ctx.prisma.consent.count({ where: { userId: me.id } })).toBe(3);
  });

  it('a double click on «Войти» with a new number opens exactly one account', async () => {
    const phone = '+77011112244';
    const { code } = await requestCode(phone);
    const body = { phone, code, lang: 'ru', acceptedDocuments: DOCS };
    const [r1, r2] = await Promise.all([
      agentFor(ctx).post('/api/v1/auth/phone/verify', body),
      agentFor(ctx).post('/api/v1/auth/phone/verify', body),
    ]);
    expect([r1.status, r2.status].filter((s) => s === 200)).toHaveLength(1);
    const hash = crypto().hash('phone', phone);
    expect(await ctx.prisma.phone.count({ where: { phoneHash: hash } })).toBe(1);
    const owner = await ctx.prisma.phone.findFirstOrThrow({ where: { phoneHash: hash } });
    expect(await ctx.prisma.consent.count({ where: { userId: owner.userId } })).toBe(3);
  });

  it('a new number without the documents gets CONSENT_REQUIRED and keeps its code', async () => {
    const phone = '+77011112255';
    const { a, code } = await requestCode(phone);
    const r = await a.post('/api/v1/auth/phone/verify', { phone, code, lang: 'ru' }).expect(400);
    expect(r.body.code).toBe('CONSENT_REQUIRED');
    expect(r.body.details.documents).toHaveLength(3);
    expect(await ctx.prisma.phone.count({ where: { phoneHash: crypto().hash('phone', phone) } })).toBe(0);
    await a
      .post('/api/v1/auth/phone/verify', { phone, code, lang: 'ru', acceptedDocuments: DOCS })
      .expect(200);
  });

  it('a new offer version is accepted by the code at the next sign-in', async () => {
    const phone = '+77011112266';
    const { me } = await phoneLogin(phone);
    await ctx.prisma.legalDocument.create({
      data: {
        type: 'PUBLIC_OFFER',
        version: 2,
        lang: 'ru',
        title: 'Публичная оферта (ред. 2)',
        bodyMd: 'Новая редакция.',
        effectiveFrom: new Date(Date.now() - 1000),
      },
    });
    const { a, code } = await requestCode(phone);
    const stale = await a
      .post('/api/v1/auth/phone/verify', { phone, code, lang: 'ru', acceptedDocuments: DOCS })
      .expect(400);
    expect(stale.body.code).toBe('CONSENT_REQUIRED');
    expect(stale.body.details.documents).toEqual([{ type: 'PUBLIC_OFFER', version: 2 }]);
    await a
      .post('/api/v1/auth/phone/verify', {
        phone,
        code,
        lang: 'ru',
        acceptedDocuments: [...DOCS, { type: 'PUBLIC_OFFER', version: 2 }],
      })
      .expect(200);
    const v2 = await ctx.prisma.consent.findFirst({
      where: { userId: me.id, documentType: 'PUBLIC_OFFER', version: 2 },
    });
    expect(v2?.method).toBe('SMS_CODE');
    expect(await ctx.prisma.consent.count({ where: { userId: me.id } })).toBe(4);
  });

  it('AT41: no анкета → no application; PENDING → application, but no admission until VERIFIED', async () => {
    const { a, me } = await phoneLogin('+77011112277');
    await a
      .post(`/api/v1/auctions/${auctionId}/participation`, ACCEPT)
      .expect(403)
      .expect((r) => expect(r.body.code).toBe('KYC_REQUIRED'));

    const sent = expectStatus(await submitKyc(a), 200);
    expect(sent.body.status).toBe('PENDING');
    expect((await a.get('/api/v1/me').expect(200)).body.kycStatus).toBe('PENDING');
    // A second «Отправить» while the анкета is checked changes nothing.
    expectStatus(await submitKyc(a), 409, 'KYC_PENDING');

    const p = await a.post(`/api/v1/auctions/${auctionId}/participation`, ACCEPT).expect(200);
    await a
      .post(`/api/v1/participations/${p.body.id}/deposit`, {}, key())
      .expect(403)
      .expect((r) => expect(r.body.code).toBe('KYC_PENDING'));

    const admin = await adminLogin(ctx, '850515400002');
    const vid = await verificationOf(me.id);
    const queue = await admin.get('/api/v1/admin/kyc').expect(200);
    expect(queue.body.map((x: { id: string }) => x.id)).toContain(vid);
    expect((await admin.get('/api/v1/admin/kyc/count').expect(200)).body.pending).toBeGreaterThanOrEqual(1);
    const card = await admin.get(`/api/v1/admin/kyc/${vid}`).expect(200);
    expect(card.body.iin).toBe(NEW_IIN);
    expect(card.body.files).toHaveLength(1);
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'PII_VIEWED', targetId: vid } })).toBe(1);

    const idem = key();
    const ok = await admin.post(`/api/v1/admin/kyc/${vid}/approve`, {}, idem).expect(200);
    expect(ok.body.kycStatus).toBe('VERIFIED');
    // The same click repeated returns the saved answer; a new decision on a decided анкета is refused.
    const same = await admin.post(`/api/v1/admin/kyc/${vid}/approve`, {}, idem).expect(200);
    expect(same.body).toEqual(ok.body);
    await admin
      .post(`/api/v1/admin/kyc/${vid}/reject`, { reason: 'OTHER' }, key())
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('INVALID_STATE_TRANSITION'));

    const profile = await ctx.prisma.personProfile.findUniqueOrThrow({ where: { userId: me.id } });
    expect(profile.kycStatus).toBe('VERIFIED');
    expect(profile.verifiedAt).toBeTruthy();
    expect(profile.kycReviewedBy).toBe(ids.admin1);
    await drain(ctx);
    expect(await ctx.prisma.notification.count({ where: { userId: me.id, type: 'KYC_VERIFIED' } })).toBe(1);

    // The level is read from the database on every action: the same session may pay now.
    const d = await a.post(`/api/v1/participations/${p.body.id}/deposit`, {}, key()).expect(200);
    expect(d.body.redirectUrl).toBeTruthy();
  });

  it('a rejected анкета shows the reason and can be sent again', async () => {
    const { a, me } = await phoneLogin('+77011112288');
    expectStatus(await submitKyc(a), 200);
    const admin = await adminLogin(ctx, '850515400002');
    const first = await verificationOf(me.id);
    await admin.post(`/api/v1/admin/kyc/${first}/reject`, {}, key()).expect(400);
    await admin
      .post(
        `/api/v1/admin/kyc/${first}/reject`,
        { reason: 'PHOTO_UNREADABLE', comment: 'Фото размыто' },
        key(),
      )
      .expect(200);
    const mine = await a.get('/api/v1/me/kyc').expect(200);
    expect(mine.body).toMatchObject({
      status: 'REJECTED',
      rejectReason: 'PHOTO_UNREADABLE',
      rejectComment: 'Фото размыто',
    });
    await drain(ctx);
    expect(await ctx.prisma.notification.count({ where: { userId: me.id, type: 'KYC_REJECTED' } })).toBe(1);
    await a
      .post(`/api/v1/auctions/${auctionId}/participation`, ACCEPT)
      .expect(403)
      .expect((r) => expect(r.body.code).toBe('KYC_REQUIRED'));

    expectStatus(await submitKyc(a), 200);
    const second = await verificationOf(me.id);
    expect(second).not.toBe(first);
    expect((await a.get('/api/v1/me/kyc').expect(200)).body.status).toBe('PENDING');
    const old = await admin.get(`/api/v1/admin/kyc/${second}`).expect(200);
    expect(old.body.history.map((h: { id: string }) => h.id)).toContain(first);
  });

  it('AT42: an ИИН taken by another account or banned is refused at the анкета', async () => {
    const { a } = await phoneLogin('+77011112299');
    // 990101300013 belongs to the seeded buyer 4.
    expectStatus(await submitKyc(a, '990101300013'), 409, 'IIN_ALREADY_REGISTERED');
    await ban('IIN', crypto().hash('iin', NEW_IIN));
    expect(expectStatus(await submitKyc(a), 403).body).toMatchObject({
      code: 'ACCOUNT_BANNED',
      details: { subjectType: 'IIN' },
    });
  });

  it('AT42: a banned number, or the number of a banned ИИН, cannot sign in', async () => {
    const phone = '+77011113300';
    await ban('PHONE', crypto().hash('phone', phone));
    await agentFor(ctx)
      .post('/api/v1/auth/phone/code', { phone, lang: 'ru' })
      .expect(403)
      .expect((r) =>
        expect(r.body).toMatchObject({ code: 'ACCOUNT_BANNED', details: { subjectType: 'PHONE' } }),
      );

    // The seeded buyer 4 signs in by phone; after a ban on the ИИН every number of the person is closed (A39).
    await requestCode('+77000000024');
    await ban('IIN', crypto().hash('iin', '990101300013'));
    await agentFor(ctx)
      .post('/api/v1/auth/phone/code', { phone: '+77000000024', lang: 'ru' })
      .expect(403)
      .expect((r) =>
        expect(r.body).toMatchObject({ code: 'ACCOUNT_BANNED', details: { subjectType: 'IIN' } }),
      );
  });

  it('a passport of a non-resident is unique and can be banned', async () => {
    const { a } = await phoneLogin('+77011113311');
    const files = [await upload(a, 'ID_DOC', jpeg, 'p.jpg')];
    const body = {
      resident: false,
      fullName: 'John Smith',
      country: 'GB',
      passportNo: 'gb 123-4567',
      idDocFileIds: files,
    };
    const r = await a.post('/api/v1/me/kyc', body, key()).expect(200);
    expect(r.body.status).toBe('PENDING');
    const mine = await a.get('/api/v1/me/kyc').expect(200);
    expect(mine.body).toMatchObject({ resident: false, country: 'GB' });
    expect(mine.body.maskedPassport).not.toContain('1234567');

    const other = await phoneLogin('+77011113322');
    const f2 = [await upload(other.a, 'ID_DOC', jpeg, 'p.jpg')];
    await other.a
      .post('/api/v1/me/kyc', { ...body, passportNo: 'GB1234567', idDocFileIds: f2 }, key())
      .expect(409)
      .expect((x) => expect(x.body.code).toBe('PASSPORT_ALREADY_REGISTERED'));
    await ban('PASSPORT', crypto().hash('passport', 'US7654321'));
    await other.a
      .post('/api/v1/me/kyc', { ...body, passportNo: 'US7654321', country: 'US', idDocFileIds: f2 }, key())
      .expect(403)
      .expect((x) => expect(x.body.details.subjectType).toBe('PASSPORT'));
  });

  it("someone else's photo is not found; an administrator never decides on their own анкета", async () => {
    const one = await phoneLogin('+77011113333');
    const two = await phoneLogin('+77011113344');
    const foreign = await upload(two.a, 'ID_DOC', jpeg, 'id.jpg');
    expectStatus(await submitKyc(one.a, NEW_IIN, [foreign]), 404);
    const photo = await upload(one.a, 'PHOTO', jpeg, 'not-an-id.jpg');
    expectStatus(await submitKyc(one.a, NEW_IIN, [photo]), 404);
    // The анкета of one person is not reachable by another.
    expect((await two.a.get('/api/v1/me/kyc').expect(200)).body.status).toBe('NONE');
    await two.a.get('/api/v1/admin/kyc').expect((r) => expect([401, 403]).toContain(r.status));

    // An administrator's own анкета waits for another administrator.
    const adminId = ids.admin1;
    const v = await ctx.prisma.identityVerification.create({
      data: {
        userId: adminId,
        kind: 'PERSON',
        provider: 'manual',
        providerRequestId: randomUUID(),
        status: 'PENDING',
        resultJson: { fullName: 'Админ', isResident: true, country: 'KZ' },
      },
    });
    await ctx.prisma.personProfile.update({
      where: { userId: adminId },
      data: { kycStatus: 'PENDING', verifiedAt: null, verificationId: v.id },
    });
    const admin = await adminLogin(ctx, '850515400002');
    await admin
      .post(`/api/v1/admin/kyc/${v.id}/approve`, {}, key())
      .expect(403)
      .expect((r) => expect(r.body.code).toBe('KYC_OWN_DECISION'));
    const admin2 = await adminLogin(ctx, '920303300009');
    await admin2.post(`/api/v1/admin/kyc/${v.id}/approve`, {}, key()).expect(200);
  });

  it('administrators sign in by phone in this mode', async () => {
    const a = agentFor(ctx, 'ADMIN');
    await a.post('/api/v1/admin/auth/code', { phone: '+77000000002' }).expect(200);
    const v = await a
      .post('/api/v1/admin/auth/verify', { phone: '+77000000002', code: '000000' })
      .expect(200);
    await a.post('/api/v1/admin/auth/mfa', { mfaToken: v.body.mfaToken, totp: '000000' }).expect(200);
    await a.get('/api/v1/admin/kyc/count').expect(200);
    await a.post('/api/v1/admin/auth/code', { iin: '850515400002', phone: '+77000000002' }).expect(400);
  });

  it('a company is checked by hand: the request waits for an administrator, then the person acts for it', async () => {
    const { a, me } = await phoneLogin('+77011113355');
    // Only a verified person adds a company.
    await a
      .post('/api/v1/organizations', {
        bin: '160540000128',
        name: 'ТОО «Тест»',
        role: 'DIRECTOR',
        docFileId: randomUUID(),
      })
      .expect(403)
      .expect((r) => expect(r.body.code).toBe('KYC_REQUIRED'));
    expectStatus(await submitKyc(a), 200);
    const admin = await adminLogin(ctx, '850515400002');
    await admin.post(`/api/v1/admin/kyc/${await verificationOf(me.id)}/approve`, {}, key()).expect(200);

    const doc = await upload(a, 'POA', pdf, 'order.pdf');
    const bin = '160540000128';
    const r = await a
      .post('/api/v1/organizations', { bin, name: 'ТОО «Тест»', role: 'DIRECTOR', docFileId: doc })
      .expect((x) => expect(x.status).toBeLessThan(300));
    const orgId = r.body.organizationId as string;
    const org = await ctx.prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
    expect(org.verificationStatus).toBe('PENDING');
    expect(org.verifiedAt).toBeNull();
    await a
      .post('/api/v1/me/acting-subject', { subject: orgId })
      .expect(403)
      .expect((x) => expect(x.body.code).toBe('ORG_NOT_VERIFIED'));

    const members = await admin.get('/api/v1/admin/organizations/members').expect(200);
    const row = members.body.find((m: { org: { id: string } }) => m.org.id === orgId);
    expect(row.org.verificationStatus).toBe('PENDING');
    await admin
      .post(`/api/v1/admin/organizations/members/${row.memberId}/approve`, { reason: 'Приказ проверен' })
      .expect(200);
    const after = await ctx.prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
    expect(after.verificationStatus).toBe('VERIFIED');
    expect(after.verifiedAt).toBeTruthy();
    const company = await ctx.prisma.identityVerification.findFirstOrThrow({
      where: { kind: 'COMPANY', provider: 'manual', userId: me.id },
    });
    expect(company.status).toBe('VERIFIED');
    await a.post('/api/v1/me/acting-subject', { subject: orgId }).expect(200);
  });

  it('demo data: phone accounts at every level of the анкета, and a company waiting for the check', async () => {
    const kycIds = await seedDemoKyc(ctx.prisma, crypto(), { ...ids });
    const status = async (k: string) =>
      (await ctx.prisma.personProfile.findUnique({ where: { userId: kycIds[k] } }))?.kycStatus ?? 'NONE';
    expect(await status('newbie')).toBe('NONE');
    expect(await status('kycPending')).toBe('PENDING');
    expect(await status('kycRejected')).toBe('REJECTED');
    expect(await status('nonresident')).toBe('PENDING');
    // Idempotent.
    await seedDemoKyc(ctx.prisma, crypto(), { ...ids });
    expect(
      await ctx.prisma.phone.count({ where: { phoneHash: crypto().hash('phone', '+77000000050') } }),
    ).toBe(1);
    // Demo accounts sign in with 000000.
    const a = agentFor(ctx);
    await a.post('/api/v1/auth/phone/code', { phone: '+77000000051', lang: 'ru' }).expect(200);
    const me = await a
      .post('/api/v1/auth/phone/verify', {
        phone: '+77000000051',
        code: '000000',
        lang: 'ru',
        acceptedDocuments: DOCS,
      })
      .expect(200);
    expect(me.body.kycStatus).toBe('PENDING');
  });
});
