import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AUCTION_WITHDRAWABLE, LOT_EDITABLE, formatAlmaty, lotMachine, type AuctionStatus, type LotStatus } from '@jso/shared';
import type { z } from 'zod';
import type { createLotSchema, updateLotSchema } from '@jso/shared';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { DomainError } from '../../common/errors/domain-error';
import { SettingsService } from '../../common/settings/settings.service';
import { SanctionsService, type SubjectType } from '../sanctions/sanctions.service';
import { FilesService } from '../files/files.service';
import { auctionOf, cardOf, fileRefs, pickTranslation, type LotWithAll } from './lot-views';

type CreateLot = z.infer<typeof createLotSchema>;
type UpdateLot = z.infer<typeof updateLotSchema>;

export const LOT_INCLUDE = { asset: true, translations: true, auction: true } satisfies Prisma.LotInclude;
const MAX_PHOTOS = 30;
const ATTACHABLE = ['PHOTO', 'OWNERSHIP_DOC', 'OTHER'];

/** Shared checks used by the seller flow and by moderation/publication. */
@Injectable()
export class LotGuards {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly sanctions: SanctionsService,
  ) {}

  /** Quarantine is checked by asset id AND cadastral number (docs/01 §4). */
  async assertNotQuarantined(
    asset: { id: string; cadastralNumber: string },
    db: Db = this.prisma,
  ): Promise<void> {
    const q = await db.quarantine.findFirst({
      where: {
        status: 'ACTIVE',
        endsAt: { gt: this.clock.now() },
        OR: [{ assetId: asset.id }, { cadastralNumber: asset.cadastralNumber }],
      },
      orderBy: { endsAt: 'desc' },
    });
    if (q)
      throw new DomainError('ASSET_QUARANTINED', 409, { until: formatAlmaty(q.endsAt), quarantineId: q.id });
  }

  /** Seller (ИИН/ЭЦП of the person and БИН of the company they act for) must not be banned. */
  async assertSellerNotBanned(
    lot: { sellerUserId: string; sellerOrgId: string | null },
    db: Db = this.prisma,
  ): Promise<void> {
    const person = await db.personProfile.findUnique({ where: { userId: lot.sellerUserId } });
    const subjects: Array<{ type: SubjectType; hash: string | null | undefined }> = [
      { type: 'IIN', hash: person?.iinHash },
      { type: 'EDS', hash: person?.certSubjectHash },
    ];
    if (lot.sellerOrgId) {
      const org = await db.organization.findUnique({ where: { id: lot.sellerOrgId } });
      subjects.push({ type: 'BIN', hash: org?.binHash });
    }
    const user = await db.user.findUniqueOrThrow({ where: { id: lot.sellerUserId } });
    if (user.status === 'BANNED')
      throw new DomainError('ACCOUNT_BANNED', 403, { reason: user.frozenReason ?? '' });
    await this.sanctions.assertNotBanned(subjects, db);
  }
}

