import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { authenticator } from 'otplib';
import {
  adminLogin,
  agentFor,
  drain,
  flushRedis,
  lastCode,
  loginAs,
  resetDb,
  seedDemo,
  createTestApp,
  type TestCtx,
} from './helpers';
import { CryptoService } from '../src/common/crypto/crypto.service';

const DOCS = [
  { type: 'PUBLIC_OFFER', version: 1 },
  { type: 'PERSONAL_DATA_CONSENT', version: 1 },
  { type: 'PRIVACY_POLICY', version: 1 },
];

describe('stage 2: registration, login, organizations, admins', () => {
  let ctx: TestCtx;
  let ids: Record<string, string>;
  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx);
    await flushRedis(ctx);
    ids = await seedDemo(ctx);
  });

  async function register(iin: string) {
    const a = agentFor(ctx);
    const start = await a
      .post('/api/v1/auth/register/start', { iin, lang: 'ru', acceptedDocuments: DOCS })
      .expect(201);
    await drain(ctx);
    return { a, token: start.body.token as string };
  }

  it('registers a person end-to-end: ИИН → check → phone → code → profile', async () => {
    const { a, token } = await register('950505300012');
    const st = await a.post('/api/v1/auth/register/status', { token }).expect(200);
    expect(st.body.status).toBe('VERIFIED');
    expect(st.body.maskedIin).toBe('9505******12');
    await a.post('/api/v1/auth/register/phone', { token, phone: '+7 701 123 45 67' }).expect(200);
    const code = await lastCode(ctx, '+77011234567');
    const me = await a
      .post('/api/v1/auth/register/complete', { token, phone: '+77011234567', code, fingerprint: 'fp-reg-1' })
      .expect(201);
    expect(me.body.fullName).toBeTruthy();
    expect(me.body.maskedPhone).toBe('+7701*****67');
    const again = await a.get('/api/v1/me').expect(200);
    expect(again.body.id).toBe(me.body.id);
    expect(await ctx.prisma.consent.count({ where: { userId: me.body.id } })).toBe(3);
    // Same ИИН cannot register twice.
    const dup = await agentFor(ctx)
      .post('/api/v1/auth/register/start', { iin: '950505300012', lang: 'ru', acceptedDocuments: DOCS })
      .expect(409);
    expect(dup.body.code).toBe('IIN_ALREADY_REGISTERED');
  });

  it('rejects invalid ИИН and missing consents', async () => {
    const a = agentFor(ctx);
    const bad = await a
      .post('/api/v1/auth/register/start', { iin: '950505300017', lang: 'ru', acceptedDocuments: DOCS })
      .expect(400);
    expect(bad.body.code).toBe('VALIDATION_FAILED');
    expect(bad.body.details.issues[0].message).toBe('INVALID_IIN');
    const nc = await a
      .post('/api/v1/auth/register/start', {
        iin: '950505300012',
        lang: 'ru',
        acceptedDocuments: DOCS.slice(1),
      })
      .expect(400);
    expect(nc.body.code).toBe('CONSENT_REQUIRED');
  });

  it('AT12: rejected identity keeps no account; phone step refused', async () => {
    const { a, token } = await register('800101300918');
    const st = await a.post('/api/v1/auth/register/status', { token }).expect(200);
    expect(st.body.status).toBe('REJECTED');
    const r = await a.post('/api/v1/auth/register/phone', { token, phone: '+77011112233' }).expect(403);
    expect(r.body.code).toBe('VERIFICATION_REJECTED');
    expect(
      await ctx.prisma.personProfile.count({
        where: { iinHash: ctx.get(CryptoService).hash('iin', '800101300918') },
      }),
    ).toBe(0);
  });

  it('AT15: provider timeout → RETRY visible, retry succeeds; provider down → RETRY; repeated answer → one verification', async () => {
    const t = await register('800101300928');
    let st = await t.a.post('/api/v1/auth/register/status', { token: t.token }).expect(200);
    expect(st.body).toMatchObject({ status: 'RETRY', errorCode: 'PROVIDER_TIMEOUT' });
    await t.a.post('/api/v1/auth/register/retry', { token: t.token }).expect(200);
    await drain(ctx);
    st = await t.a.post('/api/v1/auth/register/status', { token: t.token }).expect(200);
    expect(st.body.status).toBe('VERIFIED');

    const d = await register('800101300948');
    st = await d.a.post('/api/v1/auth/register/status', { token: d.token }).expect(200);
    expect(st.body).toMatchObject({ status: 'RETRY', errorCode: 'PROVIDER_UNAVAILABLE' });

    const r = await register('800101300938');
    const v = await ctx.prisma.identityVerification.findFirstOrThrow({
      where: { subjectHash: ctx.get(CryptoService).hash('iin', '800101300938') },
    });
    expect(v.responsesCount).toBe(2);
    expect(v.status).toBe('VERIFIED');
    await r.a.post('/api/v1/auth/register/phone', { token: r.token, phone: '+77011112236' }).expect(200);
    const code = await lastCode(ctx, '+77011112236');
    await r.a
      .post('/api/v1/auth/register/complete', { token: r.token, phone: '+77011112236', code })
      .expect(201);
    expect(
      await ctx.prisma.personProfile.count({
        where: { iinHash: ctx.get(CryptoService).hash('iin', '800101300938') },
      }),
    ).toBe(1);
    // Replaying completion does not create a duplicate.
    await r.a
      .post('/api/v1/auth/register/complete', { token: r.token, phone: '+77011112236', code })
      .expect(404);
  });

  it('banned ИИН cannot register again nor get a login code', async () => {
    const r = await agentFor(ctx)
      .post('/api/v1/auth/register/start', { iin: '800101300958', lang: 'ru', acceptedDocuments: DOCS })
      .expect(403);
    expect(r.body.code).toBe('ACCOUNT_BANNED');
    const l = await agentFor(ctx).post('/api/v1/auth/code', { identifier: '800101300958' }).expect(403);
    expect(l.body.code).toBe('ACCOUNT_BANNED');
    expect(l.body.details.reason).toBeTruthy();
  });

  it('AT13: code works once; wrong codes count; 5 failures lock; expired code refused; resend limited', async () => {
    const a = agentFor(ctx);
    await a.post('/api/v1/auth/code', { identifier: '930909300005' }).expect(200);
    const tooSoon = await a.post('/api/v1/auth/code', { identifier: '930909300005' }).expect(429);
    expect(tooSoon.body.code).toBe('OTP_TOO_SOON');
    const code = await lastCode(ctx, '+77000000021');
    await a.post('/api/v1/auth/verify', { identifier: '930909300005', code }).expect(200);
    const reuse = await agentFor(ctx)
      .post('/api/v1/auth/verify', { identifier: '930909300005', code })
      .expect(400);
    expect(reuse.body.code).toBe('OTP_EXPIRED');

    // wrong codes → lock
    ctx.clock.advance(61_000);
    const b = agentFor(ctx);
    await b.post('/api/v1/auth/code', { identifier: '000101500001' }).expect(200);
    for (let i = 4; i >= 1; i--) {
      const w = await b
        .post('/api/v1/auth/verify', { identifier: '000101500001', code: '123456' })
        .expect(400);
      expect(w.body).toMatchObject({ code: 'OTP_INVALID', details: { left: i } });
    }
    const locked = await b
      .post('/api/v1/auth/verify', { identifier: '000101500001', code: '123456' })
      .expect(429);
    expect(locked.body.code).toBe('OTP_LOCKED');
    const right = await lastCode(ctx, '+77000000022');
    expect(
      (await b.post('/api/v1/auth/verify', { identifier: '000101500001', code: right }).expect(429)).body
        .code,
    ).toBe('OTP_LOCKED');

    // expiry after 5 minutes
    const c = agentFor(ctx);
    await c.post('/api/v1/auth/code', { identifier: '890101300012' }).expect(200);
    const c3 = await lastCode(ctx, '+77000000023');
    ctx.clock.advance(5 * 60_000 + 1000);
    expect(
      (await c.post('/api/v1/auth/verify', { identifier: '890101300012', code: c3 }).expect(400)).body.code,
    ).toBe('OTP_EXPIRED');
  });

  it('universal demo code works only for seed accounts', async () => {
    const a = agentFor(ctx);
    await a.post('/api/v1/auth/code', { identifier: '930909300005' }).expect(200);
    await a.post('/api/v1/auth/verify', { identifier: '930909300005', code: '000000' }).expect(200);
    // Not a seed account:
    const { a: r, token } = await register('950505300012');
    await r.post('/api/v1/auth/register/phone', { token, phone: '+77011234567' }).expect(200);
    const bad = await r
      .post('/api/v1/auth/register/complete', { token, phone: '+77011234567', code: '000000' })
      .expect(400);
    expect(bad.body.code).toBe('OTP_INVALID');
  });

  it('sessions: CSRF required, list/revoke, logout-all revokes instantly, new device notified', async () => {
    const a = await loginAs(ctx, '930909300005', '+77000000021', 'fp-device-A');
    await a.agent.patch('/api/v1/me').send({ lang: 'kk' }).expect(403); // no CSRF header
    await a.agent.patch('/api/v1/me').set('X-CSRF-Token', a.csrf()).send({ lang: 'kk' }).expect(200);
    ctx.clock.advance(61_000);
    const b = await loginAs(ctx, '930909300005', '+77000000021', 'fp-device-B');
    await drain(ctx);
    const notes = await b.get('/api/v1/me/notifications').expect(200);
    expect(notes.body.items.some((n: { type: string }) => n.type === 'NEW_DEVICE')).toBe(true);
    const sms = await ctx.prisma.demoSms.findMany({ where: { phone: '+77000000021' } });
    expect(sms.some((s) => s.text.includes('жаңа құрылғы') || s.text.includes('нового устройства'))).toBe(
      true,
    );
    const list = await b.get('/api/v1/me/sessions').expect(200);
    expect(list.body).toHaveLength(2);
    await b.post('/api/v1/me/sessions/revoke-all').expect(200);
    const after = await a.get('/api/v1/me').expect(401);
    expect(after.body.code).toBe('UNAUTHENTICATED');
    await b.get('/api/v1/me').expect(401);
  });

  it('AT14: director gets rights at once; representative only after admin approval; audit keeps actor and subject', async () => {
    const director = await loginAs(ctx, '910707300003', '+77000000011');
    const me = await director.get('/api/v1/me').expect(200);
    const org = me.body.organizations[0];
    expect(org).toMatchObject({ role: 'DIRECTOR', status: 'ACTIVE' });
    const acting = await director.post('/api/v1/me/acting-subject', { subject: org.id }).expect(200);
    expect(acting.body.actingSubject).toBe(org.id);
    const audit = await ctx.prisma.auditEvent.findFirstOrThrow({
      where: { action: 'ACTING_SUBJECT_CHANGED' },
    });
    expect(audit.actorUserId).toBe(me.body.id);
    expect(audit.actingSubject).toBe(org.id);

    const rep = await loginAs(ctx, '870404400002', '+77000000012');
    const denied = await rep.post('/api/v1/me/acting-subject', { subject: org.id }).expect(403);
    expect(denied.body.code).toBe('ORG_NOT_MEMBER');

    const admin = await adminLogin(ctx, '850515400002');
    const queue = await admin.get('/api/v1/admin/organizations/members').expect(200);
    expect(queue.body).toHaveLength(1);
    // admin opens the power of attorney through the admin route; a user session cannot use it
    const doc = await admin.get(`/api/v1/admin/files/${queue.body[0].poaFileId}/url`).expect(200);
    expect(doc.body.url).toContain('/api/v1/files/');
    await rep.get(`/api/v1/admin/files/${queue.body[0].poaFileId}/url`).expect(401);
    await admin
      .post(`/api/v1/admin/organizations/members/${queue.body[0].memberId}/approve`, {
        reason: 'Доверенность проверена',
      })
      .expect(200);
    await rep.post('/api/v1/me/acting-subject', { subject: org.id }).expect(200);

    // login by БИН goes to the director and acts for the company
    ctx.clock.advance(61_000);
    const byBin = await loginAs(ctx, '150540000126', '+77000000011');
    expect((await byBin.get('/api/v1/me').expect(200)).body.actingSubject).toBe(org.id);
  });

  it('non-director adding a company must upload a power of attorney; files are private', async () => {
    const buyer = await loginAs(ctx, '930909300005', '+77000000021');
    const r = await buyer.post('/api/v1/organizations', { bin: '150540000126' }).expect(201);
    expect(r.body).toMatchObject({ role: 'REPRESENTATIVE', status: 'AWAITING_POA' });
    const pdf = Buffer.from('%PDF-1.4\n%%EOF\n');
    const up = await buyer.agent
      .post('/api/v1/files')
      .set('X-CSRF-Token', buyer.csrf())
      .field('kind', 'POA')
      .attach('file', pdf, 'poa.pdf')
      .expect(201);
    const bad = await buyer.agent
      .post('/api/v1/files')
      .set('X-CSRF-Token', buyer.csrf())
      .field('kind', 'POA')
      .attach('file', Buffer.from('MZ fake exe'), 'x.pdf')
      .expect(415);
    expect(bad.body.code).toBe('FILE_TYPE_NOT_ALLOWED');
    await buyer
      .post(`/api/v1/organizations/${r.body.organizationId}/representatives`, {
        poaFileId: up.body.id,
        validUntil: '2030-01-01',
      })
      .expect(201);
    const own = await buyer.get(`/api/v1/files/${up.body.id}/url`).expect(200);
    const content = await buyer.agent.get(own.body.url).expect(200);
    expect(content.body.toString()).toContain('%PDF');
    // AT24: another user / guest cannot see the private file
    ctx.clock.advance(61_000);
    const other = await loginAs(ctx, '000101500001', '+77000000022');
    expect((await other.get(`/api/v1/files/${up.body.id}/url`).expect(404)).body.code).toBe('NOT_FOUND');
    await agentFor(ctx).get(`/api/v1/files/${up.body.id}/url`).expect(404);
    await agentFor(ctx)
      .get(own.body.url.replace(/sig=[^&]+/, 'sig=forged'))
      .expect(404);
  });

  it('admin login needs SMS + TOTP; real TOTP works; non-admin refused; user cookie does not open admin API', async () => {
    const no = await agentFor(ctx, 'ADMIN')
      .post('/api/v1/admin/auth/code', { iin: '930909300005' })
      .expect(403);
    expect(no.body.code).toBe('NOT_ADMIN');
    const a = agentFor(ctx, 'ADMIN');
    await a.post('/api/v1/admin/auth/code', { iin: '900101300007' }).expect(200);
    const code = await lastCode(ctx, '+77000000001');
    const v = await a.post('/api/v1/admin/auth/verify', { iin: '900101300007', code }).expect(200);
    expect(
      (await a.post('/api/v1/admin/auth/mfa', { mfaToken: v.body.mfaToken, totp: '111111' }).expect(401)).body
        .code,
    ).toBe('MFA_INVALID');
    await a
      .post('/api/v1/admin/auth/mfa', {
        mfaToken: v.body.mfaToken,
        totp: authenticator.generate('JBSWY3DPEHPK3PXP'),
      })
      .expect(200);
    const users = await a.get('/api/v1/admin/users?search=930909300005').expect(200);
    expect(users.body.items).toHaveLength(1);
    expect(users.body.items[0].maskedIin).toBe('9309******05');
    const rev = await a
      .post(`/api/v1/admin/users/${ids.buyer1}/reveal`, { reason: 'Проверка обращения' })
      .expect(200);
    expect(rev.body.iin).toBe('930909300005');
    expect(await ctx.prisma.auditEvent.count({ where: { action: 'PII_REVEALED' } })).toBe(1);

    const user = await loginAs(ctx, '930909300005', '+77000000021');
    await user.get('/api/v1/admin/users').expect(401);
  });

  it('owner manages admins and legal versions; plain admin cannot', async () => {
    const owner = await adminLogin(ctx, '900101300007');
    const admin = await adminLogin(ctx, '850515400002');
    expect((await admin.post('/api/v1/admin/admins', { iin: '930909300005' }).expect(403)).body.code).toBe(
      'NOT_ADMIN',
    );
    const list = await owner.post('/api/v1/admin/admins', { iin: '930909300005' }).expect(201);
    expect(list.body.some((u: { id: string }) => u.id === ids.buyer1)).toBe(true);
    const texts = Object.fromEntries(
      ['kk', 'ru', 'en', 'zh-Hans'].map((l) => [l, { title: `Оферта ${l}`, bodyMd: `# v2 ${l}` }]),
    );
    const v = await admin.post('/api/v1/admin/legal/PUBLIC_OFFER/versions', { texts }).expect(201);
    expect(v.body.version).toBe(2);
    const pub = await agentFor(ctx).get('/api/v1/legal/PUBLIC_OFFER?lang=en').expect(200);
    expect(pub.body.version).toBe(2);
    await owner.agent
      .put('/api/v1/admin/operator')
      .set('X-CSRF-Token', owner.csrf())
      .send({ legalName: 'ТОО «Тест»' })
      .expect(200);
    await admin.agent
      .put('/api/v1/admin/operator')
      .set('X-CSRF-Token', admin.csrf())
      .send({ legalName: 'x' })
      .expect(403);
  });

  it('foreigner signs in with a temporary ЭЦП (simulator) and registers a phone', async () => {
    const a = agentFor(ctx);
    const ch = await a.post('/api/v1/auth/eds/challenge').expect(200);
    const cms = Buffer.from(JSON.stringify({ cert: 'DEMO-NONRES-002', nonce: ch.body.nonce })).toString(
      'base64',
    );
    const v = await a.post('/api/v1/auth/eds/verify', { nonce: ch.body.nonce, cms }).expect(200);
    expect(v.body.status).toBe('REGISTRATION_REQUIRED');
    await a.post('/api/v1/auth/eds/verify', { nonce: ch.body.nonce, cms }).expect(400); // nonce single-use
    await a
      .post('/api/v1/auth/eds/register/phone', { token: v.body.token, phone: '+77055550000' })
      .expect(200);
    const code = await lastCode(ctx, '+77055550000');
    const me = await a
      .post('/api/v1/auth/eds/register/complete', {
        token: v.body.token,
        phone: '+77055550000',
        code,
        acceptedDocuments: DOCS,
      })
      .expect(201);
    expect(me.body).toMatchObject({ isResident: false, fullName: 'Li Demo Wei', maskedIin: null });
    // Seed foreigner logs in straight away
    const b = agentFor(ctx);
    const ch2 = await b.post('/api/v1/auth/eds/challenge').expect(200);
    const cms2 = Buffer.from(JSON.stringify({ cert: 'DEMO-NONRES-001', nonce: ch2.body.nonce })).toString(
      'base64',
    );
    const ok = await b.post('/api/v1/auth/eds/verify', { nonce: ch2.body.nonce, cms: cms2 }).expect(200);
    expect(ok.body.status).toBe('LOGGED_IN');
  });

  it('demo panel: SMS inbox and quick login', async () => {
    const accounts = await agentFor(ctx).get('/api/v1/demo/accounts').expect(200);
    expect(accounts.body.length).toBe(12);
    const a = agentFor(ctx);
    await a.post('/api/v1/demo/login', { userId: ids.seller }).expect(200);
    expect((await a.get('/api/v1/me').expect(200)).body.fullName).toBe('Ерлан Продавцов');
    const adm = agentFor(ctx, 'ADMIN');
    await adm.post('/api/v1/demo/login', { userId: ids.admin1, admin: true }).expect(200);
    await adm.get('/api/v1/admin/users').expect(200);
    expect(
      (await agentFor(ctx).post('/api/v1/demo/login', { userId: ids.banned }).expect(403)).body.code,
    ).toBe('ACCOUNT_BANNED');
  });
});
