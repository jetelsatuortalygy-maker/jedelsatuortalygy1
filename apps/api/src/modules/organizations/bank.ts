import { isBankSaleBasis, saleBasisAllowed, type OrganizationKind, type SaleBasis } from '@jso/shared';
import type { Db } from '../../common/db/prisma.service';
import { DomainError } from '../../common/errors/domain-error';

/** The public face of a bank seller (docs/08 §4): the bank's name is public, its employees' names never are. */
export type PublicSeller = { kind: 'BANK'; name: string } | null;

export const orgKindOf = (kind: string | null | undefined): OrganizationKind => (kind === 'BANK' ? 'BANK' : 'COMPANY');

/** Names of the organizations among `orgIds` that are banks now (one query for a page of lots or deals). */
export async function bankNames(db: Db, orgIds: ReadonlyArray<string | null | undefined>): Promise<Map<string, string>> {
  const ids = [...new Set(orgIds.filter((x): x is string => !!x))];
  if (!ids.length) return new Map();
  const rows = await db.organization.findMany({ where: { id: { in: ids }, kind: 'BANK' }, select: { id: true, name: true } });
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** `seller` of the public catalog and lot page: the bank and its name, or null for every other seller. */
export function publicSeller(banks: Map<string, string>, sellerOrgId: string | null): PublicSeller {
  const name = sellerOrgId ? banks.get(sellerOrgId) : undefined;
  return name ? { kind: 'BANK', name } : null;
}

/** Ids of every accredited bank (the «только от банков» filters). */
export async function bankIds(db: Db): Promise<string[]> {
  return (await db.organization.findMany({ where: { kind: 'BANK' }, select: { id: true } })).map((o) => o.id);
}

/**
 * The sale basis must fit the organization the lot is listed for: PLEDGE and BANK_OWNED only for a bank
 * (SALE_BASIS_NOT_ALLOWED, 403, otherwise — whatever the client shows). For a bank basis the organization row is read
 * `FOR SHARE`: an administrator taking the bank status off (`FOR UPDATE`) waits for this transaction, so a bank lot is
 * never created after the check «no open bank lots» of the revocation.
 */
export async function assertSaleBasisAllowed(db: Db, basis: SaleBasis, sellerOrgId: string | null): Promise<void> {
  if (!isBankSaleBasis(basis)) return;
  let kind: OrganizationKind | null = null;
  if (sellerOrgId) {
    const rows = await db.$queryRaw<Array<{ kind: string }>>`SELECT kind FROM organizations WHERE id = ${sellerOrgId}::uuid FOR SHARE`;
    kind = rows[0] ? orgKindOf(rows[0].kind) : null;
  }
  if (!saleBasisAllowed(basis, kind)) throw new DomainError('SALE_BASIS_NOT_ALLOWED', 403, { saleBasis: basis });
}
