import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import {
  adminOrganizationsQuerySchema,
  bankAccreditSchema,
  bankRevokeSchema,
  isValidBin,
  isValidIin,
  normalizePhone,
} from '@jso/shared';
import { AdminAuth, CurrentAuth } from '../../common/auth/auth.decorators';
import { Client } from '../../common/http/client';
import type { AuthContext } from '../../common/http/request-context';
import { PrismaService } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { CryptoService, maskIin, maskPhone } from '../../common/crypto/crypto.service';
import { AuditService } from '../../common/audit/audit.service';
import { DomainError } from '../../common/errors/domain-error';
import type { ClientInfo } from '../auth/auth.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { maskPassport } from '../identity/kyc.service';

const reasonSchema = z.object({ reason: z.string().trim().min(3).max(1000) });

@ApiTags('admin')
@Controller('api/v1/admin')
@AdminAuth()
export class AdminUsersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly orgs: OrganizationsService,
  ) {}

  /** Users list. Search by exact ИИН/БИН goes through the HMAC index; name search is a substring match. */
  @Get('users')
  async users(@Query() q: unknown) {
    const { search, status, kyc, page } = z
      .object({
        search: z.string().trim().optional(),
        status: z.enum(['ACTIVE', 'FROZEN', 'BANNED']).optional(),
        /** Stage 14: the анкета level; NONE = phone only. */
        kyc: z.enum(['NONE', 'PENDING', 'VERIFIED', 'REJECTED']).optional(),
        page: z.coerce.number().int().min(1).default(1),
      })
      .parse(q);
    const where: Prisma.UserWhereInput = { ...(status ? { status } : {}) };
    const and: Prisma.UserWhereInput[] = [];
    if (kyc) and.push(kyc === 'NONE' ? { person: { is: null } } : { person: { is: { kycStatus: kyc } } });
    if (search) {
      const phone = normalizePhone(search);
      if (isValidIin(search)) and.push({ person: { is: { iinHash: this.crypto.hash('iin', search) } } });
      else if (isValidBin(search))
        and.push({ memberships: { some: { org: { binHash: this.crypto.hash('bin', search) } } } });
      else if (phone) and.push({ phones: { some: { phoneHash: this.crypto.hash('phone', phone) } } });
      else and.push({ person: { is: { fullName: { contains: search, mode: 'insensitive' } } } });
    }
    if (and.length) where.AND = and;
    const [total, rows] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        include: { person: true, phones: { where: { isPrimary: true } } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * 50,
        take: 50,
      }),
    ]);
    return {
      total,
      items: rows.map((u) => ({
        id: u.id,
        fullName: u.person?.fullName ?? '—',
        maskedIin: u.person?.iinEnc ? maskIin(this.crypto.decrypt(u.person.iinEnc)) : null,
        isResident: u.person?.isResident ?? true,
        maskedPhone: u.phones[0] ? maskPhone(this.crypto.decrypt(u.phones[0].phoneEnc)) : null,
        status: u.status,
        roles: u.roles,
        kycStatus: u.person?.kycStatus ?? 'NONE',
        createdAt: u.createdAt,
      })),
    };
  }

  @Get('users/:id')
  async user(@Param('id', ParseUUIDPipe) id: string) {
    const u = await this.prisma.user.findUnique({
      where: { id },
      include: {
        person: true,
        phones: true,
        memberships: { include: { org: true } },
        consents: { orderBy: { acceptedAt: 'desc' } },
        sessions: { where: { revokedAt: null }, orderBy: { lastSeenAt: 'desc' }, take: 20 },
      },
    });
    if (!u) throw new DomainError('NOT_FOUND', 404);
    const verifications = await this.prisma.identityVerification.findMany({ where: { userId: id }, orderBy: { createdAt: 'desc' } });
    return {
      id: u.id,
      fullName: u.person?.fullName ?? '—',
      maskedIin: u.person?.iinEnc ? maskIin(this.crypto.decrypt(u.person.iinEnc)) : null,
      isResident: u.person?.isResident ?? true,
      birthDate: u.person?.birthDate,
      verifiedAt: u.person?.verifiedAt,
      // Stage 14: the анкета block of the user card.
      kyc: {
        status: u.person?.kycStatus ?? 'NONE',
        submittedAt: u.person?.kycSubmittedAt ?? null,
        reviewedAt: u.person?.kycReviewedAt ?? null,
        rejectReason: u.person?.kycRejectReason ?? null,
        rejectComment: u.person?.kycRejectComment ?? null,
        country: u.person?.country ?? null,
        maskedPassport: u.person?.passportEnc
          ? maskPassport(this.crypto.decrypt(u.person.passportEnc))
          : null,
        verificationId: u.person?.verificationId ?? null,
      },
      status: u.status,
      frozenReason: u.frozenReason,
      roles: u.roles,
      lang: u.lang,
      createdAt: u.createdAt,
      phones: u.phones.map((p) => ({
        id: p.id,
        masked: maskPhone(this.crypto.decrypt(p.phoneEnc)),
        isPrimary: p.isPrimary,
        verifiedAt: p.verifiedAt,
      })),
      organizations: u.memberships.map((m) => ({
        memberId: m.id,
        orgId: m.orgId,
        name: m.org.name,
        kind: m.org.kind,
        role: m.role,
        status: m.status,
        validUntil: m.validUntil,
      })),
      // `method` SMS_CODE = accepted by entering the sign-in code (D22); the masked phone is part of the proof.
      consents: u.consents.map((c) => ({
        type: c.documentType,
        version: c.version,
        lang: c.lang,
        acceptedAt: c.acceptedAt,
        method: c.method,
        phoneMasked: c.phoneMasked,
        ip: c.ip,
      })),
      sessions: u.sessions.map((s) => ({
        id: s.id,
        kind: s.kind,
        ip: s.ip,
        userAgent: s.userAgent,
        lastSeenAt: s.lastSeenAt,
      })),
      verifications: verifications.map((v) => ({
        id: v.id,
        kind: v.kind,
        status: v.status,
        provider: v.provider,
        errorCode: v.errorCode,
        createdAt: v.createdAt,
      })),
    };
  }

  /** «Показать» full ИИН/phone: a separate action written to the audit log (docs/06 §6). */
  @Post('users/:id/reveal')
  @HttpCode(200)
  async reveal(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Client() client: ClientInfo) {
    const { reason } = reasonSchema.parse(body);
    const u = await this.prisma.user.findUnique({ where: { id }, include: { person: true, phones: { where: { isPrimary: true } } } });
    if (!u) throw new DomainError('NOT_FOUND', 404);
    await this.tx.run((db) => this.audit.record(db, { actorUserId: auth.userId, action: 'PII_REVEALED', targetType: 'user', targetId: id, reason, ip: client.ip }));
    return {
      iin: u.person?.iinEnc ? this.crypto.decrypt(u.person.iinEnc) : null,
      passportNo: u.person?.passportEnc ? this.crypto.decrypt(u.person.passportEnc) : null,
      phone: u.phones[0] ? this.crypto.decrypt(u.phones[0].phoneEnc) : null,
    };
  }

  // ─────────── ТОО powers of attorney ───────────

  @Get('organizations/members')
  async members(@Query() q: unknown) {
    const { status } = z.object({ status: z.enum(['PENDING_REVIEW', 'ACTIVE', 'REJECTED', 'AWAITING_POA']).default('PENDING_REVIEW') }).parse(q);
    const rows = await this.prisma.organizationMember.findMany({
      where: { status },
      include: { org: true, user: { include: { person: true } } },
      orderBy: { updatedAt: 'asc' },
    });
    return rows.map((m) => ({
      memberId: m.id,
      org: {
        id: m.org.id,
        name: m.org.name,
        maskedBin: maskIin(this.crypto.decrypt(m.org.binEnc)),
        directorName: m.org.directorName,
        kind: m.org.kind,
        // Stage 14: PENDING = a company added without Smart Bridge; approving this membership confirms the company too.
        verificationStatus: m.org.verificationStatus,
      },
      user: { id: m.userId, fullName: m.user.person?.fullName ?? '—' },
      role: m.role,
      status: m.status,
      poaFileId: m.poaFileId,
      validUntil: m.validUntil,
      decisionReason: m.decisionReason,
      submittedAt: m.updatedAt,
    }));
  }

  @Post('organizations/members/:id/approve')
  @HttpCode(200)
  approve(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Client() client: ClientInfo) {
    return this.orgs.decide(auth.userId, id, true, reasonSchema.parse(body).reason, client.ip);
  }

  @Post('organizations/members/:id/reject')
  @HttpCode(200)
  reject(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Client() client: ClientInfo) {
    return this.orgs.decide(auth.userId, id, false, reasonSchema.parse(body).reason, client.ip);
  }

  // ─────────── organizations and banks (stage 12) ───────────

  /** Organizations: the «Банки» tab (`kind=BANK`), search by name or exact БИН. */
  @Get('organizations')
  organizations(@Query() q: unknown) {
    return this.orgs.adminList(adminOrganizationsQuerySchema.parse(q));
  }

  @Get('organizations/:id')
  organization(@Param('id', ParseUUIDPipe) id: string) {
    return this.orgs.adminCard(id);
  }

  /** «Аккредитовать как банк»: licence number and reason; audited, the organization's members are notified. */
  @Post('organizations/:id/bank')
  @HttpCode(200)
  accreditBank(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Client() client: ClientInfo) {
    const dto = bankAccreditSchema.parse(body);
    return this.orgs.accreditBank(auth.userId, id, dto.licenseNo, dto.reason, client.ip);
  }

  /** «Снять статус банка» with a reason; refused while the bank has open pledged or bank-owned lots. */
  @Delete('organizations/:id/bank')
  revokeBank(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Client() client: ClientInfo) {
    return this.orgs.revokeBank(auth.userId, id, bankRevokeSchema.parse(body).reason, client.ip);
  }

  // ─────────── verifications journal ───────────

  @Get('verifications')
  async verifications(@Query() q: unknown) {
    const { status, kind, provider } = z
      .object({
        status: z.enum(['PENDING', 'VERIFIED', 'REJECTED', 'RETRY']).optional(),
        kind: z.enum(['PERSON', 'COMPANY', 'EDS']).optional(),
        provider: z.enum(['simulator', 'smartbridge', 'manual', 'ncalayer']).optional(),
      })
      .parse(q);
    const rows = await this.prisma.identityVerification.findMany({
      where: { ...(status ? { status } : {}), ...(kind ? { kind } : {}), ...(provider ? { provider } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows.map((v) => ({
      id: v.id,
      kind: v.kind,
      provider: v.provider,
      status: v.status,
      errorCode: v.errorCode,
      attempts: v.attempts,
      responsesCount: v.responsesCount,
      userId: v.userId,
      maskedSubject: v.subjectEnc ? maskIin(this.crypto.decrypt(v.subjectEnc)) : null,
      createdAt: v.createdAt,
      completedAt: v.completedAt,
    }));
  }
}
