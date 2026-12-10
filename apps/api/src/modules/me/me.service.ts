import { Injectable } from '@nestjs/common';
import type { KycStatus } from '@jso/shared';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { CryptoService, maskIin, maskPhone } from '../../common/crypto/crypto.service';

export interface MeView {
  id: string;
  fullName: string;
  maskedIin: string | null;
  isResident: boolean;
  maskedPhone: string | null;
  lang: string;
  roles: string[];
  status: string;
  frozenReason: string | null;
  actingSubject: string;
  demoAccount: boolean;
  /** Stage 14 («до ТОО»): NONE (phone only) → PENDING → VERIFIED | REJECTED. Read from the database on every call. */
  kycStatus: KycStatus;
  /** `kind` (stage 12): BANK once an administrator has accredited the organization as a bank. */
  organizations: Array<{
    id: string;
    name: string;
    maskedBin: string;
    kind: 'COMPANY' | 'BANK';
    /** Added as a bank and waiting for the accreditation («Ожидает аккредитации»). */
    bankRequested: boolean;
    role: string;
    status: string;
    validUntil: Date | null;
    decisionReason: string | null;
    /** Stage 14: a company added without Smart Bridge is PENDING until an administrator checks its document. */
    verificationStatus: string;
  }>;
}

@Injectable()
export class MeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
  ) {}

  async view(userId: string, actingSubject: string, db: Db = this.prisma): Promise<MeView> {
    const user = await db.user.findUniqueOrThrow({
      where: { id: userId },
      include: {
        person: true,
        phones: { where: { isPrimary: true } },
        memberships: { include: { org: true }, orderBy: { createdAt: 'asc' } },
      },
    });
    const iin = user.person?.iinEnc ? this.crypto.decrypt(user.person.iinEnc) : null;
    const phone = user.phones[0] ? this.crypto.decrypt(user.phones[0].phoneEnc) : null;
    return {
      id: user.id,
      fullName: user.person?.fullName ?? '',
      maskedIin: iin ? maskIin(iin) : null,
      isResident: user.person?.isResident ?? true,
      maskedPhone: phone ? maskPhone(phone) : null,
      lang: user.lang,
      roles: user.roles,
      status: user.status,
      frozenReason: user.frozenReason,
      actingSubject,
      demoAccount: user.demoAccount,
      kycStatus: (user.person?.kycStatus as KycStatus | undefined) ?? 'NONE',
      organizations: user.memberships.map((m) => ({
        id: m.org.id,
        name: m.org.name,
        maskedBin: maskIin(this.crypto.decrypt(m.org.binEnc)),
        kind: m.org.kind === 'BANK' ? 'BANK' : 'COMPANY',
        bankRequested: m.org.kind !== 'BANK' && !!m.org.bankRequestedAt,
        role: m.role,
        status: m.status,
        validUntil: m.validUntil,
        decisionReason: m.decisionReason,
        verificationStatus: m.org.verificationStatus,
      })),
    };
  }
}
