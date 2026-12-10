import { Injectable } from '@nestjs/common';
import { Prisma, type Auction, type Lot, type LotTranslation, type Participation } from '@prisma/client';
import {
  AUCTION_ADMISSION_OPEN,
  canExit,
  PARTICIPATION_HOLDING,
  participationMachine,
  pseudonym,
  type AuctionStatus,
  type ParticipationStatus,
  kycDenial,
  type KycStatus,
} from '@jso/shared';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { CryptoService, maskIin } from '../../common/crypto/crypto.service';
import { DomainError } from '../../common/errors/domain-error';
import { SanctionsService, type SubjectType } from '../sanctions/sanctions.service';
import { LegalService } from '../legal/legal.service';
import { LedgerService } from '../ledger/ledger.service';
import { RefundsService } from './refunds.service';
import type { CodeProof } from '../deals/confirmation.service';

type AuctionWithLot = Auction & { lot: Lot & { translations: LotTranslation[] } };

export const titleOf = (translations: LotTranslation[], lang = 'ru'): string =>
  (translations.find((t) => t.lang === lang) ?? translations.find((t) => t.source) ?? translations[0])?.title ?? '';

/** Admission to an auction: application, eligibility, pseudonym, refunds for a whole auction (docs/01 §2–3). */
@Injectable()
export class ParticipationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly crypto: CryptoService,
    private readonly sanctions: SanctionsService,
    private readonly legal: LegalService,
    private readonly ledger: LedgerService,
    private readonly refunds: RefundsService,
  ) {}

  async auctionWithLot(auctionId: string, db: Db = this.prisma): Promise<AuctionWithLot> {
    const a = await db.auction.findUnique({ where: { id: auctionId }, include: { lot: { include: { translations: true } } } });
    if (!a || !['PUBLISHED', 'CLOSED', 'WITHDRAWN'].includes(a.lot.status)) throw new DomainError('NOT_FOUND', 404);
    return a;
  }

  /**
   * Admission is granted only in advance (D08 as changed by docs/08 §3.1): before the stop of applications, while the
   * auction is scheduled or on the descent. Callers that grant admission hold the auction row lock.
   */
  isOpen(a: Pick<Auction, 'status' | 'admissionClosesAt'>): boolean {
    return AUCTION_ADMISSION_OPEN.includes(a.status as AuctionStatus) && this.clock.now() < a.admissionClosesAt;
  }

  /**
   * Who may apply: a verified profile with a phone, not banned (ИИН / ЭЦП / БИН), acting for an organization
   * only with an active membership, and never the seller of this lot or a person of the seller's organization.
   */
  async assertEligible(
    db: Db,
    userId: string,
    actingSubject: string,
    lot: Lot,
    action: 'APPLY' | 'ADMIT' = 'APPLY',
  ): Promise<{ actingOrgId: string | null }> {
    const user = await db.user.findUnique({
      where: { id: userId },
      include: { person: true, phones: { where: { isPrimary: true } }, memberships: true },
    });
    if (!user) throw new DomainError('NOT_FOUND', 404);
    if (user.status === 'BANNED') throw new DomainError('ACCOUNT_BANNED', 403, { reason: user.frozenReason ?? '' });
    if (user.status === 'FROZEN') throw new DomainError('ACCOUNT_FROZEN', 403);
    if (user.phones.length === 0) throw new DomainError('PROFILE_NOT_VERIFIED', 403);
    // Stage 14 (docs/09 §1.3): an application needs the анкета sent; the admission (payment) needs it verified.
    const kycStatus = (user.person?.kycStatus as KycStatus | undefined) ?? 'NONE';
    const denied = kycDenial(kycStatus, action);
    if (denied) throw new DomainError(denied, 403, { action, kycStatus });
    const actingOrgId = actingSubject === 'PERSON' ? null : actingSubject;
    const subjects: Array<{ type: SubjectType; hash: string | null | undefined }> = [
      { type: 'IIN', hash: user.person?.iinHash },
      { type: 'EDS', hash: user.person?.certSubjectHash },
      { type: 'PASSPORT', hash: user.person?.passportHash },
    ];
    if (actingOrgId) {
      const m = user.memberships.find((x) => x.orgId === actingOrgId);
      if (!m || m.status !== 'ACTIVE' || (m.validUntil && m.validUntil <= this.clock.now())) throw new DomainError('ORG_NOT_MEMBER', 403);
      const org = await db.organization.findUnique({ where: { id: actingOrgId } });
      subjects.push({ type: 'BIN', hash: org?.binHash });
    }
    await this.sanctions.assertNotBanned(subjects, db);

    const live = (s: string) => s !== 'REJECTED' && s !== 'REVOKED';
    const sameSeller =
      lot.sellerUserId === userId ||
      (lot.sellerOrgId !== null && (actingOrgId === lot.sellerOrgId || user.memberships.some((m) => m.orgId === lot.sellerOrgId && live(m.status)))) ||
      (actingOrgId !== null &&
        (await db.organizationMember.count({ where: { orgId: actingOrgId, userId: lot.sellerUserId, status: { notIn: ['REJECTED', 'REVOKED'] } } })) > 0);
    if (sameSeller) throw new DomainError('SELLER_CANNOT_PARTICIPATE', 403);
    return { actingOrgId };
  }

  /** Everything the «Участие в лоте» screen needs. */
  async state(userId: string, actingSubject: string, auctionId: string, lang: string) {
    const a = await this.auctionWithLot(auctionId);
    const p = await this.prisma.participation.findUnique({
      where: { auctionId_userId: { auctionId, userId } },
      include: { payments: { orderBy: { createdAt: 'desc' }, take: 1, include: { manualTransfer: true, agreement: true } }, refunds: { orderBy: { createdAt: 'desc' }, take: 1 } },
    });
    let blocked: string | null = null;
    if (!p) {
      try {
        await this.assertEligible(this.prisma, userId, actingSubject, a.lot);
      } catch (e) {
        if (!(e instanceof DomainError)) throw e;
        blocked = e.code;
      }
    }
    const documents = [];
    for (const type of ['DEPOSIT_TERMS', 'PUBLIC_OFFER'] as const) {
      const d = await this.legal.current(type, lang);
      documents.push({ type: d.type, version: d.version, title: d.title });
    }
    const pay = p?.payments[0];
    const ref = p?.refunds[0];
    const t = pay?.manualTransfer;
    const { availableTiyn } = await this.ledger.userBalances(userId);
    return {
      auctionId,
      lotId: a.lotId,
      lotTitle: titleOf(a.lot.translations, lang),
      startsAt: a.startsAt,
      /** Applications and deposits are accepted until this moment (docs/08 §3.1). */
      admissionClosesAt: a.admissionClosesAt,
      dutch: a.dutchStartsAt !== null,
      quorumMin: a.quorumMin,
      startPriceTenge: a.startPriceTenge,
      auctionStatus: a.status,
      depositTiyn: a.lot.depositTiyn ?? 0n,
      admissionOpen: this.isOpen(a),
      blocked,
      documents,
      participation: p ? this.view(p) : null,
      payment: pay
        ? {
            id: pay.id,
            status: pay.status,
            provider: pay.provider,
            redirectUrl: pay.status === 'PENDING' ? pay.redirectUrl : null,
            /** Stage 15: the transfer by requisites behind this payment (docs/09 §2.2). */
            transfer: t ? { status: t.status, refCode: t.refCode, receiptDeadlineAt: t.receiptDeadlineAt, reviewDueAt: t.reviewDueAt, rejectReason: t.rejectReason } : null,
            agreementId: pay.agreement?.id ?? null,
          }
        : null,
      refund: ref ? { id: ref.id, status: ref.status, amountTiyn: ref.amountTiyn, destination: ref.destination } : null,
      /** What the user can pay the advance with right away (docs/09 §2.5). */
      availableTiyn,
      /** Stage 16: the auction was postponed (docs/09 §3.6) and whether this participant may leave now (§3.7). */
      postponed: postponedOf(a),
      exit: p ? this.exitOf(p, a) : null,
    };
  }

  /** «Выйти и вернуть аванс»: allowed or the reason why not (the server checks again on the exit itself). */
  exitOf(p: Participation, a: Auction) {
    const reason = canExit({
      participationStatus: p.status as ParticipationStatus,
      auctionStatus: a.status,
      postponed: !!a.originalStartsAt,
      admissionClosesAt: a.admissionClosesAt,
      now: this.clock.now(),
      isLeaderOrFixer: a.leaderParticipationId === p.id,
    });
    return { allowed: reason === null, reason };
  }

  view(p: Participation) {
    return {
      id: p.id,
      status: p.status,
      pseudonymNo: p.pseudonymNo,
      pseudonym: p.pseudonymNo ? pseudonym(p.pseudonymNo) : null,
      admittedAt: p.admittedAt,
      reason: p.reason,
      depositTiyn: p.depositTiyn,
      exitedAt: p.exitedAt,
    };
  }

  /**
   * Application: accepts the current deposit terms and offer, creates the participation awaiting payment. In the
   * «до ТОО» mode the terms are accepted by an SMS code (docs/09 §1.2): `proof` is stored with the consents.
   */
  async apply(userId: string, actingSubject: string, auctionId: string, lang: string, ip: string, proof?: CodeProof) {
    const existing = await this.prisma.participation.findUnique({ where: { auctionId_userId: { auctionId, userId } } });
    if (existing) return this.view(existing);
    const a = await this.auctionWithLot(auctionId);
    if (a.lot.status !== 'PUBLISHED' || !this.isOpen(a)) throw new DomainError('ADMISSION_CLOSED', 409);
    const depositTermsVersion = await this.legal.currentVersion('DEPOSIT_TERMS');
    const publicOfferVersion = await this.legal.currentVersion('PUBLIC_OFFER');
    try {
      const created = await this.tx.run(async (db) => {
        const { actingOrgId } = await this.assertEligible(db, userId, actingSubject, a.lot);
        const p = await db.participation.create({
          data: {
            auctionId,
            userId,
            actingOrgId,
            rulesAcceptedVersion: a.rulesVersion,
            depositTermsVersion,
            publicOfferVersion,
            depositTiyn: a.lot.depositTiyn ?? 0n,
          },
        });
        const how = proof ? { method: 'SMS_CODE', otpCodeId: proof.otpCodeId, phoneMasked: proof.phoneMasked } : {};
        await db.consent.createMany({
          data: [
            { userId, documentType: 'DEPOSIT_TERMS', version: depositTermsVersion, lang, ip, ...how },
            { userId, documentType: 'PUBLIC_OFFER', version: publicOfferVersion, lang, ip, ...how },
          ],
        });
        await this.audit.record(db, {
          actorUserId: userId,
          actingSubject,
          action: 'PARTICIPATION_APPLIED',
          targetType: 'participation',
          targetId: p.id,
          ip,
          data: { auctionId, lotId: a.lotId, rulesVersion: a.rulesVersion, depositTermsVersion, publicOfferVersion },
        });
        return p;
      });
      return this.view(created);
    } catch (e) {
      // Two parallel applications of the same user: the unique index keeps one.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        return this.view(await this.prisma.participation.findUniqueOrThrow({ where: { auctionId_userId: { auctionId, userId } } }));
      }
      throw e;
    }
  }

  /** The user's application to this auction, if any (a repeated «Участвовать» needs no new SMS code). */
  async existing(userId: string, auctionId: string) {
    const p = await this.prisma.participation.findUnique({ where: { auctionId_userId: { auctionId, userId } } });
    return p ? this.view(p) : null;
  }

  /** Gate for bids (stage 5) and AT16: an admission is valid only for its own auction. */
  async assertAdmitted(db: Db, auctionId: string, userId: string): Promise<Participation> {
    const p = await db.participation.findUnique({ where: { auctionId_userId: { auctionId, userId } } });
    if (!p || p.status !== 'ADMITTED') throw new DomainError('NOT_ADMITTED', 403);
    return p;
  }

  /** Next free «Участник N» in the auction. The caller holds the auction row lock. */
  async nextPseudonymNo(db: Db, auctionId: string): Promise<number> {
    const r = await db.participation.aggregate({ where: { auctionId }, _max: { pseudonymNo: true } });
    return (r._max.pseudonymNo ?? 0) + 1;
  }

  /**
   * Returns everything frozen under a participation to the card(s) it came from and closes the participation.
   * The caller holds the auction row lock (lock order: auction → participation → accounts).
   */
  async refundParticipation(db: Db, participationId: string, reason: string, ctx: { actorUserId?: string | null; ip?: string | null } = {}): Promise<void> {
    await db.$queryRaw`SELECT id FROM participations WHERE id = ${participationId}::uuid FOR UPDATE`;
    const p = await db.participation.findUniqueOrThrow({
      where: { id: participationId },
      include: { payments: { where: { status: 'PAID' }, orderBy: { createdAt: 'asc' } }, auction: { include: { lot: { include: { translations: true } } } } },
    });
    const lotTitle = titleOf(p.auction.lot.translations);
    let held = await this.ledger.holdBalance(db, p.userId, p.id);
    for (const pay of p.payments) {
      if (held <= 0n) break;
      const paid = pay.paidTiyn ?? pay.amountTiyn;
      const amount = paid < held ? paid : held;
      const refund = await this.refunds.create(db, pay, amount, reason, { ...ctx, lotTitle });
      if (refund) held -= amount;
    }
    const status = p.status as ParticipationStatus;
    if (status === 'PENDING_PAYMENT') {
      participationMachine.assertTransition(status, 'REJECTED');
      await db.participation.update({ where: { id: p.id }, data: { status: 'REJECTED', reason } });
    } else if (PARTICIPATION_HOLDING.includes(status)) {
      participationMachine.assertTransition(status, 'REFUNDED');
      await db.participation.update({ where: { id: p.id }, data: { status: 'REFUNDED', reason } });
    }
  }

  /** Lot withdrawn or auction unsold: every participant gets the deposit back; unpaid applications are closed. */
  async refundAllForAuction(db: Db, auctionId: string, reason: string, ctx: { actorUserId?: string | null; ip?: string | null } = {}): Promise<number> {
    const parts = await db.participation.findMany({
      where: { auctionId, status: { in: ['PENDING_PAYMENT', ...PARTICIPATION_HOLDING] } },
      orderBy: { id: 'asc' },
      select: { id: true },
    });
    for (const p of parts) await this.refundParticipation(db, p.id, reason, ctx);
    return parts.length;
  }

  async myList(userId: string, lang: string) {
    const rows = await this.prisma.participation.findMany({
      where: { userId },
      include: { auction: { include: { lot: { include: { translations: true } } } }, refunds: { orderBy: { createdAt: 'desc' }, take: 1 } },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((p) => ({
      ...this.view(p),
      auctionId: p.auctionId,
      lotId: p.auction.lotId,
      lotTitle: titleOf(p.auction.lot.translations, lang),
      startsAt: p.auction.startsAt,
      admissionClosesAt: p.auction.admissionClosesAt,
      auctionStatus: p.auction.status,
      refundStatus: p.refunds[0]?.status ?? null,
      postponed: postponedOf(p.auction),
      exit: this.exitOf(p, p.auction),
    }));
  }

  /** Admin: who was admitted to the lot, when and on what basis. */
  async adminListForLot(lotId: string) {
    const rows = await this.prisma.participation.findMany({
      where: { auction: { lotId } },
      include: { user: { include: { person: true } }, payments: { orderBy: { createdAt: 'desc' } } },
      orderBy: { createdAt: 'asc' },
    });
    const orgIds = [...new Set(rows.map((r) => r.actingOrgId).filter((x): x is string => !!x))];
    const orgs = orgIds.length ? await this.prisma.organization.findMany({ where: { id: { in: orgIds } } }) : [];
    return rows.map((p) => {
      const paid = p.payments.find((x) => x.id === p.depositPaymentId) ?? p.payments.find((x) => x.status !== 'FAILED');
      const iin = p.user.person?.iinEnc ? this.crypto.decrypt(p.user.person.iinEnc) : null;
      return {
        ...this.view(p),
        userId: p.userId,
        fullName: p.user.person?.fullName ?? '',
        maskedIin: iin ? maskIin(iin) : null,
        actingOrgName: orgs.find((o) => o.id === p.actingOrgId)?.name ?? null,
        createdAt: p.createdAt,
        payment: paid ? { id: paid.id, status: paid.status, amountTiyn: paid.paidTiyn ?? paid.amountTiyn, paidAt: paid.paidAt, provider: paid.provider } : null,
        rulesAcceptedVersion: p.rulesAcceptedVersion,
      };
    });
  }
}

/** The postponements of an auction as the participant sees them (null when never postponed). */
export function postponedOf(a: Pick<Auction, 'originalStartsAt' | 'postponedCount' | 'maxPostpones'>) {
  return a.originalStartsAt ? { count: a.postponedCount, max: a.maxPostpones, originalStartsAt: a.originalStartsAt } : null;
}
