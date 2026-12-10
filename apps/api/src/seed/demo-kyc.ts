import type { PrismaClient } from '@prisma/client';
import sharp from 'sharp';
import { iinBirthDate } from '@jso/shared';
import { CryptoService } from '../common/crypto/crypto.service';
import { DEMO_KYC_ACCOUNTS, DEMO_MANUAL_ORG, type DemoKycAccount } from './demo-accounts';
import type { StoreFn } from './demo-lots';

const PDF_STUB = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
);

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A demo «photo of the ID card»: clearly marked as a demo, never a real document. */
async function idCardImage(a: DemoKycAccount): Promise<Buffer> {
  const title = a.passport ? 'PASSPORT · DEMO' : 'ЖЕКЕ КУӘЛІК · УДОСТОВЕРЕНИЕ ЛИЧНОСТИ · ДЕМО';
  const number = a.passport ? `№ ${a.passport.no} · ${a.passport.country}` : `ИИН ${a.iin}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="860" height="540">
  <rect width="860" height="540" rx="28" fill="#e8f0f7"/>
  <rect x="0" y="0" width="860" height="86" rx="28" fill="#1f4e79"/>
  <text x="40" y="56" font-family="DejaVu Sans, Arial" font-size="26" fill="#fff">${esc(title)}</text>
  <rect x="40" y="130" width="220" height="280" rx="12" fill="#c9d6e3"/>
  <circle cx="150" cy="230" r="60" fill="#9fb3c8"/><rect x="80" y="300" width="140" height="90" rx="40" fill="#9fb3c8"/>
  <text x="300" y="180" font-family="DejaVu Sans, Arial" font-size="30" fill="#14202b">${esc(a.fullName ?? '')}</text>
  <text x="300" y="240" font-family="DejaVu Sans, Arial" font-size="26" fill="#14202b">${esc(number)}</text>
  <text x="300" y="300" font-family="DejaVu Sans, Arial" font-size="22" fill="#55697d">JSO demo · не является документом</text>
  <text x="40" y="490" font-family="DejaVu Sans, Arial" font-size="20" fill="#55697d">DEMO DEMO DEMO DEMO DEMO DEMO DEMO DEMO DEMO DEMO</text>
</svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 82 }).toBuffer();
}

/**
 * Stage 14 demo data (docs/05): accounts opened by phone at each level of the анкета, and a company waiting for the
 * manual check. Idempotent: an account found by its phone is left as it is.
 */
export async function seedDemoKyc(
  prisma: PrismaClient,
  crypto: CryptoService,
  ids: Record<string, string>,
  store?: StoreFn,
): Promise<Record<string, string>> {
  const now = new Date();
  for (const a of DEMO_KYC_ACCOUNTS) {
    const phoneHash = crypto.hash('phone', a.phone);
    const existing = await prisma.phone.findFirst({ where: { phoneHash, isPrimary: true } });
    if (existing) {
      ids[a.key] = existing.userId;
      continue;
    }
    const user = await prisma.user.create({ data: { demoAccount: true, lang: a.passport ? 'en' : 'ru' } });
    ids[a.key] = user.id;
    await prisma.phone.create({
      data: { userId: user.id, phoneEnc: crypto.encrypt(a.phone), phoneHash, verifiedAt: now },
    });
    for (const type of ['PUBLIC_OFFER', 'PERSONAL_DATA_CONSENT', 'PRIVACY_POLICY']) {
      await prisma.consent.create({
        data: {
          userId: user.id,
          documentType: type,
          version: 1,
          lang: 'ru',
          method: 'SMS_CODE',
          phoneMasked: `${a.phone.slice(0, 4)}*****${a.phone.slice(-2)}`,
        },
      });
    }
    if (a.kyc === 'NONE') continue;

    const image = await idCardImage(a);
    const file = await prisma.file.create({
      data: {
        ownerUserId: user.id,
        kind: 'ID_DOC',
        visibility: 'PRIVATE',
        storageKey: `id_doc/seed-${user.id}.jpg`,
        originalName: a.passport ? 'passport.jpg' : 'udostoverenie.jpg',
        mime: 'image/jpeg',
        size: image.length,
        sha256: crypto.sha256(image),
      },
    });
    await store?.(file.storageKey, image, 'PRIVATE');
    const subject = a.passport ? a.passport.no : (a.iin as string);
    const status = a.kyc === 'VERIFIED' ? 'VERIFIED' : a.kyc === 'REJECTED' ? 'REJECTED' : 'PENDING';
    const v = await prisma.identityVerification.create({
      data: {
        userId: user.id,
        kind: 'PERSON',
        provider: 'manual',
        providerRequestId: `seed-${a.key}`,
        subjectEnc: crypto.encrypt(subject),
        subjectHash: a.passport ? crypto.hash('passport', subject) : crypto.hash('iin', subject),
        status,
        resultJson: { fullName: a.fullName, isResident: !a.passport, country: a.passport?.country ?? 'KZ' },
        attempts: 1,
        responsesCount: status === 'PENDING' ? 0 : 1,
        completedAt: status === 'PENDING' ? null : now,
        errorCode: status === 'REJECTED' ? 'VERIFICATION_REJECTED' : null,
      },
    });
    await prisma.personProfile.create({
      data: {
        userId: user.id,
        iinEnc: a.iin ? crypto.encrypt(a.iin) : null,
        iinHash: a.iin ? crypto.hash('iin', a.iin) : null,
        passportEnc: a.passport ? crypto.encrypt(a.passport.no) : null,
        passportHash: a.passport ? crypto.hash('passport', a.passport.no) : null,
        country: a.passport?.country ?? null,
        fullName: a.fullName as string,
        birthDate: a.iin ? iinBirthDate(a.iin) : null,
        isResident: !a.passport,
        verifiedAt: status === 'VERIFIED' ? now : null,
        verificationId: v.id,
        kycStatus: status,
        kycSubmittedAt: now,
        kycReviewedAt: status === 'PENDING' ? null : now,
        kycRejectReason: status === 'REJECTED' ? 'PHOTO_UNREADABLE' : null,
        kycRejectComment:
          status === 'REJECTED' ? 'Демо: фото размыто, загрузите чёткое фото обеих сторон.' : null,
        idDocFileIds: [file.id],
      },
    });
  }

  // A company waiting for the manual check (the «Продавец (физлицо)» added it with the registration certificate).
  const binHash = crypto.hash('bin', DEMO_MANUAL_ORG.bin);
  const sellerId = ids[DEMO_MANUAL_ORG.memberKey];
  if (sellerId && !(await prisma.organization.findUnique({ where: { binHash } }))) {
    const org = await prisma.organization.create({
      data: {
        binEnc: crypto.encrypt(DEMO_MANUAL_ORG.bin),
        binHash,
        name: DEMO_MANUAL_ORG.name,
        verificationStatus: 'PENDING',
        verifiedAt: null,
      },
    });
    const doc = await prisma.file.create({
      data: {
        ownerUserId: sellerId,
        kind: 'POA',
        visibility: 'PRIVATE',
        storageKey: `poa/seed-${org.id}.pdf`,
        originalName: 'Справка о регистрации и приказ (демо).pdf',
        mime: 'application/pdf',
        size: PDF_STUB.length,
        sha256: crypto.sha256(PDF_STUB),
      },
    });
    await store?.(doc.storageKey, PDF_STUB, 'PRIVATE');
    const member = await prisma.organizationMember.create({
      data: {
        orgId: org.id,
        userId: sellerId,
        role: 'DIRECTOR',
        status: 'PENDING_REVIEW',
        poaFileId: doc.id,
      },
    });
    await prisma.identityVerification.create({
      data: {
        userId: sellerId,
        kind: 'COMPANY',
        provider: 'manual',
        providerRequestId: `seed-org-${org.id}`,
        subjectEnc: crypto.encrypt(DEMO_MANUAL_ORG.bin),
        subjectHash: binHash,
        status: 'PENDING',
        resultJson: { name: DEMO_MANUAL_ORG.name, role: 'DIRECTOR', memberId: member.id },
        attempts: 1,
      },
    });
  }
  return ids;
}
