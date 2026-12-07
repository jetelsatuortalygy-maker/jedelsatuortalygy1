import type { Db } from '../../common/db/prisma.service';
import { DomainError } from '../../common/errors/domain-error';

/** A legal subject as stored in the registries: HMAC of the ИИН/БИН or of the ЭЦП certificate subject. */
export interface Subject {
  type: 'IIN' | 'BIN' | 'EDS';
  hash: string;
}

/** The person behind a user: ИИН, or the ЭЦП subject for those who signed up without an ИИН. */
export async function personSubject(db: Db, userId: string): Promise<Subject & { type: 'IIN' | 'EDS' }> {
  const person = await db.personProfile.findUniqueOrThrow({ where: { userId } });
  if (person.iinHash) return { type: 'IIN', hash: person.iinHash };
  if (person.certSubjectHash) return { type: 'EDS', hash: person.certSubjectHash };
  throw new DomainError('INTERNAL', 500, { reason: 'SUBJECT_UNKNOWN' });
}

/**
 * Who sells: the company (БИН) when the lot was listed on its behalf, otherwise the person. Used for bans after a
 * refused deal and for the registry key of assets that belong to a holder (shares, securities, debts).
 */
export async function sellerSubject(db: Db, seller: { sellerUserId: string; sellerOrgId: string | null }): Promise<Subject> {
  if (seller.sellerOrgId) {
    const org = await db.organization.findUniqueOrThrow({ where: { id: seller.sellerOrgId } });
    return { type: 'BIN', hash: org.binHash };
  }
  return personSubject(db, seller.sellerUserId);
}
