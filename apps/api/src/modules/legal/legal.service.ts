import { Injectable } from '@nestjs/common';
import { PUBLIC_OPERATOR_KEYS, notaryFilled, type NotaryInfo } from '@jso/shared';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { notFound } from '../../common/errors/domain-error';

export const LEGAL_TYPES = [
  'PUBLIC_OFFER',
  'DEPOSIT_TERMS',
  'SELLER_AGREEMENT',
  'PERSONAL_DATA_CONSENT',
  'PRIVACY_POLICY',
  'FOREIGNER_GUIDE',
] as const;
export type LegalType = (typeof LEGAL_TYPES)[number];

@Injectable()
export class LegalService {
  constructor(private readonly prisma: PrismaService) {}

  /** Current (latest effective) version number of a document type. */
  async currentVersion(type: LegalType, db: Db = this.prisma): Promise<number> {
    const row = await db.legalDocument.findFirst({
      where: { type, effectiveFrom: { lte: new Date() } },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    if (!row) throw notFound(`legal:${type}`);
    return row.version;
  }

  async current(type: LegalType, lang: string) {
    const version = await this.currentVersion(type);
    const doc =
      (await this.prisma.legalDocument.findUnique({ where: { type_version_lang: { type, version, lang } } })) ??
      (await this.prisma.legalDocument.findUnique({ where: { type_version_lang: { type, version, lang: 'ru' } } }));
    if (!doc) throw notFound(`legal:${type}`);
    return { type: doc.type, version: doc.version, lang: doc.lang, title: doc.title, bodyMd: doc.bodyMd, effectiveFrom: doc.effectiveFrom };
  }

  async listCurrent(lang: string) {
    const out = [];
    for (const type of LEGAL_TYPES) {
      try {
        const d = await this.current(type, lang);
        out.push({ type: d.type, version: d.version, title: d.title });
      } catch {
        /* not seeded yet */
      }
    }
    return out;
  }

  /** Public operator details. The recipient's requisites are shown only to a payer on the payment page (stage 15). */
  async operatorPublic(): Promise<Record<string, unknown>> {
    // A white list (docs/09 §3.8): a key added to `operator_settings` later is not published by accident.
    const rows = await this.prisma.operatorSetting.findMany({ where: { key: { in: [...PUBLIC_OPERATOR_KEYS] } } });
    return Object.fromEntries(rows.map((r) => [r.key, r.valueJson]));
  }
}

/** The default notary of the settings (docs/09 §3.6), or null while the owner has not filled it. */
export async function defaultNotaryOf(db: Pick<Db, 'operatorSetting'>): Promise<NotaryInfo | null> {
  const row = await db.operatorSetting.findUnique({ where: { key: 'notary' } });
  const n = row?.valueJson as Partial<NotaryInfo> | null | undefined;
  if (!notaryFilled(n)) return null;
  return { name: n.name, address: n.address, phone: n.phone ?? '', hours: n.hours ?? '', mapUrl: n.mapUrl ?? '', note: n.note ?? '' };
}
