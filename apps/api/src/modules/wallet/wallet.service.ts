import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { pseudonym } from '@jso/shared';
import { PrismaService } from '../../common/db/prisma.service';
import { CryptoService, maskIin } from '../../common/crypto/crypto.service';
import { LedgerService } from '../ledger/ledger.service';
import { titleOf } from './participation.service';

/** Read side of the money: the user's wallet and the admin lists (payments, refunds, journal). */
@Injectable()
export class WalletService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly ledger: LedgerService,
  ) {}

  /** What a hold or an entry belongs to: a participation (the buyer's deposit) or a deal (the deposit on the seller's side). */
  private async partsInfo(ids: string[], lang: string) {
    type Info = { lotId: string; lotTitle: string; status: string; pseudonym: string | null; kind: 'PARTICIPATION' | 'DEAL' | 'PAYOUT' };
    const out = new Map<string, Info>();
    if (ids.length === 0) return out;
    const rows = await this.prisma.participation.findMany({
      where: { id: { in: ids } },
      include: { auction: { include: { lot: { include: { translations: true } } } } },
    });
    for (const p of rows) {
      out.set(p.id, { lotId: p.auction.lotId, lotTitle: titleOf(p.auction.lot.translations, lang), status: p.status, pseudonym: p.pseudonymNo ? pseudonym(p.pseudonymNo) : null, kind: 'PARTICIPATION' });
    }
    const rest = ids.filter((id) => !out.has(id));
    if (rest.length) {
      const deals = await this.prisma.deal.findMany({ where: { id: { in: rest } } });
      const lots = await this.prisma.lot.findMany({ where: { id: { in: deals.map((d) => d.lotId) } }, include: { translations: true } });
      for (const d of deals) {
        out.set(d.id, { lotId: d.lotId, lotTitle: titleOf(lots.find((l) => l.id === d.lotId)?.translations ?? [], lang), status: d.status, pseudonym: null, kind: 'DEAL' });
      }
    }
    const left = ids.filter((id) => !out.has(id));
    if (left.length) {
      const payouts = await this.prisma.payout.findMany({ where: { id: { in: left } }, select: { id: true, status: true } });
      for (const p of payouts) out.set(p.id, { lotId: '', lotTitle: '', status: p.status, pseudonym: null, kind: 'PAYOUT' });
    }
    return out;
  }

  /** Available / frozen, with every frozen amount tied to its lot. */
  async wallet(userId: string, lang: string) {
    const balances = await this.ledger.userBalances(userId);
    const holds = await this.ledger.userHolds(userId);
    const info = await this.partsInfo(holds.map((h) => h.holdRef), lang);
    return {
      ...balances,
      holds: holds.map((h) => ({ holdRef: h.holdRef, amountTiyn: h.amountTiyn, ...(info.get(h.holdRef) ?? { lotId: null, lotTitle: '', status: '', pseudonym: null, kind: 'PARTICIPATION' as const }) })),
    };
  }

  /** History of the user's own postings, newest first, each with its basis (lot) and refund status. */
  async entries(userId: string, lang: string, page: number, pageSize: number) {
    const accounts = await this.prisma.ledgerAccount.findMany({ where: { ownerType: 'USER', ownerId: userId } });
    const where: Prisma.PostingWhereInput = { accountId: { in: accounts.map((a) => a.id) } };
    const [total, rows] = await Promise.all([
      this.prisma.posting.count({ where }),
      this.prisma.posting.findMany({ where, include: { entry: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
    ]);
    const info = await this.partsInfo([...new Set(rows.map((r) => r.holdRef ?? r.entry.refId))], lang);
    const refunds = await this.prisma.refund.findMany({ where: { participationId: { in: [...info.keys()] } } });
    return {
      total,
      page,
      pageSize,
      items: rows.map((r) => {
        const part = info.get(r.holdRef ?? r.entry.refId);
        const refund = r.entry.type === 'DEPOSIT_REFUND' ? refunds.find((x) => `deposit-refund:${x.paymentId}` === r.entry.idempotencyKey) : undefined;
        return {
          id: r.id,
          at: r.createdAt,
          type: r.entry.type,
          account: accounts.find((a) => a.id === r.accountId)?.kind ?? '',
          amountTiyn: r.amountTiyn,
          lotId: part?.lotId ?? null,
          lotTitle: part?.lotTitle ?? '',
          refundStatus: refund?.status ?? null,
        };
      }),
    };
  }

  private who(u: { id: string; person: { fullName: string; iinEnc: Uint8Array | null } | null }) {
    const iin = u.person?.iinEnc ? this.crypto.decrypt(u.person.iinEnc) : null;
    return { userId: u.id, fullName: u.person?.fullName ?? '', maskedIin: iin ? maskIin(iin) : null };
  }

  async adminPayments(q: { status?: string; page: number; pageSize: number }) {
    const where: Prisma.PaymentWhereInput = q.status ? { status: q.status } : {};
    const [total, rows] = await Promise.all([
      this.prisma.payment.count({ where }),
      this.prisma.payment.findMany({
        where,
        include: { user: { include: { person: true } }, participation: { include: { auction: { include: { lot: { include: { translations: true } } } } } } },
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      total,
      page: q.page,
      pageSize: q.pageSize,
      items: rows.map((p) => ({
        id: p.id,
        ...this.who(p.user),
        lotId: p.participation.auction.lotId,
        lotTitle: titleOf(p.participation.auction.lot.translations),
        amountTiyn: p.amountTiyn,
        paidTiyn: p.paidTiyn,
        status: p.status,
        provider: p.provider,
        providerPaymentId: p.providerPaymentId,
        createdAt: p.createdAt,
        paidAt: p.paidAt,
      })),
    };
  }

  async adminRefunds(q: { status?: string; page: number; pageSize: number }) {
    const where: Prisma.RefundWhereInput = q.status ? { status: q.status } : {};
    const [total, rows] = await Promise.all([
      this.prisma.refund.count({ where }),
      this.prisma.refund.findMany({
        where,
        include: { payment: { include: { user: { include: { person: true } } } }, participation: { include: { auction: { include: { lot: { include: { translations: true } } } } } } },
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      total,
      page: q.page,
      pageSize: q.pageSize,
      items: rows.map((r) => ({
        id: r.id,
        paymentId: r.paymentId,
        ...this.who(r.payment.user),
        lotId: r.participation.auction.lotId,
        lotTitle: titleOf(r.participation.auction.lot.translations),
        amountTiyn: r.amountTiyn,
        status: r.status,
        reason: r.reason,
        attempts: r.attempts,
        lastError: r.lastError,
        providerRefundId: r.providerRefundId,
        createdAt: r.createdAt,
        completedAt: r.completedAt,
      })),
    };
  }

  async adminFinance() {
    const [balances, reconciliation] = await Promise.all([this.ledger.platformBalances(), this.ledger.reconcile()]);
    return { balances, reconciliation };
  }

  /** Read-only journal: entries with their postings. */
  async adminJournal(q: { type?: string; page: number; pageSize: number }) {
    const where: Prisma.JournalEntryWhereInput = q.type ? { type: q.type } : {};
    const [total, rows] = await Promise.all([
      this.prisma.journalEntry.count({ where }),
      this.prisma.journalEntry.findMany({
        where,
        include: { postings: { include: { account: true }, orderBy: { amountTiyn: 'asc' } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    const userIds = [...new Set(rows.flatMap((e) => e.postings.filter((p) => p.account.ownerType === 'USER').map((p) => p.account.ownerId)))];
    const people = await this.prisma.personProfile.findMany({ where: { userId: { in: userIds } }, select: { userId: true, fullName: true } });
    const name = new Map(people.map((p) => [p.userId, p.fullName]));
    return {
      total,
      page: q.page,
      pageSize: q.pageSize,
      items: rows.map((e) => ({
        id: e.id,
        at: e.createdAt,
        type: e.type,
        refType: e.refType,
        refId: e.refId,
        memo: e.memo,
        postings: e.postings.map((p) => ({
          account: p.account.kind,
          owner: p.account.ownerType === 'USER' ? (name.get(p.account.ownerId) ?? p.account.ownerId) : null,
          amountTiyn: p.amountTiyn,
          holdRef: p.holdRef,
        })),
      })),
    };
  }
}
