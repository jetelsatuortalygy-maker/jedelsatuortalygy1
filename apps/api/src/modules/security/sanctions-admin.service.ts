import { Injectable, OnModuleInit } from '@nestjs/common';
import type { Approval, BlacklistedEntity } from '@prisma/client';
import type { ManualBanInput } from '@jso/shared';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { CryptoService, maskIin, maskPhone } from '../../common/crypto/crypto.service';
import { maskPassport } from '../identity/kyc.service';
import { RealtimeService } from '../../common/realtime/realtime.service';
import { DomainError } from '../../common/errors/domain-error';
import { SanctionsService } from '../sanctions/sanctions.service';
import { ApprovalsService } from './approvals.service';

interface Subject {
  type: 'IIN' | 'BIN' | 'IP' | 'EDS' | 'PASSPORT' | 'PHONE';
  hash: string;
  /** Users whose sessions die with the ban. */
  userIds: string[];
}

/**
 * The ban registry for the admins (docs/01 §6): manual bans with a reason and a term, lifting a ban by two
 * different admins, expiry of timed bans and the «related persons» view (D07: shown only, nothing automatic).
 */
@Injectable()
export class SanctionsAdminService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly crypto: CryptoService,
    private readonly realtime: RealtimeService,
    private readonly sanctions: SanctionsService,
    private readonly approvals: ApprovalsService,
  ) {}

  onModuleInit(): void {
    this.approvals.register('UNBAN', {
      lock: async (db, a) => {
        await db.$queryRaw`SELECT id FROM blacklisted_entities WHERE id = ${a.refId}::uuid FOR UPDATE`;
      },
      approve: (db, a, ctx) => this.lift(db, a, ctx.adminId, ctx.ip),
    });
  }

  private isLive(b: BlacklistedEntity, now: Date): boolean {
    return b.status === 'ACTIVE' && b.startsAt <= now && (b.permanent || (b.endsAt !== null && b.endsAt > now));
  }

  // ───────── manual ban ─────────

  private async resolve(db: Db, dto: ManualBanInput): Promise<Subject> {
    if (dto.subjectType === 'IP') {
      const sessions = await db.session.findMany({ where: { ip: dto.ip, kind: 'USER', revokedAt: null }, select: { userId: true } });
      return { type: 'IP', hash: dto.ip as string, userIds: [...new Set(sessions.map((s) => s.userId))] };
    }
    if (dto.subjectType === 'BIN') {
      const org = await db.organization.findUnique({ where: { id: dto.orgId }, include: { members: { where: { status: 'ACTIVE' }, select: { userId: true } } } });
      if (!org) throw new DomainError('NOT_FOUND', 404);
      return { type: 'BIN', hash: org.binHash, userIds: org.members.map((m) => m.userId) };
    }
    const person = await db.personProfile.findUnique({ where: { userId: dto.userId } });
    if (!person) {
      // Stage 14: an account with only a phone (no анкета yet) is banned by its main number (A39).
      const phone = await db.phone.findFirst({ where: { userId: dto.userId, isPrimary: true } });
      if (!phone) throw new DomainError('NOT_FOUND', 404);
      return { type: 'PHONE', hash: phone.phoneHash, userIds: [phone.userId] };
    }
    // Non-residents have no ИИН: they are banned by the certificate of their ЭЦП, or (stage 14) by their passport.
    if (person.iinHash) return { type: 'IIN', hash: person.iinHash, userIds: [person.userId] };
    if (person.certSubjectHash)
      return { type: 'EDS', hash: person.certSubjectHash, userIds: [person.userId] };
    if (person.passportHash) return { type: 'PASSPORT', hash: person.passportHash, userIds: [person.userId] };
    throw new DomainError('NOT_FOUND', 404);
  }

  /** One admin is enough to ban (it protects, it moves no money); the reason is mandatory and goes to the journal. */
  async ban(adminId: string, dto: ManualBanInput, ip: string): Promise<BlacklistedEntity> {
    const now = this.clock.now();
    const until = dto.until ? new Date(dto.until) : null;
    if (until && until <= now) throw new DomainError('VALIDATION_FAILED', 400, { field: 'until' });
    const { ban, userIds } = await this.tx.run(async (db) => {
      const subject = await this.resolve(db, dto);
      if (subject.type !== 'IP' && subject.userIds.includes(adminId)) throw new DomainError('VALIDATION_FAILED', 400, { field: 'userId', reason: 'SELF' });
      // One live restriction per subject: concurrent clicks are serialized on the subject.
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ban:${subject.type}:${subject.hash}`}))`;
      const existing = await this.sanctions.activeBan(subject.type, subject.hash, db);
      if (existing) throw new DomainError('BAN_ALREADY_ACTIVE', 409, { banId: existing.id });
      const created = await db.blacklistedEntity.create({
        data: { subjectType: subject.type, subjectHash: subject.hash, reason: dto.reason, startsAt: now, endsAt: until, permanent: !until, source: 'ADMIN', createdBy: adminId },
      });
      // An address is closed by the guard on every request; the people behind it keep their accounts elsewhere.
      if (subject.type !== 'IP' && subject.userIds.length) {
        await db.user.updateMany({ where: { id: { in: subject.userIds } }, data: { sessionVersion: { increment: 1 } } });
      }
      await this.audit.record(db, {
        actorUserId: adminId,
        action: 'BAN_CREATED',
        targetType: 'ban',
        targetId: created.id,
        reason: dto.reason,
        ip,
        data: { subjectType: subject.type, until: until?.toISOString() ?? null, userId: dto.userId ?? null, orgId: dto.orgId ?? null, bannedIp: dto.ip ?? null },
      });
      return { ban: created, userIds: subject.userIds };
    });
    this.sanctions.invalidateIpCache();
    for (const id of userIds) this.realtime.disconnectUser(id);
    return ban;
  }

  // ───────── lifting a ban: two admins ─────────

  async requestUnban(adminId: string, banId: string, reason: string, ip: string): Promise<Approval> {
    return this.tx.run(async (db) => {
      await db.$queryRaw`SELECT id FROM blacklisted_entities WHERE id = ${banId}::uuid FOR UPDATE`;
      const ban = await db.blacklistedEntity.findUnique({ where: { id: banId } });
      if (!ban) throw new DomainError('BAN_NOT_FOUND', 404);
      if (!this.isLive(ban, this.clock.now())) throw new DomainError('BAN_NOT_FOUND', 409, { status: ban.status });
      return this.approvals.request(db, { actionType: 'UNBAN', refType: 'ban', refId: ban.id, payload: { subjectType: ban.subjectType, banReason: ban.reason }, reason, requestedBy: adminId, ip });
    });
  }

  private async lift(db: Db, approval: Approval, adminId: string, ip: string) {
    const ban = await db.blacklistedEntity.findUniqueOrThrow({ where: { id: approval.refId as string } });
    if (ban.status !== 'ACTIVE') throw new DomainError('BAN_NOT_FOUND', 409, { status: ban.status });
    await db.blacklistedEntity.update({ where: { id: ban.id }, data: { status: 'LIFTED' } });
    await this.audit.record(db, {
      actorUserId: adminId,
      action: 'BAN_LIFTED',
      targetType: 'ban',
      targetId: ban.id,
      reason: approval.reason,
      ip,
      data: { subjectType: ban.subjectType, approvalId: approval.id, requestedBy: approval.requestedBy, incidentId: ban.incidentId },
    });
    this.sanctions.invalidateIpCache();
    return { banId: ban.id, banStatus: 'LIFTED' };
  }

  /** Timed bans whose term has passed are marked «истёк» (the check itself never waits for this job). */
  async expire(): Promise<number> {
    const now = this.clock.now();
    const due = await this.prisma.blacklistedEntity.findMany({ where: { status: 'ACTIVE', permanent: false, endsAt: { lte: now } }, select: { id: true } });
    let n = 0;
    for (const b of due) {
      await this.tx.run(async (db) => {
        const r = await db.blacklistedEntity.updateMany({ where: { id: b.id, status: 'ACTIVE', permanent: false, endsAt: { lte: now } }, data: { status: 'EXPIRED' } });
        if (r.count !== 1) return;
        await db.approval.updateMany({ where: { actionType: 'UNBAN', refType: 'ban', refId: b.id, status: 'PENDING' }, data: { status: 'CANCELLED' } });
        await this.audit.record(db, { action: 'BAN_EXPIRED', targetType: 'ban', targetId: b.id });
        n += 1;
      });
    }
    if (n) this.sanctions.invalidateIpCache();
    return n;
  }

  // ───────── views ─────────

  /** Who stands behind a hash, for the admin's eyes: a name and a masked number, never the full ИИН. */
  private async describe(subjects: Array<{ type: string; hash: string }>) {
    const by = (t: string) => [...new Set(subjects.filter((s) => s.type === t).map((s) => s.hash))];
    const [people, certs, orgs, passports, phones] = await Promise.all([
      this.prisma.personProfile.findMany({ where: { iinHash: { in: by('IIN') } } }),
      this.prisma.personProfile.findMany({ where: { certSubjectHash: { in: by('EDS') } } }),
      this.prisma.organization.findMany({ where: { binHash: { in: by('BIN') } } }),
      this.prisma.personProfile.findMany({ where: { passportHash: { in: by('PASSPORT') } } }),
      this.prisma.phone.findMany({
        where: { phoneHash: { in: by('PHONE') } },
        include: { user: { include: { person: { select: { fullName: true } } } } },
      }),
    ]);
    return (type: string, hash: string): { label: string; masked: string | null; userId: string | null; orgId: string | null } => {
      if (type === 'IP') return { label: hash, masked: null, userId: null, orgId: null };
      if (type === 'BIN') {
        const o = orgs.find((x) => x.binHash === hash);
        return { label: o?.name ?? '', masked: o ? maskIin(this.crypto.decrypt(o.binEnc)) : null, userId: null, orgId: o?.id ?? null };
      }
      if (type === 'PHONE') {
        const ph = phones.find((x) => x.phoneHash === hash);
        return {
          label: ph?.user.person?.fullName ?? '',
          masked: ph ? maskPhone(this.crypto.decrypt(ph.phoneEnc)) : null,
          userId: ph?.userId ?? null,
          orgId: null,
        };
      }
      if (type === 'PASSPORT') {
        const pp = passports.find((x) => x.passportHash === hash);
        return {
          label: pp?.fullName ?? '',
          masked: pp?.passportEnc ? maskPassport(this.crypto.decrypt(pp.passportEnc)) : null,
          userId: pp?.userId ?? null,
          orgId: null,
        };
      }
      const p =
        type === 'IIN'
          ? people.find((x) => x.iinHash === hash)
          : certs.find((x) => x.certSubjectHash === hash);
      return {
        label: p?.fullName ?? '',
        masked: p?.iinEnc ? maskIin(this.crypto.decrypt(p.iinEnc)) : null,
        userId: p?.userId ?? null,
        orgId: null,
      };
    };
  }

  async list() {
    const now = this.clock.now();
    const rows = await this.prisma.blacklistedEntity.findMany({ orderBy: { createdAt: 'desc' }, take: 300 });
    const who = await this.describe(rows.map((r) => ({ type: r.subjectType, hash: r.subjectHash })));
    const pending = await this.prisma.approval.findMany({ where: { actionType: 'UNBAN', refType: 'ban', refId: { in: rows.map((r) => r.id) }, status: 'PENDING' } });
    const admins = await this.prisma.personProfile.findMany({
      where: { userId: { in: [...new Set([...rows.flatMap((r) => (r.createdBy ? [r.createdBy] : [])), ...pending.map((a) => a.requestedBy)])] } },
      select: { userId: true, fullName: true },
    });
    const name = (id: string | null) => admins.find((a) => a.userId === id)?.fullName ?? '';
    return rows.map((r) => {
      const a = pending.find((x) => x.refId === r.id);
      return {
        id: r.id,
        subjectType: r.subjectType,
        subject: who(r.subjectType, r.subjectHash),
        reason: r.reason,
        source: r.source,
        // A timed ban stops at its term even before the job has marked it.
        status: r.status === 'ACTIVE' && !this.isLive(r, now) && r.startsAt <= now ? 'EXPIRED' : r.status,
        permanent: r.permanent,
        startsAt: r.startsAt,
        endsAt: r.endsAt,
        incidentId: r.incidentId,
        createdByName: name(r.createdBy),
        approval: a ? { id: a.id, requestedBy: a.requestedBy, requestedByName: name(a.requestedBy), reason: a.reason } : null,
      };
    });
  }

  async incidents() {
    const rows = await this.prisma.incident.findMany({ orderBy: { createdAt: 'desc' }, take: 300 });
    const who = await this.describe(rows.map((r) => ({ type: r.subjectType, hash: r.subjectHash })));
    const actors = await this.prisma.personProfile.findMany({ where: { userId: { in: rows.flatMap((r) => (r.actorUserId ? [r.actorUserId] : [])) } }, select: { userId: true, fullName: true } });
    return rows.map((r) => ({
      id: r.id,
      type: r.type,
      dealId: r.dealId,
      subjectType: r.subjectType,
      subject: who(r.subjectType, r.subjectHash),
      actorName: actors.find((a) => a.userId === r.actorUserId)?.fullName ?? '',
      createdAt: r.createdAt,
    }));
  }

  /**
   * D07 / AT22: exact links ИИН ↔ БИН (director, founder) of a user and of the companies they act for, with the
   * quality of the source data and a mark where the other side is in the ban registry. Shown only.
   */
  async relationsOfUser(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, include: { person: true, memberships: { include: { org: true } } } });
    if (!user) throw new DomainError('NOT_FOUND', 404);
    return this.relations(user.person?.iinHash ?? null, user.memberships.map((m) => m.org.binHash));
  }

  async relationsOfLot(lotId: string) {
    const lot = await this.prisma.lot.findUnique({ where: { id: lotId } });
    if (!lot) throw new DomainError('NOT_FOUND', 404);
    const person = await this.prisma.personProfile.findUnique({ where: { userId: lot.sellerUserId } });
    const org = lot.sellerOrgId ? await this.prisma.organization.findUnique({ where: { id: lot.sellerOrgId } }) : null;
    return this.relations(person?.iinHash ?? null, org ? [org.binHash] : []);
  }

  private async relations(iinHash: string | null, binHashes: string[]) {
    const rels = await this.prisma.entityRelation.findMany({
      where: { OR: [...(iinHash ? [{ relatedHash: iinHash }] : []), ...(binHashes.length ? [{ subjectHash: { in: binHashes } }] : [])] },
      orderBy: { actualAt: 'desc' },
    });
    if (!iinHash && binHashes.length === 0) return { items: [], bannedCount: 0 };
    const who = await this.describe([...rels.map((r) => ({ type: r.subjectType, hash: r.subjectHash })), ...rels.map((r) => ({ type: r.relatedType, hash: r.relatedHash }))]);
    const items = [];
    for (const r of rels) {
      // The «other side» of the link, looking from the person or company being checked.
      const own = r.relatedHash === iinHash;
      const other = own ? { type: r.subjectType, hash: r.subjectHash } : { type: r.relatedType, hash: r.relatedHash };
      if (!own && other.hash === iinHash) continue;
      const ban = await this.sanctions.activeBan(other.type as 'IIN' | 'BIN', other.hash);
      items.push({
        relation: r.relation,
        quality: r.quality,
        source: r.source,
        actualAt: r.actualAt,
        company: who(r.subjectType, r.subjectHash),
        person: who(r.relatedType, r.relatedHash),
        otherType: other.type,
        ban: ban ? { id: ban.id, reason: ban.reason, permanent: ban.permanent, endsAt: ban.endsAt } : null,
      });
    }
    return { items, bannedCount: items.filter((i) => i.ban).length };
  }
}
