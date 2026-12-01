import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { CryptoService, maskIin } from '../../common/crypto/crypto.service';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { DomainError } from '../../common/errors/domain-error';
import { SanctionsService } from '../sanctions/sanctions.service';
import { IdentityService } from '../identity/identity.service';
import { NotificationService } from '../notifications/notification.service';

/**
 * ТОО (docs/01 §8): a verified person enters a БИН → Smart Bridge confirms the company and director.
 * The director gets rights immediately; any other representative only after an admin checks the
 * power of attorney (basis, validity, decision with reason).
 */
@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly sanctions: SanctionsService,
    private readonly identity: IdentityService,
    private readonly notifications: NotificationService,
  ) {}

  async add(userId: string, bin: string, ip: string) {
    const binHash = this.crypto.hash('bin', bin);
    await this.sanctions.assertNotBanned([{ type: 'BIN', hash: binHash }]);
    const person = await this.prisma.personProfile.findUnique({ where: { userId } });
    if (!person) throw new DomainError('VERIFICATION_PENDING', 403);
    const existing = await this.prisma.organization.findUnique({ where: { binHash } });
    if (existing && (await this.prisma.organizationMember.findUnique({ where: { orgId_userId: { orgId: existing.id, userId } } }))) {
      throw new DomainError('ORG_ALREADY_MEMBER', 409);
    }
    const r = await this.identity.verifyCompany(bin);
    if (r.status !== 'VERIFIED' || r.active === false) throw new DomainError('VERIFICATION_REJECTED', 403);
    const directorIinHash = r.directorIin ? this.crypto.hash('iin', r.directorIin) : null;
    const isDirector = !!directorIinHash && person.iinHash === directorIinHash;

    return this.tx.run(async (db) => {
      const org = await db.organization.upsert({
        where: { binHash },
        create: { binEnc: this.crypto.encrypt(bin), binHash, name: r.name ?? bin, directorIinHash, directorName: r.directorName, verifiedAt: this.clock.now() },
        update: { name: r.name ?? undefined, directorIinHash, directorName: r.directorName, verifiedAt: this.clock.now() },
      });
      // Related persons (D07): director and founders, shown to admins only.
      const relations = [
        ...(r.directorIin ? [{ iin: r.directorIin, relation: 'DIRECTOR' }] : []),
        ...r.founders.map((iin) => ({ iin, relation: 'FOUNDER' })),
      ];
      for (const rel of relations) {
        await db.entityRelation.upsert({
          where: { subjectHash_relatedHash_relation: { subjectHash: binHash, relatedHash: this.crypto.hash('iin', rel.iin), relation: rel.relation } },
          create: { subjectHash: binHash, subjectType: 'BIN', relatedHash: this.crypto.hash('iin', rel.iin), relatedType: 'IIN', relation: rel.relation, source: 'smartbridge', actualAt: this.clock.now() },
          update: { actualAt: this.clock.now() },
        });
      }
      const member = await db.organizationMember.create({
        data: { orgId: org.id, userId, role: isDirector ? 'DIRECTOR' : 'REPRESENTATIVE', status: isDirector ? 'ACTIVE' : 'AWAITING_POA' },
      });
      await this.audit.record(db, {
        actorUserId: userId,
        actingSubject: 'PERSON',
        action: isDirector ? 'ORG_DIRECTOR_CONFIRMED' : 'ORG_REPRESENTATIVE_REQUESTED',
        targetType: 'organization',
        targetId: org.id,
        ip,
        data: { bin: maskIin(bin), memberId: member.id },
      });
      return { organizationId: org.id, name: org.name, role: member.role, status: member.status };
    });
  }

  /** Representative uploads a power of attorney → admin queue. */
  async submitPoa(userId: string, orgId: string, poaFileId: string, validUntil: Date, ip: string) {
    if (validUntil <= this.clock.now()) throw new DomainError('VALIDATION_FAILED', 400, { field: 'validUntil' });
    return this.tx.run(async (db) => {
      const m = await db.organizationMember.findUnique({ where: { orgId_userId: { orgId, userId } } });
      if (!m) throw new DomainError('NOT_FOUND', 404);
      if (m.role !== 'REPRESENTATIVE' || !['AWAITING_POA', 'REJECTED'].includes(m.status)) {
        throw new DomainError('INVALID_STATE_TRANSITION', 409, { from: m.status, to: 'PENDING_REVIEW' });
      }
      const file = await db.file.findUnique({ where: { id: poaFileId } });
      if (!file || file.ownerUserId !== userId || file.kind !== 'POA') throw new DomainError('NOT_FOUND', 404, { what: 'file' });
      await db.organizationMember.update({ where: { id: m.id }, data: { poaFileId, validUntil, status: 'PENDING_REVIEW', decisionReason: null } });
      await this.audit.record(db, { actorUserId: userId, action: 'ORG_POA_SUBMITTED', targetType: 'organization_member', targetId: m.id, ip });
      return { status: 'PENDING_REVIEW' };
    });
  }

  /** Admin decision on a power of attorney (with reason). */
  async decide(adminId: string, memberId: string, approve: boolean, reason: string, ip: string) {
    return this.tx.run(async (db) => {
      const m = await db.organizationMember.findUnique({ where: { id: memberId }, include: { org: true } });
      if (!m) throw new DomainError('NOT_FOUND', 404);
      if (m.status !== 'PENDING_REVIEW') throw new DomainError('INVALID_STATE_TRANSITION', 409, { from: m.status, to: approve ? 'ACTIVE' : 'REJECTED' });
      const status = approve ? 'ACTIVE' : 'REJECTED';
      await db.organizationMember.update({ where: { id: m.id }, data: { status, decidedBy: adminId, decidedAt: this.clock.now(), decisionReason: reason } });
      await this.audit.record(db, { actorUserId: adminId, action: approve ? 'ORG_POA_APPROVED' : 'ORG_POA_REJECTED', targetType: 'organization_member', targetId: m.id, reason, ip });
      await this.notifications.notify(db, {
        userId: m.userId,
        type: approve ? 'POA_APPROVED' : 'POA_REJECTED',
        vars: { company: m.org.name, reason },
        dedupeKey: `poa:${m.id}:${status}:${this.clock.now().getTime()}`,
        sms: true,
      });
      return { status };
    });
  }
}
