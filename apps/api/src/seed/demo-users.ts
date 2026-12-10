import type { PrismaClient } from '@prisma/client';
import { iinBirthDate } from '@jso/shared';
import { CryptoService } from '../common/crypto/crypto.service';
import { simulatedName, SIM_COMPANIES } from '../providers/identity/simulator.fixtures';
import { DEMO_CERTS } from '../providers/eds/eds.simulator';
import { DEMO_ACCOUNTS, DEMO_ORG, DEMO_TOTP_SECRET } from './demo-accounts';

const PDF_STUB = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

/** Creates demo users, their phones, consents, admin TOTP, the demo ТОО and the ban record. Idempotent. */
export async function seedDemoUsers(prisma: PrismaClient, crypto: CryptoService, opts: { storePdf?: (key: string, body: Buffer) => Promise<void> } = {}) {
  const ids: Record<string, string> = {};
  const now = new Date();
  for (const a of DEMO_ACCOUNTS) {
    const iinHash = a.iin ? crypto.hash('iin', a.iin) : null;
    const certHash = a.cert ? crypto.hash('cert', a.cert) : null;
    const existing = await prisma.personProfile.findFirst({ where: iinHash ? { iinHash } : { certSubjectHash: certHash } });
    if (existing) {
      ids[a.key] = existing.userId;
      continue;
    }
    const fullName = a.iin ? simulatedName(a.iin) : DEMO_CERTS[a.cert!].fullName;
    const user = await prisma.user.create({
      data: { roles: a.roles, demoAccount: true, lang: a.key === 'foreigner' ? 'en' : 'ru', status: a.key === 'banned' ? 'BANNED' : 'ACTIVE' },
    });
    ids[a.key] = user.id;
    const bd = a.iin ? iinBirthDate(a.iin) : null;
    await prisma.personProfile.create({
      data: {
        userId: user.id,
        iinEnc: a.iin ? crypto.encrypt(a.iin) : null,
        iinHash,
        certSubjectHash: certHash,
        fullName,
        birthDate: bd,
        isResident: !a.cert,
        verifiedAt: now,
        kycStatus: 'VERIFIED',
      },
    });
    await prisma.identityVerification.create({
      data: {
        userId: user.id,
        kind: a.cert ? 'EDS' : 'PERSON',
        provider: 'simulator',
        providerRequestId: `seed-${a.key}`,
        subjectEnc: a.iin ? crypto.encrypt(a.iin) : null,
        subjectHash: iinHash ?? certHash,
        status: 'VERIFIED',
        resultJson: { fullName, isResident: !a.cert },
        attempts: 1,
        responsesCount: 1,
        completedAt: now,
      },
    });
    await prisma.phone.create({ data: { userId: user.id, phoneEnc: crypto.encrypt(a.phone), phoneHash: crypto.hash('phone', a.phone), verifiedAt: now } });
    for (const type of ['PUBLIC_OFFER', 'PERSONAL_DATA_CONSENT', 'PRIVACY_POLICY']) {
      await prisma.consent.create({ data: { userId: user.id, documentType: type, version: 1, lang: 'ru' } });
    }
    if (a.roles.length) {
      await prisma.adminMfa.create({ data: { userId: user.id, totpSecretEnc: crypto.encrypt(DEMO_TOTP_SECRET), enabledAt: now } });
    }
    if (a.key === 'banned' && iinHash) {
      await prisma.blacklistedEntity.create({
        data: { subjectType: 'IIN', subjectHash: iinHash, reason: 'Демо: отказ от сделки (тестовая запись)', startsAt: now, permanent: true, source: 'ADMIN' },
      });
    }
  }

  // Demo ТОО: director = sellerOrg (active), representative = pending power of attorney.
  const binHash = crypto.hash('bin', DEMO_ORG.bin);
  let org = await prisma.organization.findUnique({ where: { binHash } });
  if (!org) {
    const c = SIM_COMPANIES[DEMO_ORG.bin];
    org = await prisma.organization.create({
      data: { binEnc: crypto.encrypt(DEMO_ORG.bin), binHash, name: c.name, directorIinHash: crypto.hash('iin', c.directorIin), directorName: simulatedName(c.directorIin), verifiedAt: now },
    });
    for (const f of c.founders) {
      await prisma.entityRelation.create({
        data: { subjectHash: binHash, subjectType: 'BIN', relatedHash: crypto.hash('iin', f), relatedType: 'IIN', relation: 'FOUNDER', source: 'seed', actualAt: now },
      });
    }
    await prisma.entityRelation.create({
      data: { subjectHash: binHash, subjectType: 'BIN', relatedHash: crypto.hash('iin', c.directorIin), relatedType: 'IIN', relation: 'DIRECTOR', source: 'seed', actualAt: now },
    });
    await prisma.organizationMember.create({ data: { orgId: org.id, userId: ids[DEMO_ORG.directorKey], role: 'DIRECTOR', status: 'ACTIVE' } });
    const poa = await prisma.file.create({
      data: {
        ownerUserId: ids.representative,
        kind: 'POA',
        visibility: 'PRIVATE',
        storageKey: `poa/seed-${org.id}.pdf`,
        originalName: 'Доверенность (демо).pdf',
        mime: 'application/pdf',
        size: PDF_STUB.length,
        sha256: crypto.sha256(PDF_STUB),
      },
    });
    await opts.storePdf?.(poa.storageKey, PDF_STUB);
    await prisma.organizationMember.create({
      data: {
        orgId: org.id,
        userId: ids.representative,
        role: 'REPRESENTATIVE',
        status: 'PENDING_REVIEW',
        poaFileId: poa.id,
        validUntil: new Date(now.getTime() + 365 * 86400_000),
      },
    });
  }
  return ids;
}
