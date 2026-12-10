import { Injectable } from '@nestjs/common';
import type { BackupOffer, Deal, ListingFee } from '@prisma/client';
import { dealFee, sellerSettlementView, settleFee, tengeToTiyn, DEAL_CLOSED, DEAL_CONTACTS_OPEN, DEAL_STATUSES, type AssetCategory, type DealStatus, type SaleBasis } from '@jso/shared';
import { PrismaService } from '../../common/db/prisma.service';
import { ClockService } from '../../common/clock/clock.service';
import { SettingsService } from '../../common/settings/settings.service';
import { defaultNotaryOf } from '../legal/legal.service';
import { CryptoService, maskIin } from '../../common/crypto/crypto.service';
import { DomainError } from '../../common/errors/domain-error';
import { titleOf } from '../wallet/participation.service';
import { categoryOf, saleBasisOf } from '../lots/lot-views';
import { bankNames } from '../organizations/bank';
import { DealService, type DealRole } from './deal.service';

interface Contact {
  fullName: string;
  phone: string | null;
  company: string | null;
}

/** Read side of deals: the parties' cabinets and the admin board. */
@Injectable()
export class DealQuery {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly crypto: CryptoService,
    private readonly deals: DealService,
    private readonly settings: SettingsService,
  ) {}

  /**
   * The default notary and the deal term (docs/09 §3.6): the winner sees them from the moment the deal exists; the
   * exact meeting (possibly another notary) is set by an admin later.
   */
  private async notaryInfo(d: { sellerRespondedAt: Date | null; notaryDeadlineAt: Date | null }) {
    const [notary, deadlines] = await Promise.all([defaultNotaryOf(this.prisma), this.settings.get('deadlines')]);
    // Once the seller agreed, the term is the one this deal got (a later change of the setting does not touch it).
    // Almaty has no daylight saving, so whole days are exact; a time-scaled demo falls back to the setting.
    const own =
      d.sellerRespondedAt && d.notaryDeadlineAt ? Math.round((d.notaryDeadlineAt.getTime() - d.sellerRespondedAt.getTime()) / 86_400_000) : 0;
    return { defaultNotary: notary, notaryDays: own >= 1 ? own : deadlines.notaryDays };
  }

  private async lotInfo(lotIds: string[], lang: string) {
    const lots = await this.prisma.lot.findMany({ where: { id: { in: lotIds } }, include: { translations: true } });
    const banks = await bankNames(this.prisma, lots.map((l) => l.sellerOrgId));
    return new Map(
      lots.map((l) => [
        l.id,
        {
          title: titleOf(l.translations, lang),
          category: categoryOf(l),
          city: l.city,
          addressPublic: l.addressPublic,
          feeBp: l.feePercentBp,
          saleBasis: saleBasisOf(l),
          bank: l.sellerOrgId ? (banks.get(l.sellerOrgId) ?? null) : null,
        },
      ]),
    );
  }

  private async contact(userId: string, orgId: string | null): Promise<Contact> {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { person: true, phones: { where: { isPrimary: true } } } });
    const org = orgId ? await this.prisma.organization.findUnique({ where: { id: orgId } }) : null;
    return { fullName: u.person?.fullName ?? '', phone: u.phones[0] ? this.crypto.decrypt(u.phones[0].phoneEnc) : null, company: org?.name ?? null };
  }

  /** The seller's entry fee of the deal's lot: the latest row (PAID while the deal runs, then APPLIED/FORFEITED…). */
  private listingFee(d: Deal): Promise<ListingFee | null> {
    return this.prisma.listingFee.findFirst({ where: { lotId: d.lotId }, orderBy: { createdAt: 'desc' } });
  }

  /**
   * What the seller will get (docs/01 §3, docs/08 §2.3): the fee, how much of it the entry fee covers, the part taken
   * from the deposit, what is released to the available balance and a possible debt. On the seller's refusal: the kept
   * entry fee and the winner's compensation. `viewer` limits the seller's figures to the seller and the admin.
   */
  private money(d: Deal, feeBp: number, fee: ListingFee | null, viewer: DealRole | 'ADMIN') {
    const total = d.feeTiyn ?? dealFee(d.priceTenge, feeBp);
    const deposit = d.depositTiyn;
    const completed = d.status === 'COMPLETED';
    const listing = completed ? d.listingFeeAppliedTiyn + d.listingFeeReturnedTiyn : fee?.status === 'PAID' ? fee.amountTiyn : 0n;
    const s = settleFee(deposit ?? 0n, total, listing);
    const forfeited = fee && fee.status === 'FORFEITED' && fee.dealId === d.id ? fee : null;
    const sellerSide = viewer !== 'BUYER';
    return {
      depositTiyn: deposit,
      feeBp: d.feeBp ?? feeBp,
      feeTiyn: total,
      /** The seller's entry fee counted towards the fee (0 when waived or not paid). */
      listingFeeTiyn: sellerSide ? listing : null,
      feeFromListingTiyn: sellerSide ? s.feeFromListing : null,
      feeFromDepositTiyn: sellerSide && deposit ? s.feeFromDeposit : null,
      listingReturnedTiyn: sellerSide ? s.listingReturned : null,
      /** Released to the seller's available balance on completion: the rest of the deposit and of the entry fee. */
      sellerNetTiyn: sellerSide && deposit ? s.sellerReleased + s.listingReturned : null,
      feeDebtTiyn: completed ? d.feeDebtTiyn : deposit ? s.sellerDebt : null,
      feeDebtPaid: !!d.feeDebtPaidAt,
      /** The buyer pays this to the seller at the notary. */
      remainderTiyn: deposit ? tengeToTiyn(d.priceTenge) - deposit : null,
      /** The seller refused or kept silent: the entry fee was kept; the winner got this part of it. */
      listingFeeForfeitedTiyn: sellerSide && forfeited ? forfeited.amountTiyn : null,
      compensationTiyn: forfeited && (viewer === 'ADMIN' || (viewer === 'BUYER' && forfeited.compensationUserId === d.buyerUserId)) ? forfeited.compensationTiyn : null,
      /**
       * «Гарантийный взнос + аванс покупателя − комиссия = к выплате / к доплате у нотариуса» (docs/09 §3.4), the same
       * numbers the ledger will post. The seller's side only; null until the winner's advance is with the deal.
       */
      settlement: sellerSide && deposit && !forfeited ? sellerSettlementView(s) : null,
    };
  }

  private base(
    d: Deal,
    info: { title: string; category: AssetCategory; city: string; addressPublic: string; feeBp: number; saleBasis: SaleBasis; bank: string | null } | undefined,
  ) {
    return {
      id: d.id,
      lotId: d.lotId,
      auctionId: d.auctionId,
      lotTitle: info?.title ?? '',
      /** For the label of the formalization step: notary for real estate, «оформление сделки» otherwise. */
      category: info?.category ?? 'APARTMENT',
      city: info?.city ?? '',
      addressPublic: info?.addressPublic ?? '',
      /** Stage 12: the basis of the sale and the bank selling the lot (its name is public; null for other sellers). */
      saleBasis: info?.saleBasis ?? 'OWNER',
      sellerBank: info?.bank ?? null,
      priceTenge: d.priceTenge,
      attemptNo: d.attemptNo,
      status: d.status,
      closed: DEAL_CLOSED.includes(d.status as DealStatus),
      sellerDeadlineAt: d.sellerDeadlineAt,
      sellerBanAt: d.sellerBanAt,
      sellerRespondedAt: d.sellerRespondedAt,
      notaryDeadlineAt: d.notaryDeadlineAt,
      meeting: d.notaryMeetingJson as { at: string; notary: string; address: string; note: string } | null,
      notarySignedAt: d.notarySignedAt,
      reviewReason: d.reviewReason,
      sellerConfirmed: !!d.sellerConfirmedAt,
      buyerConfirmed: !!d.buyerConfirmedAt,
      closedAt: d.closedAt,
      closedReason: d.closedReason,
      createdAt: d.createdAt,
    };
  }

  private offerView(o: BackupOffer, title: string) {
    return { id: o.id, lotId: o.lotId, lotTitle: title, priceTenge: o.priceTenge, expiresAt: o.expiresAt, status: o.status, newDealId: o.newDealId };
  }

  /** Deals where the user is the buyer or on the selling side, and offers addressed to them. */
  async myList(userId: string, lang: string) {
    const orgs = await this.prisma.organizationMember.findMany({ where: { userId, status: 'ACTIVE' }, select: { orgId: true } });
    const deals = await this.prisma.deal.findMany({
      where: { OR: [{ buyerUserId: userId }, { sellerUserId: userId }, ...(orgs.length ? [{ sellerOrgId: { in: orgs.map((o) => o.orgId) } }] : [])] },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const offers = await this.prisma.backupOffer.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 50 });
    const info = await this.lotInfo([...new Set([...deals.map((d) => d.lotId), ...offers.map((o) => o.lotId)])], lang);
    return {
      serverTime: this.clock.now(),
      deals: deals.map((d) => ({ ...this.base(d, info.get(d.lotId)), role: (d.buyerUserId === userId ? 'BUYER' : 'SELLER') as DealRole })),
      offers: offers.map((o) => this.offerView(o, info.get(o.lotId)?.title ?? '')),
    };
  }

  /** One deal for a party. Contacts appear only after the seller agreed, and only to the two sides (AT04). */
  async one(userId: string, dealId: string, lang: string) {
    const d = await this.prisma.deal.findUnique({ where: { id: dealId } });
    if (!d) throw new DomainError('DEAL_NOT_FOUND', 404);
    const role = await this.deals.roleOf(this.prisma, d, userId);
    if (!role) throw new DomainError('DEAL_NOT_FOUND', 404);
    const info = (await this.lotInfo([d.lotId], lang)).get(d.lotId);
    const open = DEAL_CONTACTS_OPEN.includes(d.status as DealStatus);
    const part = await this.prisma.participation.findUnique({ where: { id: d.buyerParticipationId }, select: { actingOrgId: true } });
    const penalty = await this.prisma.penalty.findUnique({ where: { dealId: d.id } });
    const offer = role === 'SELLER' ? null : await this.prisma.backupOffer.findUnique({ where: { dealIdPrev: d.id } });
    const seller = await this.prisma.user.findUnique({ where: { id: d.sellerUserId }, select: { status: true, frozenReason: true } });
    return {
      ...this.base(d, info),
      role,
      serverTime: this.clock.now(),
      money: this.money(d, info?.feeBp ?? 500, await this.listingFee(d), role),
      ...(await this.notaryInfo(d)),
      counterparty: open ? (role === 'SELLER' ? await this.contact(d.buyerUserId, part?.actingOrgId ?? null) : await this.contact(d.sellerUserId, d.sellerOrgId)) : null,
      sellerFrozen: role === 'SELLER' && seller?.status === 'FROZEN',
      penalty: penalty ? { percent: penalty.percent, amountTiyn: penalty.amountTiyn, toSellerTiyn: role === 'SELLER' ? penalty.toSellerTiyn : null, refundTiyn: role === 'BUYER' ? penalty.refundTiyn : null } : null,
      nextOffer: offer ? { status: offer.status, expiresAt: offer.expiresAt } : null,
    };
  }

  // ───────── admin ─────────

  private async people(userIds: string[]) {
    const users = await this.prisma.user.findMany({ where: { id: { in: userIds } }, include: { person: true, phones: { where: { isPrimary: true } } } });
    return new Map(
      users.map((u) => {
        const iin = u.person?.iinEnc ? this.crypto.decrypt(u.person.iinEnc) : null;
        return [u.id, { userId: u.id, fullName: u.person?.fullName ?? '', maskedIin: iin ? maskIin(iin) : null, phone: u.phones[0] ? this.crypto.decrypt(u.phones[0].phoneEnc) : null, status: u.status }];
      }),
    );
  }

  /** Board: every open deal by status, the recently closed ones, and the open tasks. */
  async board(lang: string) {
    const closedSince = new Date(this.clock.now().getTime() - 30 * 86_400_000);
    const deals = await this.prisma.deal.findMany({
      where: { OR: [{ status: { notIn: [...DEAL_CLOSED] } }, { closedAt: { gte: closedSince } }] },
      orderBy: { updatedAt: 'desc' },
      take: 500,
    });
    const info = await this.lotInfo([...new Set(deals.map((d) => d.lotId))], lang);
    const people = await this.people([...new Set(deals.flatMap((d) => [d.buyerUserId, d.sellerUserId]))]);
    // Receipts to check have their own queue («Деньги → Чеки», stage 15); overdue ones stay here as alerts.
    const tasks = await this.prisma.adminTask.findMany({ where: { status: 'OPEN', type: { not: 'RECEIPT_TO_REVIEW' } }, orderBy: { createdAt: 'asc' }, take: 200 });
    const pending = await this.prisma.approval.findMany({ where: { status: 'PENDING', actionType: 'PENALTY', refType: 'deal' }, select: { refId: true } });
    const pendingIds = new Set(pending.map((p) => p.refId));
    const offers = await this.prisma.backupOffer.findMany({ where: { status: 'SENT' }, select: { dealIdPrev: true, expiresAt: true } });
    return {
      serverTime: this.clock.now(),
      statuses: DEAL_STATUSES,
      deals: deals.map((d) => ({
        ...this.base(d, info.get(d.lotId)),
        buyer: people.get(d.buyerUserId)?.fullName ?? '',
        seller: people.get(d.sellerUserId)?.fullName ?? '',
        pendingApproval: pendingIds.has(d.id),
        offerExpiresAt: offers.find((o) => o.dealIdPrev === d.id)?.expiresAt ?? null,
      })),
      tasks: tasks.map((t) => ({ id: t.id, type: t.type, dealId: t.dealId, lotId: t.lotId, lotTitle: t.lotId ? (info.get(t.lotId)?.title ?? '') : '', createdAt: t.createdAt })),
    };
  }

  /** Full card for the admin: both sides, money, approvals, the offer to the runner-up and the timeline. */
  async adminOne(dealId: string, lang: string) {
    const d = await this.prisma.deal.findUnique({ where: { id: dealId } });
    if (!d) throw new DomainError('DEAL_NOT_FOUND', 404);
    const info = (await this.lotInfo([d.lotId], lang)).get(d.lotId);
    const [approvals, penalty, offer, events, part, org, tasks, incidents] = await Promise.all([
      this.prisma.approval.findMany({ where: { refType: 'deal', refId: d.id }, orderBy: { createdAt: 'desc' } }),
      this.prisma.penalty.findUnique({ where: { dealId: d.id } }),
      this.prisma.backupOffer.findUnique({ where: { dealIdPrev: d.id } }),
      this.prisma.auditEvent.findMany({ where: { targetType: 'deal', targetId: d.id }, orderBy: { at: 'asc' }, take: 200 }),
      this.prisma.participation.findUnique({ where: { id: d.buyerParticipationId } }),
      d.sellerOrgId ? this.prisma.organization.findUnique({ where: { id: d.sellerOrgId } }) : null,
      this.prisma.adminTask.findMany({ where: { dealId: d.id, status: 'OPEN' } }),
      this.prisma.incident.findMany({ where: { dealId: d.id } }),
    ]);
    const ids = new Set<string>([d.buyerUserId, d.sellerUserId]);
    for (const a of approvals) {
      ids.add(a.requestedBy);
      if (a.approvedBy) ids.add(a.approvedBy);
    }
    for (const e of events) if (e.actorUserId) ids.add(e.actorUserId);
    if (offer) ids.add(offer.userId);
    const people = await this.people([...ids]);
    const name = (id: string | null) => (id ? (people.get(id)?.fullName ?? '') : '');
    return {
      ...this.base(d, info),
      serverTime: this.clock.now(),
      money: this.money(d, info?.feeBp ?? 500, await this.listingFee(d), 'ADMIN'),
      ...(await this.notaryInfo(d)),
      buyer: { ...people.get(d.buyerUserId), pseudonymNo: part?.pseudonymNo ?? null, participationStatus: part?.status ?? null },
      seller: { ...people.get(d.sellerUserId), company: org?.name ?? null },
      buyerRefusedAt: d.buyerRefusedAt,
      adminReviewNote: d.adminReviewNote,
      approvals: approvals.map((a) => ({
        id: a.id,
        status: a.status,
        reason: a.reason,
        payload: a.payloadJson as { percent: number; banUntil: string | null; penaltyTiyn: string; refundTiyn: string },
        requestedBy: a.requestedBy,
        requestedByName: name(a.requestedBy),
        approvedByName: name(a.approvedBy),
        decisionNote: a.decisionNote,
        createdAt: a.createdAt,
        decidedAt: a.decidedAt,
      })),
      penalty: penalty ? { percent: penalty.percent, amountTiyn: penalty.amountTiyn, toSellerTiyn: penalty.toSellerTiyn, toPlatformTiyn: penalty.toPlatformTiyn, refundTiyn: penalty.refundTiyn, reason: penalty.reason } : null,
      offer: offer ? { id: offer.id, status: offer.status, priceTenge: offer.priceTenge, expiresAt: offer.expiresAt, userName: name(offer.userId), newDealId: offer.newDealId } : null,
      incidents: incidents.map((i) => ({ id: i.id, type: i.type, subjectType: i.subjectType, createdAt: i.createdAt })),
      tasks: tasks.map((t) => t.type),
      timeline: events.map((e) => ({ id: e.id, at: e.at, action: e.action, actor: name(e.actorUserId), reason: e.reason })),
    };
  }
}
