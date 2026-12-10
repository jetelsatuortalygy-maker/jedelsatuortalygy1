import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ASSET_RULES,
  AUCTION_WITHDRAWABLE,
  DEAL_CLOSED,
  LOT_ACTIVE,
  LOT_EDITABLE,
  LOT_STATUSES,
  PORTFOLIO_BASE_STATUSES,
  assetAttrsSchema,
  assetRegistryKey,
  createLotSchema,
  effectiveSelfAdvertising,
  feeBp,
  formatAlmaty,
  lotDocAllowed,
  lotDocs,
  lotMachine,
  missingDocTypes,
  publicFieldKeys,
  requiredDocTypesOf,
  type AssetCategory,
  type AuctionStatus,
  type CreateLotInput,
  type LotStatus,
  type SellerPortfolio,
  type UpdateLotInput,
} from '@jso/shared';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { DomainError } from '../../common/errors/domain-error';
import { SettingsService } from '../../common/settings/settings.service';
import { SanctionsService } from '../sanctions/sanctions.service';
import { sellerSubject } from '../sanctions/subjects';
import { FilesService } from '../files/files.service';
import { ListingFeeService } from '../wallet/listing-fee.service';
import { KycGuard } from '../sanctions/kyc-guard.service';
import { assertSaleBasisAllowed, orgKindOf } from '../organizations/bank';
import { attrsOf, auctionOf, cardOf, categoryOf, fileRefs, pickTranslation, saleBasisOf, type LotWithAll } from './lot-views';

export const LOT_INCLUDE = { asset: true, translations: true, auction: true } satisfies Prisma.LotInclude;

