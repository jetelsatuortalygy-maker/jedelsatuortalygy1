import { Inject, Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { KycGuard } from '../sanctions/kyc-guard.service';
import type { Prisma } from '@prisma/client';
import { BANK_LOT_OPEN, isValidBin, type AdminOrganizationsQuery } from '@jso/shared';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { CryptoService, maskIin } from '../../common/crypto/crypto.service';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { DomainError } from '../../common/errors/domain-error';
import { SanctionsService } from '../sanctions/sanctions.service';
import { IdentityService } from '../identity/identity.service';
import { NotificationService } from '../notifications/notification.service';
import { orgKindOf } from './bank';

const PAGE = 50;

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
    private readonly kyc: KycGuard,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** «До ТОО» (stage 14): no Smart Bridge — a company is confirmed by an administrator from its document. */
  get manual(): boolean {
    return this.env.IDENTITY_PROVIDER === 'manual';
  }

  /**
   * Manual mode (docs/09 §1.4): a person with a verified анкета enters БИН, name, role and uploads the registration
   * certificate with the order (director) or the power of attorney (representative). The membership waits in the same
   * admin queue as a power of attorney; until the decision nobody acts for the company (ORG_NOT_VERIFIED).
   */
  async addManual(
    userId: string,
    dto: {
      bin: string;
      name: string;
      role: 'DIRECTOR' | 'REPRESENTATIVE';
      docFileId: string;
      validUntil?: Date;
      bank?: boolean;
    },
    ip: string,
  ) {
    await this.kyc.assert(userId, 'ADD_COMPANY');
    const binHash = this.crypto.hash('bin', dto.bin);
    await this.sanctions.assertNotBanned([{ type: 'BIN', hash: binHash }]);
    const now = this.clock.now();
    if (dto.role === 'REPRESENTATIVE' && (!dto.validUntil || dto.validUntil <= now))
      throw new DomainError('VALIDATION_FAILED', 400, { field: 'validUntil' });
    const asBank = dto.bank ?? false;
    return this.tx.run(async (db) => {
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`org:${binHash}`}))`;
      const file = await db.file.findUnique({ where: { id: dto.docFileId } });
      if (!file || file.ownerUserId !== userId || file.kind !== 'POA' || file.status !== 'READY')
        throw new DomainError('NOT_FOUND', 404, { what: 'file' });
      const existing = await db.organization.findUnique({ where: { binHash } });
      if (
        existing &&
        (await db.organizationMember.findUnique({ where: { orgId_userId: { orgId: existing.id, userId } } }))
      ) {
        throw new DomainError('ORG_ALREADY_MEMBER', 409);
      }
      const org = existing
        ? existing.verificationStatus === 'REJECTED'
          ? await db.organization.update({
              where: { id: existing.id },
              data: { verificationStatus: 'PENDING', name: dto.name },
            })
          : existing
        : await db.organization.create({
            data: {
              binEnc: this.crypto.encrypt(dto.bin),
              binHash,
              name: dto.name,
              verificationStatus: 'PENDING',
              verifiedAt: null,
              bankRequestedAt: asBank ? now : null,
            },
          });
      if (existing && asBank && org.kind !== 'BANK' && !org.bankRequestedAt)
        await db.organization.update({ where: { id: org.id }, data: { bankRequestedAt: now } });
      const member = await db.organizationMember.create({
        data: {
          orgId: org.id,
          userId,
          role: dto.role,
          status: 'PENDING_REVIEW',
          poaFileId: file.id,
          validUntil: dto.role === 'REPRESENTATIVE' ? dto.validUntil : null,
        },
      });
      await db.identityVerification.create({
        data: {
          userId,
          kind: 'COMPANY',
          provider: 'manual',
          providerRequestId: uuidv7(),
          subjectEnc: this.crypto.encrypt(dto.bin),
          subjectHash: binHash,
          status: 'PENDING',
          resultJson: { name: dto.name, role: dto.role, memberId: member.id },
          attempts: 1,
        },
      });
      await this.audit.record(db, {
        actorUserId: userId,
        actingSubject: 'PERSON',
        action: 'ORG_MANUAL_REQUESTED',
        targetType: 'organization',
        targetId: org.id,
        ip,
        data: {
          bin: maskIin(dto.bin),
          memberId: member.id,
          role: dto.role,
          ...(asBank ? { asBank: true } : {}),
        },
      });
      return {
        organizationId: org.id,
        name: org.name,
        kind: orgKindOf(org.kind),
        role: member.role,
        status: member.status,
        bankRequested: asBank && org.kind !== 'BANK',
      };
    });
  }

  /** The admin's decision on a manually added membership also settles the company itself and its check record. */
  private async settleManualCompany(
    db: Db,
    m: { id: string; orgId: string; userId: string; org: { verificationStatus: string } },
    approve: boolean,
    adminId: string,
  ): Promise<void> {
    const now = this.clock.now();
    await db.identityVerification.updateMany({
      where: {
        kind: 'COMPANY',
        provider: 'manual',
        status: 'PENDING',
        userId: m.userId,
        resultJson: { path: ['memberId'], equals: m.id },
      },
      data: {
        status: approve ? 'VERIFIED' : 'REJECTED',
        completedAt: now,
        errorCode: approve ? null : 'VERIFICATION_REJECTED',
        responsesCount: { increment: 1 },
      },
    });
    if (m.org.verificationStatus === 'VERIFIED') return;
    if (approve) {
      await db.organization.update({
        where: { id: m.orgId },
        data: { verificationStatus: 'VERIFIED', verifiedAt: now },
      });
      await this.audit.record(db, {
        actorUserId: adminId,
        action: 'ORG_VERIFIED_MANUALLY',
        targetType: 'organization',
        targetId: m.orgId,
      });
    } else {
      const others = await db.organizationMember.count({
        where: { orgId: m.orgId, id: { not: m.id }, status: { in: ['ACTIVE', 'PENDING_REVIEW'] } },
      });
      if (others === 0)
        await db.organization.update({ where: { id: m.orgId }, data: { verificationStatus: 'REJECTED' } });
    }
  }

  /**
   * `asBank` (stage 12): the person adds the organization as a bank («это банк»). It stays a company until an
   * administrator accredits it; the request only marks it «ожидает аккредитации» for the member and for the admins.
   */
  async add(userId: string, bin: string, ip: string, asBank = false) {
    const binHash = this.crypto.hash('bin', bin);
    await this.sanctions.assertNotBanned([{ type: 'BIN', hash: binHash }]);
    const person = await this.prisma.personProfile.findUnique({ where: { userId } });
    if (!person) throw new DomainError('VERIFICATION_PENDING', 403);
    await this.kyc.assert(userId, 'ADD_COMPANY');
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
        create: {
          binEnc: this.crypto.encrypt(bin),
          binHash,
          name: r.name ?? bin,
          directorIinHash,
          directorName: r.directorName,
          verifiedAt: this.clock.now(),
          bankRequestedAt: asBank ? this.clock.now() : null,
        },
        update: { name: r.name ?? undefined, directorIinHash, directorName: r.directorName, verifiedAt: this.clock.now() },
      });
      const bankRequested = asBank && org.kind !== 'BANK' && !org.bankRequestedAt;
      if (bankRequested) await db.organization.update({ where: { id: org.id }, data: { bankRequestedAt: this.clock.now() } });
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
        data: { bin: maskIin(bin), memberId: member.id, ...(asBank ? { asBank: true } : {}) },
      });
      if (asBank && org.kind !== 'BANK')
        await this.audit.record(db, { actorUserId: userId, actingSubject: 'PERSON', action: 'ORG_BANK_REQUESTED', targetType: 'organization', targetId: org.id, ip });
      return { organizationId: org.id, name: org.name, kind: orgKindOf(org.kind), role: member.role, status: member.status, bankRequested: asBank && org.kind !== 'BANK' };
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
      await db.organizationMember.update({
        where: { id: m.id },
        data: { status, decidedBy: adminId, decidedAt: this.clock.now(), decisionReason: reason },
      });
      await this.settleManualCompany(db, m, approve, adminId);
      await this.audit.record(db, {
        actorUserId: adminId,
        action: approve ? 'ORG_POA_APPROVED' : 'ORG_POA_REJECTED',
        targetType: 'organization_member',
        targetId: m.id,
        reason,
        ip,
      });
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

  // ───────────────────────── banks (stage 12, docs/08 §4) ─────────────────────────

  /** Open lots of the organization on a bank basis (a draft too): they hold the bank status. */
  private openBankLots(db: Db, orgId: string): Promise<number> {
    return db.lot.count({ where: { sellerOrgId: orgId, saleBasis: { not: 'OWNER' }, status: { in: [...BANK_LOT_OPEN] } } });
  }

  /** Locks the organization row: accreditation and revocation are serialized with bank lots being created (FOR SHARE). */
  private async lockOrg(db: Db, orgId: string) {
    const rows = await db.$queryRaw<Array<{ id: string }>>`SELECT id FROM organizations WHERE id = ${orgId}::uuid FOR UPDATE`;
    if (rows.length === 0) throw new DomainError('NOT_FOUND', 404);
    return db.organization.findUniqueOrThrow({ where: { id: orgId }, include: { members: true } });
  }

  /** Members who hear about the bank status: the director and representatives whose power of attorney is accepted. */
  private async notifyMembers(db: Db, members: Array<{ userId: string; status: string }>, type: 'BANK_ACCREDITED' | 'BANK_REVOKED', vars: Record<string, string>, key: string) {
    for (const m of members.filter((x) => x.status === 'ACTIVE')) {
      await this.notifications.notify(db, { userId: m.userId, type, vars, dedupeKey: `${key}:${m.userId}` });
    }
  }

  /**
   * Admin marks an organization as a bank after checking its licence (A24): kind BANK, the licence number, who and
   * when. From now on its lots may be pledged or bank-owned property, and it pays no seller's entry fee (A25).
   */
  async accreditBank(adminId: string, orgId: string, licenseNo: string, reason: string, ip: string) {
    return this.tx.run(async (db) => {
      const org = await this.lockOrg(db, orgId);
      if (org.kind === 'BANK') throw new DomainError('ORG_ALREADY_BANK', 409);
      await this.sanctions.assertNotBanned([{ type: 'BIN', hash: org.binHash }], db);
      const now = this.clock.now();
      await db.organization.update({
        where: { id: org.id },
        data: { kind: 'BANK', bankLicenseNo: licenseNo, bankAccreditedAt: now, bankAccreditedBy: adminId, bankNote: reason, bankRequestedAt: null },
      });
      await this.audit.record(db, {
        actorUserId: adminId,
        action: 'ORG_BANK_ACCREDITED',
        targetType: 'organization',
        targetId: org.id,
        reason,
        ip,
        data: { licenseNo, bin: maskIin(this.crypto.decrypt(org.binEnc)) },
      });
      await this.notifyMembers(db, org.members, 'BANK_ACCREDITED', { company: org.name, licenseNo }, `bank-accredited:${org.id}:${now.getTime()}`);
      return this.adminCard(org.id, db);
    });
  }

  /**
   * Admin takes the bank status off. Refused while the bank has open lots on a bank basis (BANK_HAS_ACTIVE_LOTS):
   * they would be left without a seller allowed to sell them. Lots already sent keep their waived fee (guide §8).
   */
  async revokeBank(adminId: string, orgId: string, reason: string, ip: string) {
    return this.tx.run(async (db) => {
      const org = await this.lockOrg(db, orgId);
      if (org.kind !== 'BANK') throw new DomainError('ORG_NOT_BANK', 409);
      const open = await this.openBankLots(db, org.id);
      if (open > 0) throw new DomainError('BANK_HAS_ACTIVE_LOTS', 409, { lots: open });
      await db.organization.update({
        where: { id: org.id },
        data: { kind: 'COMPANY', bankLicenseNo: null, bankAccreditedAt: null, bankAccreditedBy: null, bankNote: null, bankRequestedAt: null },
      });
      const now = this.clock.now();
      await this.audit.record(db, {
        actorUserId: adminId,
        action: 'ORG_BANK_REVOKED',
        targetType: 'organization',
        targetId: org.id,
        reason,
        ip,
        data: { licenseNo: org.bankLicenseNo, accreditedAt: org.bankAccreditedAt?.toISOString() ?? null },
      });
      await this.notifyMembers(db, org.members, 'BANK_REVOKED', { company: org.name, reason }, `bank-revoked:${org.id}:${now.getTime()}`);
      return this.adminCard(org.id, db);
    });
  }

  /** Admin list of organizations: the «Банки» tab (kind), search by name or exact БИН (through the HMAC index). */
  async adminList(q: AdminOrganizationsQuery) {
    const where: Prisma.OrganizationWhereInput =
      q.kind === 'BANK_REQUESTED' ? { kind: 'COMPANY', bankRequestedAt: { not: null } } : q.kind ? { kind: q.kind } : {};
    if (q.search) {
      if (isValidBin(q.search)) where.binHash = this.crypto.hash('bin', q.search);
      else where.name = { contains: q.search, mode: 'insensitive' };
    }
    const [total, rows] = await Promise.all([
      this.prisma.organization.count({ where }),
      this.prisma.organization.findMany({
        where,
        include: { members: { select: { status: true } } },
        orderBy: [{ kind: 'asc' }, { name: 'asc' }], // BANK before COMPANY
        skip: (q.page - 1) * PAGE,
        take: PAGE,
      }),
    ]);
    const lots = rows.length
      ? await this.prisma.lot.groupBy({
          by: ['sellerOrgId', 'saleBasis'],
          where: { sellerOrgId: { in: rows.map((r) => r.id) }, status: { in: [...BANK_LOT_OPEN] } },
          _count: { _all: true },
        })
      : [];
    return {
      total,
      page: q.page,
      pageSize: PAGE,
      items: rows.map((o) => {
        const own = lots.filter((l) => l.sellerOrgId === o.id);
        return {
          id: o.id,
          name: o.name,
          maskedBin: maskIin(this.crypto.decrypt(o.binEnc)),
          kind: orgKindOf(o.kind),
          status: o.status,
          directorName: o.directorName,
          bankLicenseNo: o.bankLicenseNo,
          bankAccreditedAt: o.bankAccreditedAt,
          bankRequestedAt: o.bankRequestedAt,
          members: {
            active: o.members.filter((m) => m.status === 'ACTIVE').length,
            pending: o.members.filter((m) => m.status === 'PENDING_REVIEW').length,
          },
          openLots: own.reduce((n, l) => n + l._count._all, 0),
          openBankLots: own.filter((l) => l.saleBasis !== 'OWNER').reduce((n, l) => n + l._count._all, 0),
          createdAt: o.createdAt,
        };
      }),
    };
  }

  /** Admin card of an organization: bank fields, members, its lots by basis and status, the history from the audit log. */
  async adminCard(orgId: string, db: Db = this.prisma) {
    const o = await db.organization.findUnique({
      where: { id: orgId },
      include: { members: { include: { user: { include: { person: true } } }, orderBy: { createdAt: 'asc' } } },
    });
    if (!o) throw new DomainError('NOT_FOUND', 404);
    const [lots, events, accreditor] = await Promise.all([
      db.lot.groupBy({ by: ['saleBasis', 'status'], where: { sellerOrgId: o.id }, _count: { _all: true } }),
      db.auditEvent.findMany({ where: { targetType: 'organization', targetId: o.id }, orderBy: { at: 'desc' }, take: 100 }),
      o.bankAccreditedBy ? db.personProfile.findUnique({ where: { userId: o.bankAccreditedBy }, select: { fullName: true } }) : null,
    ]);
    const actors = await db.personProfile.findMany({
      where: { userId: { in: [...new Set(events.map((e) => e.actorUserId).filter((x): x is string => !!x))] } },
      select: { userId: true, fullName: true },
    });
    const actorName = new Map(actors.map((a) => [a.userId, a.fullName]));
    return {
      id: o.id,
      name: o.name,
      maskedBin: maskIin(this.crypto.decrypt(o.binEnc)),
      kind: orgKindOf(o.kind),
      status: o.status,
      directorName: o.directorName,
      verifiedAt: o.verifiedAt,
      createdAt: o.createdAt,
      bank:
        o.kind === 'BANK'
          ? { licenseNo: o.bankLicenseNo, accreditedAt: o.bankAccreditedAt, accreditedBy: accreditor?.fullName ?? null, note: o.bankNote }
          : null,
      bankRequestedAt: o.bankRequestedAt,
      members: o.members.map((m) => ({
        memberId: m.id,
        userId: m.userId,
        fullName: m.user.person?.fullName ?? '—',
        role: m.role,
        status: m.status,
        validUntil: m.validUntil,
        poaFileId: m.poaFileId,
      })),
      lots: lots.map((l) => ({ saleBasis: l.saleBasis, status: l.status, count: l._count._all })),
      openBankLots: lots.filter((l) => l.saleBasis !== 'OWNER' && (BANK_LOT_OPEN as readonly string[]).includes(l.status)).reduce((n, l) => n + l._count._all, 0),
      history: events.map((e) => ({ id: e.id, at: e.at, action: e.action, actor: e.actorUserId ? (actorName.get(e.actorUserId) ?? null) : null, reason: e.reason, data: e.dataJson })),
    };
  }
}
