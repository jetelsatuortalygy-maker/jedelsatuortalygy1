import { Injectable } from '@nestjs/common';
import { NIL_UUID } from '@jso/shared';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { holdBalance, postEntry, type EntryInput } from './ledger.core';

export interface Reconciliation {
  ok: boolean;
  /** Sum of all postings: must be zero. */
  totalTiyn: bigint;
  /** Accounts whose cached balance differs from the sum of their postings. */
  cacheMismatches: Array<{ accountId: string; kind: string; cachedTiyn: bigint; postedTiyn: bigint }>;
  unbalancedEntries: number;
  /** Money at the provider by the ledger (−PSP_CLEARING) and by payments/refunds. */
  clearingLedgerTiyn: bigint;
  clearingExpectedTiyn: bigint;
  refundsInFlightTiyn: bigint;
  /** Sellers' entry fees: frozen by the ledger under fee holds against the PAID fees (docs/08 §2). */
  listingFeesHeldTiyn: bigint;
  listingFeesExpectedTiyn: bigint;
  /** Stage 15 (docs/09 §2.8): the last bank statement check; a difference stops payouts until a matching check. */
  bankCheckDifferenceTiyn: bigint | null;
}

/** Ledger facade for business modules. `post` is the single entry point for money (CLAUDE.md §1.2). */
@Injectable()
export class LedgerService {
  constructor(private readonly prisma: PrismaService) {}

  post(db: Db, entry: EntryInput) {
    return postEntry(db, entry);
  }

  holdBalance(db: Db, userId: string, holdRef: string) {
    return holdBalance(db, userId, holdRef);
  }

  async userBalances(userId: string, db: Db = this.prisma): Promise<{ availableTiyn: bigint; frozenTiyn: bigint }> {
    const rows = await db.ledgerAccount.findMany({ where: { ownerType: 'USER', ownerId: userId } });
    const of = (kind: string) => rows.find((r) => r.kind === kind)?.balanceTiyn ?? 0n;
    return { availableTiyn: of('AVAILABLE'), frozenTiyn: of('FROZEN') };
  }

  /** Non-zero holds of a user: how much is frozen and under which participation/deal. */
  async userHolds(userId: string, db: Db = this.prisma): Promise<Array<{ holdRef: string; amountTiyn: bigint }>> {
    const acc = await db.ledgerAccount.findUnique({
      where: { ownerType_ownerId_kind: { ownerType: 'USER', ownerId: userId, kind: 'FROZEN' } },
    });
    if (!acc) return [];
    const groups = await db.posting.groupBy({ by: ['holdRef'], where: { accountId: acc.id }, _sum: { amountTiyn: true } });
    return groups
      .filter((g) => g.holdRef && (g._sum.amountTiyn ?? 0n) !== 0n)
      .map((g) => ({ holdRef: g.holdRef as string, amountTiyn: g._sum.amountTiyn ?? 0n }));
  }

  async platformBalances(db: Db = this.prisma) {
    const rows = await db.ledgerAccount.findMany({ where: { ownerId: NIL_UUID } });
    const of = (kind: string) => rows.find((r) => r.kind === kind)?.balanceTiyn ?? 0n;
    const users = await db.ledgerAccount.groupBy({ by: ['kind'], where: { ownerType: 'USER' }, _sum: { balanceTiyn: true } });
    const sum = (kind: string) => users.find((u) => u.kind === kind)?._sum.balanceTiyn ?? 0n;
    const fees = await this.listingFeeHolds(db);
    const kept = await db.$queryRaw<Array<{ s: bigint | null }>>`
      SELECT SUM(p.amount_tiyn)::bigint AS s FROM postings p
      JOIN journal_entries e ON e.id = p.entry_id AND e.type = 'LISTING_FEE_FORFEIT'
      JOIN ledger_accounts a ON a.id = p.account_id AND a.kind = 'PLATFORM_REVENUE'`;
    return {
      platformRevenueTiyn: of('PLATFORM_REVENUE'),
      pspClearingTiyn: of('PSP_CLEARING'),
      sellerFeeDebtTiyn: of('SELLER_FEE_DEBT'),
      usersFrozenTiyn: sum('FROZEN'),
      usersAvailableTiyn: sum('AVAILABLE'),
      /** Sellers' entry fees frozen now (part of usersFrozenTiyn). */
      listingFeesFrozenTiyn: fees.held,
      /** Revenue from kept entry fees (part of platformRevenueTiyn). */
      listingFeesKeptTiyn: kept[0]?.s ?? 0n,
    };
  }

