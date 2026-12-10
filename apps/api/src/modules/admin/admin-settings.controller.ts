import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { ASSET_CATEGORIES, auctionSettingsSchema, checklistSchema, iinSchema, LANGS, listingFeeSettingsSchema, manualPaymentsSettingsSchema, pricingSettingsSchema, companyInfoSchema, notaryInfoSchema } from '@jso/shared';
import { AdminAuth, CurrentAuth } from '../../common/auth/auth.decorators';
import { Client } from '../../common/http/client';
import type { AuthContext } from '../../common/http/request-context';
import { PrismaService } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { CryptoService, maskIin } from '../../common/crypto/crypto.service';
import { AuditService } from '../../common/audit/audit.service';
import { DomainError } from '../../common/errors/domain-error';
import { SettingsService } from '../../common/settings/settings.service';
import { DEFAULT_SETTINGS, SETTINGS_KEYS, type SettingsKey } from '../../common/settings/defaults';
import type { ClientInfo } from '../auth/auth.service';
import { LEGAL_TYPES } from '../legal/legal.service';

/** Operator keys that `PUT /admin/operator` never writes (they have their own path with an approval). */
export const PROTECTED_OPERATOR_KEYS = ['paymentRequisites'] as const;

@ApiTags('admin')
@Controller('api/v1/admin')
export class AdminSettingsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  // ─────────── legal documents (versions; acceptance is stored with version) ───────────

  @Get('legal')
  @AdminAuth()
  async legal() {
    const rows = await this.prisma.legalDocument.findMany({ orderBy: [{ type: 'asc' }, { version: 'desc' }, { lang: 'asc' }] });
    return rows.map((d) => ({ id: d.id, type: d.type, version: d.version, lang: d.lang, title: d.title, bodyMd: d.bodyMd, effectiveFrom: d.effectiveFrom }));
  }

  /** Publishes a new version in all four languages at once. */
  @Post('legal/:type/versions')
  @AdminAuth()
  async newVersion(@CurrentAuth() auth: AuthContext, @Param('type') type: string, @Body() body: unknown, @Client() client: ClientInfo) {
    const t = z.enum(LEGAL_TYPES).parse(type);
    const dto = z
      .object({
        effectiveFrom: z.coerce.date().optional(),
        texts: z.object(Object.fromEntries(LANGS.map((l) => [l, z.object({ title: z.string().min(2).max(300), bodyMd: z.string().min(2).max(200_000) })])) as Record<
          (typeof LANGS)[number],
          z.ZodObject<{ title: z.ZodString; bodyMd: z.ZodString }>
        >),
      })
      .parse(body);
    return this.tx.run(async (db) => {
      const last = await db.legalDocument.findFirst({ where: { type: t }, orderBy: { version: 'desc' } });
      const version = (last?.version ?? 0) + 1;
      const effectiveFrom = dto.effectiveFrom ?? new Date();
      for (const lang of LANGS) {
        await db.legalDocument.create({ data: { type: t, version, lang, title: dto.texts[lang].title, bodyMd: dto.texts[lang].bodyMd, effectiveFrom, createdBy: auth.userId } });
      }
      await this.audit.record(db, { actorUserId: auth.userId, action: 'LEGAL_VERSION_PUBLISHED', targetType: 'legal_document', targetId: `${t}:${version}`, ip: client.ip });
      return { type: t, version };
    });
  }

  // ─────────── operator requisites (OWNER) ───────────

  @Get('operator')
  @AdminAuth()
  async operator() {
    // The recipient's requisites have their own screen and path (GET /admin/operator/payment-requisites).
    const rows = await this.prisma.operatorSetting.findMany({ where: { key: { notIn: [...PROTECTED_OPERATOR_KEYS] } }, orderBy: { key: 'asc' } });
    return Object.fromEntries(rows.map((r) => [r.key, r.valueJson]));
  }

  @Put('operator')
  @AdminAuth(['OWNER'])
  async setOperator(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Client() client: ClientInfo) {
    const dto = z.record(z.string().regex(/^[a-zA-Z]+$/), z.unknown()).parse(body);
    // The recipient's requisites move money: they change only through a second administrator (docs/09 §2.7).
    if (PROTECTED_OPERATOR_KEYS.some((k) => k in dto)) throw new DomainError('FIELD_NOT_ALLOWED', 400, { field: 'paymentRequisites' });
    // The company and the default notary are shown to everybody: checked field by field (docs/09 §3.6, §3.8).
    if ('company' in dto) dto.company = companyInfoSchema.parse(dto.company);
    if ('notary' in dto) dto.notary = notaryInfoSchema.parse(dto.notary);
    await this.tx.run(async (db) => {
      for (const [key, value] of Object.entries(dto)) {
        await db.operatorSetting.upsert({
          where: { key },
          create: { key, valueJson: value as Prisma.InputJsonValue, updatedBy: auth.userId },
          update: { valueJson: value as Prisma.InputJsonValue, updatedBy: auth.userId },
        });
      }
      await this.audit.record(db, { actorUserId: auth.userId, action: 'OPERATOR_SETTINGS_UPDATED', targetType: 'operator_settings', ip: client.ip, data: { keys: Object.keys(dto) } });
    });
    return this.operator();
  }

  // ─────────── platform settings (OWNER edits, admins read) ───────────

  @Get('settings')
  @AdminAuth()
  async platformSettings() {
    const out: Record<string, { value: unknown; version: number }> = {};
    for (const key of SETTINGS_KEYS) out[key] = await this.settings.getWithVersion(key);
    return out;
  }

  @Put('settings/:key')
  @AdminAuth(['OWNER'])
  async setPlatformSetting(@CurrentAuth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown, @Client() client: ClientInfo) {
    const k = z.enum(SETTINGS_KEYS as [SettingsKey, ...SettingsKey[]]).parse(key);
    const value = z.object({ value: z.record(z.unknown()) }).parse(body).value;
    // Keep the shape of defaults: only known fields with the same primitive types are accepted.
    const def = DEFAULT_SETTINGS[k] as unknown as Record<string, unknown>;
    for (const [f, v] of Object.entries(value)) {
      if (!(f in def) || typeof def[f] !== typeof v) throw new DomainError('VALIDATION_FAILED', 400, { field: f });
    }
    const current = await this.settings.get(k);
    // Checklists are lists of items in four languages: checked item by item, categories not sent stay as they are.
    if (k === 'moderation' && 'checklists' in value) {
      const lists = z.record(z.enum(ASSET_CATEGORIES), checklistSchema).parse(value.checklists);
      value.checklists = { ...(current as { checklists: Record<string, unknown> }).checklists, ...lists };
    }
    const merged = { ...def, ...current, ...value };
    // The advance and the rates are money: the whole value is checked (docs/09 §3.1).
    if (k === 'pricing') pricingSettingsSchema.parse(merged);
    // The deal deadline and the other terms: whole positive numbers (the 50 s timer included).
    if (k === 'deadlines') z.record(z.number().int().min(1).max(10_000)).parse(merged);
    // The entry fee is money: the whole value is checked (whole tenge, known categories, share 0–100%).
    if (k === 'listingFee') listingFeeSettingsSchema.parse(merged);
    // Quorum, steps and the default stop of applications: whole numbers in sane ranges (docs/08 §3).
    if (k === 'auction') auctionSettingsSchema.parse(merged);
    // Payment by requisites (docs/09 §2.3): whole hours in sane ranges, a work window HH:MM–HH:MM inside one day.
    if (k === 'manualPayments') manualPaymentsSettingsSchema.parse(merged);
    const version = await this.tx.run(async (db) => {
      const ver = await this.settings.set(db, k, merged as never, auth.userId);
      await this.audit.record(db, { actorUserId: auth.userId, action: 'PLATFORM_SETTING_UPDATED', targetType: 'platform_settings', targetId: k, ip: client.ip, data: { version: ver } });
      return ver;
    });
    return { key: k, version, value: merged };
  }

  /** The moderation checklist of one asset category (owner only); publication requires every item ticked. */
  @Put('settings/moderation/checklists/:category')
  @AdminAuth(['OWNER'])
  async setChecklist(@CurrentAuth() auth: AuthContext, @Param('category') category: string, @Body() body: unknown, @Client() client: ClientInfo) {
    const c = z.enum(ASSET_CATEGORIES).parse(category);
    const items = z.object({ items: checklistSchema }).parse(body).items;
    return this.tx.run(async (db) => {
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('platform_settings:moderation'))`;
      const current = await this.settings.get('moderation', db);
      const value = { ...current, checklists: { ...current.checklists, [c]: items } };
      const version = await this.settings.set(db, 'moderation', value, auth.userId);
      await this.audit.record(db, {
        actorUserId: auth.userId,
        action: 'MODERATION_CHECKLIST_UPDATED',
        targetType: 'platform_settings',
        targetId: `moderation.checklists.${c}`,
        ip: client.ip,
        data: { version, items: items.map((i) => i.id) },
      });
      return { category: c, version, items };
    });
  }

  // ─────────── administrators (OWNER) ───────────

  @Get('admins')
  @AdminAuth()
  async admins() {
    const rows = await this.prisma.user.findMany({
      where: { OR: [{ roles: { has: 'ADMIN' } }, { roles: { has: 'OWNER' } }] },
      include: { person: true, adminMfa: true },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((u) => ({
      id: u.id,
      fullName: u.person?.fullName ?? '—',
      maskedIin: u.person?.iinEnc ? maskIin(this.crypto.decrypt(u.person.iinEnc)) : null,
      roles: u.roles,
      mfaEnabled: !!u.adminMfa?.enabledAt,
    }));
  }

  /** Owner grants ADMIN to an existing verified user (by ИИН). */
  @Post('admins')
  @AdminAuth(['OWNER'])
  async grant(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Client() client: ClientInfo) {
    const { iin } = z.object({ iin: iinSchema }).parse(body);
    const p = await this.prisma.personProfile.findUnique({ where: { iinHash: this.crypto.hash('iin', iin) }, include: { user: true } });
    if (!p) throw new DomainError('ACCOUNT_NOT_FOUND', 404);
    if (!p.user.roles.includes('ADMIN')) {
      await this.tx.run(async (db) => {
        await db.user.update({ where: { id: p.userId }, data: { roles: { push: 'ADMIN' } } });
        await this.audit.record(db, { actorUserId: auth.userId, action: 'ADMIN_GRANTED', targetType: 'user', targetId: p.userId, ip: client.ip });
      });
    }
    return this.admins();
  }

  @Delete('admins/:id')
  @AdminAuth(['OWNER'])
  async revokeAdmin(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Client() client: ClientInfo) {
    if (id === auth.userId) throw new DomainError('VALIDATION_FAILED', 400, { reason: 'SELF' });
    const u = await this.prisma.user.findUnique({ where: { id } });
    if (!u) throw new DomainError('NOT_FOUND', 404);
    await this.tx.run(async (db) => {
      await db.user.update({ where: { id }, data: { roles: u.roles.filter((r) => r !== 'ADMIN'), sessionVersion: { increment: 1 } } });
      await this.audit.record(db, { actorUserId: auth.userId, action: 'ADMIN_REVOKED', targetType: 'user', targetId: id, ip: client.ip });
    });
    return this.admins();
  }
}