/** Seller side: draft → card → documents → moderation; withdrawal request (docs/01 §4). */
@Injectable()
export class LotsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly settings: SettingsService,
    private readonly files: FilesService,
    private readonly guards: LotGuards,
  ) {}

  /** Seller acts as a person or as an active member of a company (session «действую как»). */
  private async sellerOrg(userId: string, actingSubject: string): Promise<string | null> {
    if (actingSubject === 'PERSON') return null;
    const m = await this.prisma.organizationMember.findUnique({
      where: { orgId_userId: { orgId: actingSubject, userId } },
    });
    if (!m || m.status !== 'ACTIVE') throw new DomainError('ORG_NOT_MEMBER', 403);
    return actingSubject;
  }

  /** A lot is visible to its seller; when created for a company, to the user who created it. */
  async ownLot(userId: string, lotId: string, db: Db = this.prisma): Promise<LotWithAll> {
    const lot = await db.lot.findUnique({ where: { id: lotId }, include: LOT_INCLUDE });
    if (!lot || lot.sellerUserId !== userId) throw new DomainError('NOT_FOUND', 404);
    return lot;
  }

  private async findOrCreateAsset(
    db: Db,
    card: Pick<
      CreateLot,
      | 'cadastralNumber'
      | 'city'
      | 'addressFull'
      | 'addressPublic'
      | 'areaM2'
      | 'rooms'
      | 'floor'
      | 'floorsTotal'
    >,
  ) {
    const data = {
      city: card.city,
      addressFull: card.addressFull,
      addressPublic: card.addressPublic,
      areaM2: new Prisma.Decimal(card.areaM2),
      rooms: card.rooms,
      floor: card.floor,
      floorsTotal: card.floorsTotal,
    };
    const existing = await db.asset.findUnique({
      where: { category_cadastralNumber: { category: 'APARTMENT', cadastralNumber: card.cadastralNumber } },
    });
    if (existing) {
      // Re-listing reuses the asset; its description is refreshed only while it has no active lot.
      const active = await db.lot.count({
        where: {
          assetId: existing.id,
          status: { in: ['SUBMITTED', 'NEEDS_CHANGES', 'APPROVED', 'PUBLISHED'] },
        },
      });
      return active ? existing : db.asset.update({ where: { id: existing.id }, data });
    }
    return db.asset.create({
      data: { category: 'APARTMENT', cadastralNumber: card.cadastralNumber, ...data },
    });
  }

  async create(userId: string, actingSubject: string, dto: CreateLot, ip: string) {
    const sellerOrgId = await this.sellerOrg(userId, actingSubject);
    await this.guards.assertSellerNotBanned({ sellerUserId: userId, sellerOrgId });
    const pricing = await this.settings.get('pricing');
    const lot = await this.tx.run(async (db) => {
      const asset = await this.findOrCreateAsset(db, dto);
      const created = await db.lot.create({
        data: {
          assetId: asset.id,
          sellerUserId: userId,
          sellerOrgId,
          proposedBaseTenge: dto.proposedBaseTenge,
          selfAdvertising: dto.selfAdvertising,
          feePercentBp: dto.selfAdvertising ? pricing.feeSelfAdsBp : pricing.feeBp,
          sourceLang: dto.sourceLang,
          translations: {
            create: [{ lang: dto.sourceLang, title: dto.title, description: dto.description, source: true }],
          },
        },
      });
      await this.audit.record(db, {
        actorUserId: userId,
        actingSubject,
        action: 'LOT_CREATED',
        targetType: 'lot',
        targetId: created.id,
        ip,
        data: { assetId: asset.id },
      });
      return created;
    });
    return this.view(userId, lot.id);
  }

  async update(userId: string, actingSubject: string, lotId: string, dto: UpdateLot, ip: string) {
    await this.tx.run(async (db) => {
      const lot = await this.ownLot(userId, lotId, db);
      if (!LOT_EDITABLE.includes(lot.status as LotStatus))
        throw new DomainError('LOT_NOT_EDITABLE', 409, { status: lot.status });
      const card = { ...cardOf(lot.asset), ...dto };
      if (card.floor > card.floorsTotal)
        throw new DomainError('VALIDATION_FAILED', 400, {
          issues: [{ path: 'floor', message: 'INVALID_FLOOR' }],
        });
      const asset = await this.findOrCreateAsset(db, card);
      const pricing = await this.settings.get('pricing', db);
      const selfAdvertising = dto.selfAdvertising ?? lot.selfAdvertising;
      await db.lot.update({
        where: { id: lot.id },
        data: {
          assetId: asset.id,
          proposedBaseTenge: dto.proposedBaseTenge ?? undefined,
          selfAdvertising,
          feePercentBp: selfAdvertising ? pricing.feeSelfAdsBp : pricing.feeBp,
        },
      });
      if (dto.title !== undefined || dto.description !== undefined || dto.sourceLang !== undefined) {
        const src = lot.translations.find((t) => t.source);
        const lang = dto.sourceLang ?? src?.lang ?? lot.sourceLang;
        await db.lotTranslation.deleteMany({ where: { lotId: lot.id, source: true } });
        await db.lotTranslation.upsert({
          where: { lotId_lang: { lotId: lot.id, lang } },
          create: {
            lotId: lot.id,
            lang,
            title: dto.title ?? src?.title ?? '',
            description: dto.description ?? src?.description ?? '',
            source: true,
          },
          update: {
            title: dto.title ?? src?.title ?? '',
            description: dto.description ?? src?.description ?? '',
            source: true,
          },
        });
        await db.lot.update({ where: { id: lot.id }, data: { sourceLang: lang } });
      }
      await this.audit.record(db, {
        actorUserId: userId,
        actingSubject,
        action: 'LOT_UPDATED',
        targetType: 'lot',
        targetId: lot.id,
        ip,
        data: { fields: Object.keys(dto) },
      });
    });
    return this.view(userId, lotId);
  }

  async attachFile(userId: string, lotId: string, fileId: string, ip: string) {
    await this.tx.run(async (db) => {
      const lot = await this.ownLot(userId, lotId, db);
      if (!LOT_EDITABLE.includes(lot.status as LotStatus))
        throw new DomainError('LOT_NOT_EDITABLE', 409, { status: lot.status });
      const file = await db.file.findUnique({ where: { id: fileId } });
      if (
        !file ||
        file.ownerUserId !== userId ||
        file.status !== 'READY' ||
        (file.lotId && file.lotId !== lotId)
      )
        throw new DomainError('NOT_FOUND', 404);
      if (!ATTACHABLE.includes(file.kind)) throw new DomainError('FILE_TYPE_NOT_ALLOWED', 415);
      const photos = await db.file.count({ where: { lotId, kind: 'PHOTO', status: 'READY' } });
      if (file.kind === 'PHOTO' && photos >= MAX_PHOTOS)
        throw new DomainError('VALIDATION_FAILED', 400, { reason: 'TOO_MANY_PHOTOS' });
      await db.file.update({ where: { id: fileId }, data: { lotId, sortOrder: photos } });
      await this.audit.record(db, {
        actorUserId: userId,
        action: 'LOT_FILE_ATTACHED',
        targetType: 'lot',
        targetId: lotId,
        ip,
        data: { fileId, kind: file.kind },
      });
    });
    return this.view(userId, lotId);
  }

  async detachFile(userId: string, lotId: string, fileId: string, ip: string) {
    await this.tx.run(async (db) => {
      const lot = await this.ownLot(userId, lotId, db);
      if (!LOT_EDITABLE.includes(lot.status as LotStatus))
        throw new DomainError('LOT_NOT_EDITABLE', 409, { status: lot.status });
      const r = await db.file.updateMany({
        where: { id: fileId, lotId, ownerUserId: userId },
        data: { lotId: null },
      });
      if (r.count === 0) throw new DomainError('NOT_FOUND', 404);
      await this.audit.record(db, {
        actorUserId: userId,
        action: 'LOT_FILE_DETACHED',
        targetType: 'lot',
        targetId: lotId,
        ip,
        data: { fileId },
      });
    });
    return this.view(userId, lotId);
  }

  /** DRAFT/NEEDS_CHANGES → SUBMITTED. Needs ≥1 photo and the ownership document; quarantine and bans checked. */
  async submit(userId: string, actingSubject: string, lotId: string, ip: string) {
    await this.tx.run(async (db) => {
      const lot = await this.ownLot(userId, lotId, db);
      lotMachine.assertTransition(lot.status as LotStatus, 'SUBMITTED');
      await this.guards.assertSellerNotBanned(lot, db);
      try {
        await this.guards.assertNotQuarantined(lot.asset, db);
      } catch (e) {
        await this.tx.run((d2) =>
          this.audit.record(d2, {
            actorUserId: userId,
            action: 'LOT_SUBMIT_REFUSED_QUARANTINE',
            targetType: 'lot',
            targetId: lot.id,
            ip,
          }),
        );
        throw e;
      }
      const [photos, docs] = await Promise.all([
        db.file.count({ where: { lotId, kind: 'PHOTO', status: 'READY' } }),
        db.file.count({ where: { lotId, kind: 'OWNERSHIP_DOC', status: 'READY' } }),
      ]);
      if (photos === 0) throw new DomainError('LOT_PHOTOS_REQUIRED', 400);
      if (docs === 0) throw new DomainError('LOT_DOCUMENTS_REQUIRED', 400);
      try {
        await db.lot.update({
          where: { id: lot.id },
          data: { status: 'SUBMITTED', submittedAt: this.clock.now(), rejectionReason: null },
        });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
          throw new DomainError('ASSET_HAS_ACTIVE_LOT', 409);
        throw e;
      }
      await this.audit.record(db, {
        actorUserId: userId,
        actingSubject,
        action: 'LOT_SUBMITTED',
        targetType: 'lot',
        targetId: lot.id,
        ip,
      });
    });
    return this.view(userId, lotId);
  }

  /** Seller asks to withdraw a published lot before the first bid; an admin decides (AT03). */
  async requestWithdraw(userId: string, lotId: string, reason: string, ip: string) {
    await this.tx.run(async (db) => {
      const lot = await this.ownLot(userId, lotId, db);
      if (
        lot.status !== 'PUBLISHED' ||
        !lot.auction ||
        !AUCTION_WITHDRAWABLE.includes(lot.auction.status as AuctionStatus)
      ) {
        throw new DomainError('LOT_NOT_EDITABLE', 409, { status: lot.status });
      }
      if (lot.auction.bidsCount > 0) throw new DomainError('AUCTION_HAS_BIDS', 409);
      if (lot.withdrawRequestedAt) throw new DomainError('WITHDRAW_ALREADY_REQUESTED', 409);
      await db.lot.update({
        where: { id: lot.id },
        data: { withdrawRequestedAt: this.clock.now(), withdrawRequestReason: reason },
      });
      await this.audit.record(db, {
        actorUserId: userId,
        action: 'LOT_WITHDRAW_REQUESTED',
        targetType: 'lot',
        targetId: lot.id,
        reason,
        ip,
      });
    });
    return this.view(userId, lotId);
  }

  async list(userId: string) {
    const lots = await this.prisma.lot.findMany({
      where: { sellerUserId: userId },
      include: LOT_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
    return lots.map((l) => ({
      id: l.id,
      status: l.status,
      title: pickTranslation(l.translations, l.sourceLang).title,
      city: l.asset.city,
      rooms: l.asset.rooms,
      areaM2: l.asset.areaM2.toString(),
      proposedBaseTenge: l.proposedBaseTenge,
      startPriceTenge: l.startPriceTenge,
      rejectionReason: l.rejectionReason,
      auction: auctionOf(l.auction),
      updatedAt: l.updatedAt,
    }));
  }

  async view(userId: string, lotId: string) {
    const lot = await this.ownLot(userId, lotId);
    const files = await this.prisma.file.findMany({
      where: { lotId, status: 'READY' },
      orderBy: [{ kind: 'asc' }, { sortOrder: 'asc' }],
    });
    const src = pickTranslation(lot.translations, lot.sourceLang);
    return {
      id: lot.id,
      status: lot.status,
      ...cardOf(lot.asset),
      proposedBaseTenge: lot.proposedBaseTenge,
      approvedBaseTenge: lot.approvedBaseTenge,
      startPriceTenge: lot.startPriceTenge,
      depositTiyn: lot.depositTiyn,
      selfAdvertising: lot.selfAdvertising,
      feePercentBp: lot.feePercentBp,
      sourceLang: lot.sourceLang,
      title: src.title,
      description: src.description,
      rejectionReason: lot.rejectionReason,
      withdrawRequestedAt: lot.withdrawRequestedAt,
      submittedAt: lot.submittedAt,
      publishedAt: lot.publishedAt,
      auction: auctionOf(lot.auction),
      files: await fileRefs(files, (f, preview) =>
        this.files.url(f.id, userId, false, preview).then((r) => r.url),
      ),
    };
  }

  /** Text for notifications: city, rooms and start time (rendered in each user's language by the client). */
  static announceVars(lot: LotWithAll) {
    return {
      city: lot.asset.city,
      rooms: lot.asset.rooms,
      when: lot.auction ? formatAlmaty(lot.auction.startsAt) : '',
    };
  }
}