  /** Frozen money under entry-fee holds, and what the PAID fees say should be frozen. */
  async listingFeeHolds(db: Db = this.prisma): Promise<{ held: bigint; expected: bigint }> {
    const held = await db.$queryRaw<Array<{ s: bigint | null }>>`
      SELECT SUM(p.amount_tiyn)::bigint AS s FROM postings p
      JOIN ledger_accounts a ON a.id = p.account_id AND a.kind = 'FROZEN'
      JOIN listing_fees f ON f.id = p.hold_ref`;
    const expected = await db.listingFee.aggregate({ where: { status: 'PAID' }, _sum: { amountTiyn: true } });
    return { held: held[0]?.s ?? 0n, expected: expected._sum.amountTiyn ?? 0n };
  }

  /** Money on the provider / bank account by the books (−PSP_CLEARING) from the postings made before `cutoff`. */
  async clearingAt(cutoff: Date, db: Db = this.prisma): Promise<bigint> {
    const rows = await db.$queryRaw<Array<{ s: bigint | null }>>`
      SELECT SUM(p.amount_tiyn)::bigint AS s FROM postings p
      JOIN ledger_accounts a ON a.id = p.account_id AND a.kind = 'PSP_CLEARING'
      WHERE p.created_at < ${cutoff}`;
    return -(rows[0]?.s ?? 0n);
  }

  /**
   * Daily reconciliation (docs/03, docs/06 §1): cached balances against postings, every entry balanced,
   * and the provider money by the ledger against payments minus refunds and payouts.
   */
  async reconcile(db: Db = this.prisma): Promise<Reconciliation> {
    const total = await db.posting.aggregate({ _sum: { amountTiyn: true } });
    const mism = await db.$queryRaw<Array<{ id: string; kind: string; cached: bigint; posted: bigint }>>`
      SELECT a.id, a.kind, a.balance_tiyn AS cached, COALESCE(SUM(p.amount_tiyn), 0)::bigint AS posted
      FROM ledger_accounts a LEFT JOIN postings p ON p.account_id = a.id
      GROUP BY a.id HAVING a.balance_tiyn <> COALESCE(SUM(p.amount_tiyn), 0)`;
    const unbalanced = await db.$queryRaw<Array<{ n: bigint }>>`
      SELECT COUNT(*)::bigint AS n FROM (
        SELECT e.id FROM journal_entries e LEFT JOIN postings p ON p.entry_id = e.id
        GROUP BY e.id HAVING COALESCE(SUM(p.amount_tiyn), 0) <> 0 OR COUNT(p.id) < 2) t`;
    const clearing = await db.ledgerAccount.findFirst({ where: { ownerType: 'EXTERNAL', kind: 'PSP_CLEARING' } });
    // Stage 15: a payment from the balance never reached the bank, and a refund to the balance never left it.
    const paid = await db.payment.aggregate({ where: { status: { in: ['PAID', 'REFUNDED', 'PARTIALLY_REFUNDED'] }, provider: { not: 'balance' } }, _sum: { paidTiyn: true } });
    const refunds = await db.refund.groupBy({ by: ['status'], where: { destination: 'SOURCE' }, _sum: { amountTiyn: true } });
    const refunded = refunds.reduce((s, r) => s + (r._sum.amountTiyn ?? 0n), 0n);
    const inFlight = refunds.filter((r) => r.status !== 'SUCCEEDED').reduce((s, r) => s + (r._sum.amountTiyn ?? 0n), 0n);
    const clearingLedger = -(clearing?.balanceTiyn ?? 0n);
    const paidOut = await db.payout.aggregate({ where: { status: 'SENT' }, _sum: { amountTiyn: true } });
    const clearingExpected = (paid._sum.paidTiyn ?? 0n) - refunded - (paidOut._sum.amountTiyn ?? 0n);
    const totalTiyn = total._sum.amountTiyn ?? 0n;
    const unbalancedEntries = Number(unbalanced[0]?.n ?? 0n);
    const fees = await this.listingFeeHolds(db);
    const bankCheck = await db.bankBalanceCheck.findFirst({ orderBy: { createdAt: 'desc' }, select: { differenceTiyn: true } });
    const bankOk = !bankCheck || bankCheck.differenceTiyn === 0n;
    return {
      ok: totalTiyn === 0n && mism.length === 0 && unbalancedEntries === 0 && clearingLedger === clearingExpected && fees.held === fees.expected && bankOk,
      totalTiyn,
      cacheMismatches: mism.map((m) => ({ accountId: m.id, kind: m.kind, cachedTiyn: m.cached, postedTiyn: m.posted })),
      unbalancedEntries,
      clearingLedgerTiyn: clearingLedger,
      clearingExpectedTiyn: clearingExpected,
      refundsInFlightTiyn: inFlight,
      listingFeesHeldTiyn: fees.held,
      listingFeesExpectedTiyn: fees.expected,
      bankCheckDifferenceTiyn: bankCheck?.differenceTiyn ?? null,
    };
  }
}
