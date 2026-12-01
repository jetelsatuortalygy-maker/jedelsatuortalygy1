import { Prisma } from '@prisma/client';
import {
  accountKey,
  LedgerRuleError,
  mustStayNonNegative,
  NIL_UUID,
  validatePostings,
  type AccountKind,
  type AccountRef,
  type EntryType,
  type PostingInput,
} from '@jso/shared';
import type { Db } from '../../common/db/prisma.service';
import { DomainError } from '../../common/errors/domain-error';

export interface EntryInput {
  type: EntryType;
  /** What the money movement belongs to: participation, deal, payout… */
  refType: string;
  refId: string;
  /** The same key never produces a second entry. */
  idempotencyKey: string;
  createdBy?: string | null;
  approvedBy?: string | null;
  memo?: string;
  postings: PostingInput[];
}

interface AccountRow {
  id: string;
  kind: AccountKind;
  balance_tiyn: bigint;
}

const ownerId = (a: AccountRef) => (a.owner === 'USER' ? a.userId : NIL_UUID);

/**
 * The only way money moves (CLAUDE.md §1.2). Must run inside a transaction:
 * 1) validates double entry in code; 2) locks the accounts in id order (no deadlocks);
 * 3) refuses to overdraw an account or a single hold; 4) writes the immutable entry.
 * Database triggers repeat the invariants (sum = 0, append-only, balance only via postings).
 */
export async function postEntry(db: Db, e: EntryInput): Promise<{ entryId: string; created: boolean }> {
  try {
    validatePostings(e.postings);
  } catch (err) {
    if (err instanceof LedgerRuleError) throw new DomainError('LEDGER_RULE_VIOLATED', 500, { rule: err.rule });
    throw err;
  }
  const seen = await db.journalEntry.findUnique({ where: { idempotencyKey: e.idempotencyKey }, select: { id: true } });
  if (seen) return { entryId: seen.id, created: false };

  const refs = new Map<string, AccountRef>();
  for (const p of e.postings) refs.set(accountKey(p.account), p.account);
  await db.ledgerAccount.createMany({
    data: [...refs.values()].map((a) => ({ ownerType: a.owner, ownerId: ownerId(a), kind: a.kind })),
    skipDuplicates: true,
  });
  const found = await db.ledgerAccount.findMany({
    where: { OR: [...refs.values()].map((a) => ({ ownerType: a.owner, ownerId: ownerId(a), kind: a.kind })) },
    select: { id: true, ownerType: true, ownerId: true, kind: true },
  });
  const idByKey = new Map(found.map((a) => [`${a.ownerType}:${a.ownerId}:${a.kind}`, a.id]));
  const ids = [...idByKey.values()].sort();
  const locked = await db.$queryRaw<AccountRow[]>(
    Prisma.sql`SELECT id, kind, balance_tiyn FROM ledger_accounts WHERE id IN (${Prisma.join(ids.map((i) => Prisma.sql`${i}::uuid`))}) ORDER BY id FOR UPDATE`,
  );
  // A concurrent caller with the same key may have committed while we waited for the locks.
  const again = await db.journalEntry.findUnique({ where: { idempotencyKey: e.idempotencyKey }, select: { id: true } });
  if (again) return { entryId: again.id, created: false };

  const rowById = new Map(locked.map((r) => [r.id, r]));
  const accountDelta = new Map<string, bigint>();
  const holdDelta = new Map<string, { accountId: string; holdRef: string; delta: bigint }>();
  const rows = e.postings.map((p) => {
    const accountId = idByKey.get(accountKey(p.account));
    if (!accountId) throw new DomainError('LEDGER_RULE_VIOLATED', 500, { rule: 'ACCOUNT_MISSING' });
    accountDelta.set(accountId, (accountDelta.get(accountId) ?? 0n) + p.amountTiyn);
    if (p.holdRef) {
      const k = `${accountId}:${p.holdRef}`;
      const h = holdDelta.get(k) ?? { accountId, holdRef: p.holdRef, delta: 0n };
      h.delta += p.amountTiyn;
      holdDelta.set(k, h);
    }
    return { accountId, amountTiyn: p.amountTiyn, holdRef: p.holdRef ?? null };
  });
  for (const [accountId, delta] of accountDelta) {
    const row = rowById.get(accountId);
    if (!row) throw new DomainError('LEDGER_RULE_VIOLATED', 500, { rule: 'ACCOUNT_NOT_LOCKED' });
    if (mustStayNonNegative(row.kind) && row.balance_tiyn + delta < 0n) {
      throw new DomainError('INSUFFICIENT_FUNDS', 409, { kind: row.kind });
    }
  }
  for (const h of holdDelta.values()) {
    if (h.delta >= 0n) continue;
    const held = await holdBalanceByAccount(db, h.accountId, h.holdRef);
    if (held + h.delta < 0n) throw new DomainError('INSUFFICIENT_FUNDS', 409, { kind: 'FROZEN', holdRef: h.holdRef });
  }

  const entry = await db.journalEntry.create({
    data: {
      type: e.type,
      refType: e.refType,
      refId: e.refId,
      idempotencyKey: e.idempotencyKey,
      createdBy: e.createdBy ?? null,
      approvedBy: e.approvedBy ?? null,
      memo: e.memo,
    },
  });
  await db.posting.createMany({ data: rows.map((r) => ({ ...r, entryId: entry.id })) });
  return { entryId: entry.id, created: true };
}

async function holdBalanceByAccount(db: Db, accountId: string, holdRef: string): Promise<bigint> {
  const r = await db.posting.aggregate({ where: { accountId, holdRef }, _sum: { amountTiyn: true } });
  return r._sum.amountTiyn ?? 0n;
}

/** Money frozen for a user under one hold (participation or deal). */
export async function holdBalance(db: Db, userId: string, holdRef: string): Promise<bigint> {
  const acc = await db.ledgerAccount.findUnique({
    where: { ownerType_ownerId_kind: { ownerType: 'USER', ownerId: userId, kind: 'FROZEN' } },
    select: { id: true },
  });
  return acc ? holdBalanceByAccount(db, acc.id, holdRef) : 0n;
}