/** Place and attributes of a lot from a checked card (`createLotSchema` output); the category is set once, at creation. */
function lotCardData(card: Pick<CreateLotInput, 'city' | 'addressFull' | 'addressPublic' | 'attrs'>) {
  return {
    city: card.city,
    addressFull: card.addressFull,
    addressPublic: card.addressPublic,
    attrs: card.attrs as Prisma.InputJsonObject,
  };
}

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

  /** Quarantine is checked by asset id AND registry key (cadastral number, VIN, БИН…; docs/08 §1.5). */
  async assertNotQuarantined(
    asset: { id: string; registryKey: string },
    db: Db = this.prisma,
  ): Promise<void> {
    const q = await db.quarantine.findFirst({
      where: {
        status: 'ACTIVE',
        endsAt: { gt: this.clock.now() },
        OR: [{ assetId: asset.id }, { registryKey: asset.registryKey }],
      },
      orderBy: { endsAt: 'desc' },
    });
    if (q)
      throw new DomainError('ASSET_QUARANTINED', 409, { until: formatAlmaty(q.endsAt), quarantineId: q.id });
  }

  /** Seller (ИИН/ЭЦП of the person and БИН of the company they act for) must not be banned. */
  assertSellerNotBanned(lot: { sellerUserId: string; sellerOrgId: string | null }, db: Db = this.prisma): Promise<void> {
    return this.sanctions.assertSellerNotBanned(lot, db);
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
    private readonly fees: ListingFeeService,
    private readonly kyc: KycGuard,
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

  /**
   * One asset per (category, registry key) — identity only. Re-listing (even from another account) reuses it; a second
   * active lot is refused at submission with ASSET_HAS_ACTIVE_LOT. The card is never read from or written to the asset:
   * each lot keeps its own, so knowing a cadastral number or VIN reveals nothing of another seller's lot (S101).
   */
  private async findOrCreateAsset(db: Db, category: AssetCategory, registryKey: string) {
    const existing = await db.asset.findUnique({ where: { category_registryKey: { category, registryKey } } });
    if (existing) return existing;
    try {
      return await db.asset.create({ data: { category, registryKey } });
    } catch (e) {
      // Two requests with the same key at once: the unique index lets one create the asset, the other gets the domain
      // error of a duplicate asset instead of a 500 (its transaction is already aborted; a repeat finds the asset).
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new DomainError('ASSET_HAS_ACTIVE_LOT', 409);
      throw e;
    }
  }

  /** Registry key of the card: cadastral number, VIN, БИН… and, for shares, securities and debts, the seller. */
  private async registryKey(db: Db, card: Pick<CreateLotInput, 'category' | 'attrs'>, seller: { sellerUserId: string; sellerOrgId: string | null }) {
    const subject = await sellerSubject(db, seller);
    return assetRegistryKey(card.category, card.attrs, subject.hash);
  }

  async create(userId: string, actingSubject: string, dto: CreateLotInput, ip: string) {
    // A draft needs the анкета sent (stage 14, docs/09 §1.3); sending it to moderation needs it verified.
    await this.kyc.assert(userId, 'DRAFT_LOT');
    const sellerOrgId = await this.sellerOrg(userId, actingSubject);
    await this.guards.assertSellerNotBanned({ sellerUserId: userId, sellerOrgId });
    const pricing = await this.settings.get('pricing');
    const lot = await this.tx.run(async (db) => {
      // PLEDGE / BANK_OWNED only on behalf of a bank (docs/08 §4), checked here whatever the client shows.
      await assertSaleBasisAllowed(db, dto.saleBasis, sellerOrgId);
      const key = await this.registryKey(db, dto, { sellerUserId: userId, sellerOrgId });
      const asset = await this.findOrCreateAsset(db, dto.category, key);
      const created = await db.lot.create({
        data: {
          assetId: asset.id,
          category: dto.category,
          saleBasis: dto.saleBasis,
          ...lotCardData(dto),
          sellerUserId: userId,
          sellerOrgId,
          // Everything that is not private is shown until the moderator decides otherwise at publication.
          visibleFields: publicFieldKeys(dto.category),
          proposedBaseTenge: dto.proposedBaseTenge,
          // The 2% choice exists only while `pricing.selfAdsEnabled` is on (D19); otherwise one 5% fee.
          selfAdvertising: effectiveSelfAdvertising(dto.selfAdvertising, pricing),
          feePercentBp: feeBp(effectiveSelfAdvertising(dto.selfAdvertising, pricing), pricing),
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
        data: { assetId: asset.id, category: dto.category, saleBasis: dto.saleBasis },
      });
      return created;
    });
    return this.view(userId, lot.id);
  }

  /**
   * Edit of a draft (or a card returned for changes). The category is fixed at creation; `attrs` are merged into the
   * stored ones (`null` or `''` removes an optional value) and the whole card is checked again. When the registry key
   * changes (a corrected VIN or cadastral number) the lot moves to the matching asset.
   */
  async update(userId: string, actingSubject: string, lotId: string, dto: UpdateLotInput, ip: string) {
    await this.tx.run(async (db) => {
      const lot = await this.ownLot(userId, lotId, db);
      if (!LOT_EDITABLE.includes(lot.status as LotStatus))
        throw new DomainError('LOT_NOT_EDITABLE', 409, { status: lot.status });
      const category = categoryOf(lot);
      if (dto.category !== undefined && dto.category !== category)
        throw new DomainError('LOT_CATEGORY_IMMUTABLE', 409, { category });
      const text = pickTranslation(lot.translations, lot.sourceLang);
      const attrs: Record<string, unknown> = { ...attrsOf(lot) };
      for (const [k, v] of Object.entries(dto.attrs ?? {})) {
        if (v === null || v === '') delete attrs[k];
        else attrs[k] = v;
      }
      const saleBasis = dto.saleBasis ?? saleBasisOf(lot);
      if (saleBasis !== lot.saleBasis) await assertSaleBasisAllowed(db, saleBasis, lot.sellerOrgId);
      const card = createLotSchema.parse({
        category,
        saleBasis,
        city: dto.city ?? lot.city,
        addressPublic: dto.addressPublic ?? lot.addressPublic,
        addressFull: dto.addressFull ?? lot.addressFull,
        attrs,
        proposedBaseTenge: dto.proposedBaseTenge ?? lot.proposedBaseTenge,
        selfAdvertising: dto.selfAdvertising ?? lot.selfAdvertising,
        sourceLang: dto.sourceLang ?? text.lang,
        title: dto.title ?? text.title,
        description: dto.description ?? text.description,
      });
      const key = await this.registryKey(db, card, lot);
      const asset = await this.findOrCreateAsset(db, category, key);
      const pricing = await this.settings.get('pricing', db);
      const selfAdvertising = effectiveSelfAdvertising(dto.selfAdvertising ?? lot.selfAdvertising, pricing);
      // Only this lot's card changes; the category stays (the asset it may move to has the same one).
      try {
        await db.lot.update({
          where: { id: lot.id },
          data: {
            assetId: asset.id,
            ...lotCardData(card),
            saleBasis: card.saleBasis,
            proposedBaseTenge: card.proposedBaseTenge,
            selfAdvertising,
            feePercentBp: feeBp(selfAdvertising, pricing),
          },
        });
      } catch (e) {
        // A card returned for changes (still active) moved onto an asset that is already on sale.
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
          throw new DomainError('ASSET_HAS_ACTIVE_LOT', 409);
        throw e;
      }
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
        data: { fields: Object.keys(dto), ...(asset.id !== lot.assetId ? { assetId: asset.id } : {}) },
      });
    });
    return this.view(userId, lotId);
  }

  /**
   * Attaches an uploaded file: photos (any category, up to 30) or a private document of one of the category's types
   * (`ASSET_DOCS`); several files of one type are allowed.
   */
  async attachFile(userId: string, lotId: string, input: { fileId: string; docType?: string }, ip: string) {
    const { fileId } = input;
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
      const category = categoryOf(lot);
      let docType: string | null = null;
      if (file.kind !== 'PHOTO') {
        docType = input.docType ?? (file.kind === 'OTHER' ? 'other' : null);
        // The category's types plus those of the sale basis (pledge agreement, balance certificate…).
        if (!docType || !lotDocAllowed(category, saleBasisOf(lot), docType))
          throw new DomainError('INVALID_DOC_TYPE', 400, { category, saleBasis: saleBasisOf(lot), docType: input.docType ?? null });
      }
      const photos = await db.file.count({ where: { lotId, kind: 'PHOTO', status: 'READY' } });
      if (file.kind === 'PHOTO' && photos >= MAX_PHOTOS)
        throw new DomainError('VALIDATION_FAILED', 400, { reason: 'TOO_MANY_PHOTOS' });
      await db.file.update({ where: { id: fileId }, data: { lotId, sortOrder: photos, docType } });
      await this.audit.record(db, {
        actorUserId: userId,
        action: 'LOT_FILE_ATTACHED',
        targetType: 'lot',
        targetId: lotId,
        ip,
        data: { fileId, kind: file.kind, docType },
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

  /**
   * DRAFT/NEEDS_CHANGES → SUBMITTED. Needs photos where the category requires them and every required document type
   * (`details.missing` lists the absent ones); the card is checked again; quarantine and bans checked; the seller's
   * entry fee paid or waived (LISTING_FEE_REQUIRED), checked under the lot lock (docs/08 §2).
   */
  async submit(userId: string, actingSubject: string, lotId: string, ip: string) {
    await this.tx.run(async (db) => {
      await this.fees.lock(db, lotId);
      const lot = await this.ownLot(userId, lotId, db);
      lotMachine.assertTransition(lot.status as LotStatus, 'SUBMITTED');
      await this.kyc.assert(userId, 'SUBMIT_LOT', db);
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
      const category = categoryOf(lot);
      const saleBasis = saleBasisOf(lot);
      // A bank basis needs the organization to be a bank still (the revocation keeps open bank lots from it anyway).
      await assertSaleBasisAllowed(db, saleBasis, lot.sellerOrgId);
      const attrs = assetAttrsSchema(category).safeParse(attrsOf(lot));
      if (!attrs.success)
        throw new DomainError('VALIDATION_FAILED', 400, {
          issues: attrs.error.issues.map((i) => ({ path: ['attrs', ...i.path].join('.'), message: i.message })),
        });
      const [photos, docs] = await Promise.all([
        db.file.count({ where: { lotId, kind: 'PHOTO', status: 'READY' } }),
        db.file.findMany({ where: { lotId, kind: { not: 'PHOTO' }, status: 'READY' }, select: { docType: true } }),
      ]);
      if (ASSET_RULES[category].photosRequired && photos === 0) throw new DomainError('LOT_PHOTOS_REQUIRED', 400);
      const missing = missingDocTypes(requiredDocTypesOf(category, saleBasis), docs.map((d) => d.docType));
      if (missing.length) throw new DomainError('LOT_DOCUMENTS_REQUIRED', 400, { missing });
      // Another lot of the same asset is in moderation or on sale: said before the fee is asked for.
      const busy = await db.lot.count({ where: { assetId: lot.assetId, id: { not: lot.id }, status: { in: [...LOT_ACTIVE] } } });
      if (busy > 0) throw new DomainError('ASSET_HAS_ACTIVE_LOT', 409);
      await this.fees.ensureOk(db, lot, { actorUserId: userId, actingSubject, ip });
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
      category: categoryOf(l),
      saleBasis: saleBasisOf(l),
      sellerOrgId: l.sellerOrgId,
      city: l.city,
      attrs: attrsOf(l),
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
      ...cardOf(lot),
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
      /** Required document types still without a file (the «Отправить» button explains them). */
      missingDocs: missingDocTypes(requiredDocTypesOf(categoryOf(lot), saleBasisOf(lot)), files.map((f) => f.docType)),
      /** Every document type of the lot: the category's and the sale basis's (stage 12). */
      docTypes: lotDocs(categoryOf(lot), saleBasisOf(lot)),
      sellerOrgId: lot.sellerOrgId,
      /** The seller's entry fee (docs/08 §2): paid before moderation. */
      listingFee: await this.fees.view(this.prisma, lot),
      files: await fileRefs(files, (f, preview) =>
        this.files.url(f.id, userId, false, preview).then((r) => r.url),
      ),
    };
  }

  /**
   * «Мои лоты» on behalf of an organization (docs/08 §4): lots of the organization by status, the sum of the base prices
   * of the lots in moderation or on sale, the sum of completed sales and the deals still open. Every active member of
   * the organization sees the same figures (sums and counts only; the lots themselves stay with their creators).
   */
  async portfolio(userId: string, actingSubject: string): Promise<SellerPortfolio & { organization: { id: string; name: string; kind: 'COMPANY' | 'BANK' } }> {
    const orgId = await this.sellerOrg(userId, actingSubject);
    if (!orgId) throw new DomainError('ORG_NOT_MEMBER', 403, { reason: 'ACTING_AS_PERSON' });
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
    const [byStatus, base, sold, open] = await Promise.all([
      this.prisma.lot.groupBy({ by: ['status'], where: { sellerOrgId: orgId }, _count: { _all: true } }),
      this.prisma.lot.findMany({
        where: { sellerOrgId: orgId, status: { in: [...PORTFOLIO_BASE_STATUSES] } },
        select: { approvedBaseTenge: true, proposedBaseTenge: true },
      }),
      this.prisma.deal.aggregate({ where: { sellerOrgId: orgId, status: 'COMPLETED' }, _sum: { priceTenge: true }, _count: { _all: true } }),
      this.prisma.deal.count({ where: { sellerOrgId: orgId, status: { notIn: [...DEAL_CLOSED] } } }),
    ]);
    const counts = Object.fromEntries(LOT_STATUSES.map((s) => [s, 0])) as Record<LotStatus, number>;
    for (const r of byStatus) if ((LOT_STATUSES as readonly string[]).includes(r.status)) counts[r.status as LotStatus] = r._count._all;
    return {
      organization: { id: org.id, name: org.name, kind: orgKindOf(org.kind) },
      byStatus: counts,
      baseTotalTenge: base.reduce((sum, l) => sum + (l.approvedBaseTenge ?? l.proposedBaseTenge), 0n),
      soldTotalTenge: sold._sum.priceTenge ?? 0n,
      soldCount: sold._count._all,
      dealsOpen: open,
    };
  }

  /** Text for notifications: category, city and start time (rendered in each user's language by the client). */
  static announceVars(lot: LotWithAll): { category: AssetCategory; city: string; when: string; until: string; dutch: boolean } {
    return {
      category: categoryOf(lot),
      city: lot.city,
      when: lot.auction ? formatAlmaty(lot.auction.startsAt) : '',
      until: lot.auction ? formatAlmaty(lot.auction.admissionClosesAt) : '',
      dutch: !!lot.auction?.dutchStartsAt,
    };
  }
}
