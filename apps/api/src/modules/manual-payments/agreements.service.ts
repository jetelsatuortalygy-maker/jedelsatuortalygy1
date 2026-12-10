import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { agreementNumber, amountInWordsRu } from '@jso/shared';
import { PrismaService } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { CryptoService, maskIin } from '../../common/crypto/crypto.service';
import { DomainError } from '../../common/errors/domain-error';
import { OutboxRegistry } from '../../common/outbox/outbox.registry';
import { NotificationService } from '../notifications/notification.service';
import { FilesService } from '../files/files.service';
import { LegalService } from '../legal/legal.service';
import { AGREEMENT_OUTBOX } from '../wallet/payments.service';
import { titleOf } from '../wallet/participation.service';
import { renderAgreementPdf, type AgreementSnapshot } from './agreement.pdf';

const PLACEHOLDER = '[не заполнено]';

/**
 * «Соглашение о взносе» (docs/09 §2.6): one per accepted payment (advance or guarantee deposit), numbered from its own
 * sequence, built from an immutable snapshot (a database trigger forbids changing it). The outbox job is idempotent per
 * payment: a failed render is retried and never touches the payment itself.
 */
@Injectable()
export class AgreementsService implements OnModuleInit {
  private readonly logger = new Logger('Agreements');

  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly crypto: CryptoService,
    private readonly registry: OutboxRegistry,
    private readonly notifications: NotificationService,
    private readonly files: FilesService,
    private readonly legal: LegalService,
  ) {}

  onModuleInit(): void {
    this.registry.register(AGREEMENT_OUTBOX, (p) => this.generate((p as { paymentId: string }).paymentId));
  }

  /** Outbox handler: snapshot (once) → PDF (once) → «Соглашение готово». Repeats are harmless. */
  async generate(paymentId: string): Promise<void> {
    const agreement = (await this.prisma.depositAgreement.findUnique({ where: { paymentId } })) ?? (await this.createSnapshot(paymentId));
    if (!agreement || agreement.fileId) return;
    const snapshot = agreement.snapshotJson as unknown as AgreementSnapshot;
    const buffer = await renderAgreementPdf(snapshot);
    const file = await this.files.upload(agreement.userId, 'AGREEMENT', { buffer, originalname: `agreement-${snapshot.number}.pdf`, size: buffer.length });
    await this.tx.run(async (db) => {
      const n = await db.depositAgreement.updateMany({ where: { id: agreement.id, fileId: null }, data: { fileId: file.id } });
      if (n.count === 0) return;
      await db.file.update({ where: { id: file.id }, data: { lotId: agreement.lotId } });
      await this.notifications.notify(db, {
        userId: agreement.userId,
        type: 'AGREEMENT_READY',
        vars: { number: snapshot.number, title: snapshot.lot.title },
        lotId: agreement.lotId,
        dedupeKey: `agreement-ready:${agreement.id}`,
      });
    });
  }

  /** The snapshot of an accepted payment; null when the payment was not accepted (refused and refunded, S26). */
  private async createSnapshot(paymentId: string) {
    const pay = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: {
        manualTransfer: true,
        participation: { include: { auction: { include: { lot: { include: { translations: true } } } } } },
        listingFee: { include: { lot: { include: { translations: true } } } },
      },
    });
    if (!pay || pay.status !== 'PAID' || !pay.paidAt) return null;
    const accepted = pay.participation ? pay.participation.depositPaymentId === pay.id && pay.participation.status !== 'REJECTED' : pay.listingFee?.status === 'PAID';
    if (!accepted) return null;
    const lot = pay.participation?.auction.lot ?? pay.listingFee?.lot;
    if (!lot) return null;
    const kind = pay.participation ? ('BUYER_ADVANCE' as const) : ('SELLER_DEPOSIT' as const);
    const termsType = kind === 'BUYER_ADVANCE' ? 'DEPOSIT_TERMS' : 'SELLER_AGREEMENT';
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: pay.userId }, include: { person: true } });
    const p = user.person;
    const iin = p?.iinEnc ? this.crypto.decrypt(p.iinEnc) : null;
    const passport = p?.passportEnc ? this.crypto.decrypt(p.passportEnc) : null;
    const orgId = pay.participation?.actingOrgId ?? lot.sellerOrgId;
    const org = orgId ? await this.prisma.organization.findUnique({ where: { id: orgId } }) : null;
    const orgBin = org?.binEnc ? this.crypto.decrypt(org.binEnc) : null;
    const consent = await this.prisma.consent.findFirst({
      where: { userId: pay.userId, documentType: termsType, method: 'SMS_CODE', acceptedAt: { lte: pay.paidAt } },
      orderBy: { acceptedAt: 'desc' },
    });
    const terms = await this.legal.current(termsType, 'ru');
    const operator = await this.prisma.operatorSetting.findMany({ where: { key: { in: ['legalName', 'bin', 'address'] } } });
    const op = (k: string) => {
      const v = operator.find((o) => o.key === k)?.valueJson;
      return typeof v === 'string' ? v : PLACEHOLDER;
    };
    const created = this.clock.now();
    return this.tx.run(async (db) => {
      const existing = await db.depositAgreement.findUnique({ where: { paymentId } });
      if (existing) return existing;
      const seq = await db.$queryRaw<Array<{ n: bigint }>>`SELECT nextval('deposit_agreement_seq') AS n`;
      const number = agreementNumber(Number(created.toISOString().slice(0, 4)), seq[0]!.n);
      const snapshot: AgreementSnapshot = {
        number,
        kind,
        createdAt: created.toISOString(),
        operator: { legalName: op('legalName'), bin: op('bin'), address: op('address') },
        payer: {
          fullName: p?.fullName ?? '',
          // Masked in the snapshot: the full number stays encrypted in the profile (docs/06, PII only by a reason).
          idLabel: iin ? 'ИИН' : 'Паспорт',
          idMasked: iin ? maskIin(iin) : passport ? `${passport.slice(0, 2)}****${passport.slice(-2)}` : null,
          company: org ? { name: org.name, bin: orgBin ? maskIin(orgBin) : '' } : null,
        },
        lot: { id: lot.id, title: titleOf(lot.translations), auctionStartsAt: pay.participation?.auction.startsAt.toISOString() ?? null },
        amountTiyn: (pay.paidTiyn ?? pay.amountTiyn).toString(),
        amountWords: amountInWordsRu(pay.paidTiyn ?? pay.amountTiyn),
        method: pay.provider === 'balance' ? 'BALANCE' : 'TRANSFER',
        paidAt: pay.paidAt!.toISOString(),
        bankRef: pay.manualTransfer?.bankRef ?? null,
        refCode: pay.manualTransfer?.refCode ?? null,
        terms: { type: termsType, version: terms.version, title: terms.title, text: terms.bodyMd },
        consent: { phoneMasked: consent?.phoneMasked ?? null, acceptedAt: consent?.acceptedAt.toISOString() ?? null, ip: consent?.ip ?? null },
      };
      const row = await db.depositAgreement.create({
        data: { number, paymentId, kind, userId: pay.userId, lotId: lot.id, snapshotJson: snapshot as unknown as Prisma.InputJsonValue, createdAt: created },
      });
      await this.audit.record(db, { action: 'AGREEMENT_CREATED', targetType: 'deposit_agreement', targetId: row.id, data: { number, paymentId, kind } });
      return row;
    });
  }

  /** The user's own agreements (cabinet, wallet). */
  async mine(userId: string) {
    const rows = await this.prisma.depositAgreement.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 100 });
    return rows.map((a) => {
      const s = a.snapshotJson as unknown as AgreementSnapshot;
      return { id: a.id, number: a.number, kind: a.kind, paymentId: a.paymentId, lotId: a.lotId, lotTitle: s.lot.title, amountTiyn: s.amountTiyn, ready: !!a.fileId, createdAt: a.createdAt };
    });
  }

  /** Signed link to the PDF: the user only for their own agreement, admins for any. */
  async fileUrl(id: string, userId: string, isAdmin: boolean) {
    const a = await this.prisma.depositAgreement.findUnique({ where: { id } });
    if (!a || (!isAdmin && a.userId !== userId)) throw new DomainError('NOT_FOUND', 404);
    if (!a.fileId) throw new DomainError('AGREEMENT_NOT_READY', 404);
    return this.files.url(a.fileId, userId, isAdmin);
  }
}
