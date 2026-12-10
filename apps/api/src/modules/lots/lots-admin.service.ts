import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  ASSET_RULES,
  LANGS,
  SALE_BASIS_CHECKLIST,
  auctionMachine,
  checklistComplete,
  depositFor,
  withdrawalOutcome,
  effectiveSelfAdvertising,
  feeBp,
  lotChecklist,
  lotDocs,
  lotMachine,
  missingDocTypes,
  publicationSchedule,
  publicFieldKeys,
  requiredDocTypesOf,
  startPrice,
  type AssetCategory,
  type AuctionStatus,
  type LotStatus,
  type SaleBasis,
} from '@jso/shared';
import { PrismaService } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { DomainError } from '../../common/errors/domain-error';
import { SettingsService } from '../../common/settings/settings.service';
import { OutboxService } from '../../common/outbox/outbox.service';
import { OutboxRegistry } from '../../common/outbox/outbox.registry';
import { CryptoService, maskIin } from '../../common/crypto/crypto.service';
import { FilesService } from '../files/files.service';
import { NotificationService } from '../notifications/notification.service';
import { ParticipationService } from '../wallet/participation.service';
import { ListingFeeService } from '../wallet/listing-fee.service';
import { admittedCountOf, enqueueAuctionEvent, publicSnapshot } from '../auctions/auction.snapshot';
import { LOT_INCLUDE, LotGuards, LotsService } from './lots.service';
import { auctionOf, attrsOf, cardOf, categoryOf, fileRefs, pickTranslation, saleBasisOf, translationsComplete } from './lot-views';
import { assertSaleBasisAllowed, bankIds, bankNames, orgKindOf } from '../organizations/bank';

type Translations = Record<(typeof LANGS)[number], { title: string; description: string }>;

/** Admin side: moderation queue, checklist, translations, price, schedule, publication, withdrawal (docs/01 §4). */
@Injectable()
export class LotsAdminService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly settings: SettingsService,
    private readonly outbox: OutboxService,
    private readonly registry: OutboxRegistry,
    private readonly crypto: CryptoService,
    private readonly files: FilesService,
    private readonly guards: LotGuards,
    private readonly notifications: NotificationService,
    private readonly participations: ParticipationService,
    private readonly fees: ListingFeeService,
  ) {}

  onModuleInit(): void {
    // Mass announcement «торги назначены» to every user — one INSERT … SELECT, idempotent per lot and start time.
    this.registry.register('lot.announce', async (p) => {
      const { lotId, startsAt, category, city, when, until, dutch } = p as {
        lotId: string;
        startsAt: string;
        /** Absent in events queued before stage 9 (apartments only). */
        category?: AssetCategory;
        city: string;
        when: string;
        /** Stop of applications and whether the price goes down before the session; absent before stage 11. */
        until?: string;
        dutch?: boolean;
      };
      await this.tx.run((db) =>
        this.notifications.notifyAll(
          db,
          dutch ? 'AUCTION_SCHEDULED_DUTCH' : 'AUCTION_SCHEDULED',
          { category: category ?? 'APARTMENT', city, when, until: until ?? when },
          `auction-scheduled:${lotId}:${startsAt}`,
          { lotId },
        ),
      );
    });
  }

  private async lot(id: string) {
    const lot = await this.prisma.lot.findUnique({ where: { id }, include: LOT_INCLUDE });
    if (!lot) throw new DomainError('NOT_FOUND', 404);
    return lot;
  }

  async queue(q: { category?: AssetCategory; bankOnly?: boolean } = {}) {
    const { value: mod } = await this.settings.getWithVersion('moderation');
    const lots = await this.prisma.lot.findMany({
      where: {
        status: 'SUBMITTED',
        ...(q.category ? { category: q.category } : {}),
        ...(q.bankOnly ? { sellerOrgId: { in: await bankIds(this.prisma) } } : {}),
      },
      include: LOT_INCLUDE,
      orderBy: { submittedAt: 'asc' },
    });
    const banks = await bankNames(this.prisma, lots.map((l) => l.sellerOrgId));
    const now = this.clock.now().getTime();
    return lots.map((l) => {
      const ageHours = l.submittedAt ? (now - l.submittedAt.getTime()) / 3_600_000 : 0;
      return {
        id: l.id,
        title: pickTranslation(l.translations, 'ru').title,
        category: categoryOf(l),
        saleBasis: saleBasisOf(l),
        /** The bank selling the lot (stage 12); null for other sellers. */
        bank: l.sellerOrgId ? (banks.get(l.sellerOrgId) ?? null) : null,
        city: l.city,
        attrs: attrsOf(l),
        proposedBaseTenge: l.proposedBaseTenge,
        submittedAt: l.submittedAt,
        ageHours: Math.floor(ageHours * 10) / 10,
        overdue: ageHours > mod.slaHours,
      };
    });
  }

  async list(q: { status?: string; city?: string; category?: AssetCategory; bankOnly?: boolean }) {
    const lots = await this.prisma.lot.findMany({
      where: {
        ...(q.status ? { status: q.status } : {}),
        ...(q.city ? { city: { contains: q.city, mode: 'insensitive' } } : {}),
        ...(q.category ? { category: q.category } : {}),
        ...(q.bankOnly ? { sellerOrgId: { in: await bankIds(this.prisma) } } : {}),
      },
      include: { ...LOT_INCLUDE, seller: { include: { person: true } } },
      orderBy: { updatedAt: 'desc' },
      take: 200,
    });
    const banks = await bankNames(this.prisma, lots.map((l) => l.sellerOrgId));
    return lots.map((l) => ({
      id: l.id,
      status: l.status,
      title: pickTranslation(l.translations, 'ru').title,
      category: categoryOf(l),
      saleBasis: saleBasisOf(l),
      bank: l.sellerOrgId ? (banks.get(l.sellerOrgId) ?? null) : null,
      city: l.city,
      attrs: attrsOf(l),
      sellerName: l.seller.person?.fullName ?? '—',
      proposedBaseTenge: l.proposedBaseTenge,
      startPriceTenge: l.startPriceTenge,
      withdrawRequestedAt: l.withdrawRequestedAt,
      auction: auctionOf(l.auction),
      updatedAt: l.updatedAt,
    }));
  }

  async view(adminId: string, id: string) {
    const lot = await this.lot(id);
    const [files, seller, org, quarantine, mod, pricing, auctionDefaults] = await Promise.all([
      this.prisma.file.findMany({
        where: { lotId: id, status: 'READY' },
        orderBy: [{ kind: 'asc' }, { sortOrder: 'asc' }],
      }),
      this.prisma.user.findUniqueOrThrow({ where: { id: lot.sellerUserId }, include: { person: true } }),
      lot.sellerOrgId ? this.prisma.organization.findUnique({ where: { id: lot.sellerOrgId } }) : null,
      this.prisma.quarantine.findFirst({
        where: {
          status: 'ACTIVE',
          endsAt: { gt: this.clock.now() },
          OR: [{ assetId: lot.assetId }, { registryKey: lot.asset.registryKey }],
        },
      }),
      this.settings.get('moderation'),
      this.settings.get('pricing'),
      this.settings.get('auction'),
    ]);
    const previousLots = await this.prisma.lot.count({
      where: { assetId: lot.assetId, id: { not: lot.id } },
    });
    const category = categoryOf(lot);
    const saleBasis = saleBasisOf(lot);
    const checked = lot.moderationChecklistJson as Record<string, boolean>;
    return {
      id: lot.id,
      status: lot.status,
      ...cardOf(lot),
      assetId: lot.assetId,
      previousLots,
      proposedBaseTenge: lot.proposedBaseTenge,
      approvedBaseTenge: lot.approvedBaseTenge,
      startPriceTenge: lot.startPriceTenge,
      depositTiyn: lot.depositTiyn,
      selfAdvertising: lot.selfAdvertising,
      feePercentBp: lot.feePercentBp,
      cardVersion: lot.cardVersion,
      rulesVersion: lot.rulesVersion,
      sourceLang: lot.sourceLang,
      visibleFields: lot.visibleFields,
      /** What the moderator may show in the catalog: place + the category's non-private fields. */
      publicFields: publicFieldKeys(category),
      /** Required document types without a file: shown with a red mark (the category's and the sale basis's). */
      missingDocs: missingDocTypes(requiredDocTypesOf(category, saleBasis), files.map((f) => f.docType)),
      /** Every document type of the lot (stage 12: the basis adds the pledge agreement, the balance certificate…). */
      docTypes: lotDocs(category, saleBasis),
      rejectionReason: lot.rejectionReason,
      submittedAt: lot.submittedAt,
      publishedAt: lot.publishedAt,
      withdrawRequestedAt: lot.withdrawRequestedAt,
      withdrawRequestReason: lot.withdrawRequestReason,
      seller: {
        id: seller.id,
        fullName: seller.person?.fullName ?? '—',
        maskedIin: seller.person?.iinEnc ? maskIin(this.crypto.decrypt(seller.person.iinEnc)) : null,
        status: seller.status,
        org: org ? { id: org.id, name: org.name, maskedBin: maskIin(this.crypto.decrypt(org.binEnc)), kind: orgKindOf(org.kind), bankLicenseNo: org.bankLicenseNo } : null,
      },
      quarantine: quarantine ? { endsAt: quarantine.endsAt, reason: quarantine.reason } : null,
      translations: lot.translations.map((t) => ({
        lang: t.lang,
        title: t.title,
        description: t.description,
        source: t.source,
      })),
      checklist: mod.checklists[category].map((c) => ({ ...c, checked: !!checked[c.id] })),
      /** Extra items of the sale basis (docs/08 §4): publication needs them ticked too. */
      saleBasisChecklist: SALE_BASIS_CHECKLIST[saleBasis].map((c) => ({ ...c, checked: !!checked[c.id] })),
      pricing: {
        startPriceBp: pricing.startPriceBp,
        depositBp: pricing.depositBp,
        feeBp: pricing.feeBp,
        feeSelfAdsBp: pricing.feeSelfAdsBp,
        /** The 2% choice is hidden while this is off (D19). */
        selfAdsEnabled: pricing.selfAdsEnabled,
        /** Stage 16 (docs/09 §3.1): the advance the publication will fix. */
        depositMode: pricing.depositMode,
        depositFixedTenge: pricing.depositFixedTenge,
        depositFixedByCategory: pricing.depositFixedByCategory,
        depositMaxBpOfStart: pricing.depositMaxBpOfStart,
      },
      /** The seller's entry fee (docs/08 §2). */
      listingFee: await this.fees.view(this.prisma, lot),
      /** Defaults of the publication form (docs/08 §3): quorum, descent steps, the stop of applications. */
      auctionDefaults,
      /** «Допущено X из Y»: counted while applications are open, as fixed at the stop afterwards. */
      auction: lot.auction ? auctionOf(lot.auction, await admittedCountOf(this.prisma, lot.auction)) : null,
      files: await fileRefs(files, (f, preview) =>
        this.files.url(f.id, adminId, true, preview).then((r) => r.url),
      ),
    };
  }

  async setChecklist(adminId: string, id: string, items: Record<string, boolean>, ip: string) {
    await this.tx.run(async (db) => {
      const lot = await db.lot.findUnique({ where: { id } });
      if (!lot) throw new DomainError('NOT_FOUND', 404);
      if (!['SUBMITTED', 'APPROVED'].includes(lot.status))
        throw new DomainError('LOT_NOT_EDITABLE', 409, { status: lot.status });
      const mod = await this.settings.get('moderation', db);
      const known = new Set(lotChecklist(mod.checklists[categoryOf(lot)], saleBasisOf(lot)).map((c) => c.id));
      const clean = Object.fromEntries(Object.entries(items).filter(([k]) => known.has(k)));
      await db.lot.update({ where: { id }, data: { moderationChecklistJson: clean } });
      await this.audit.record(db, {
        actorUserId: adminId,
        action: 'LOT_CHECKLIST_UPDATED',
        targetType: 'lot',
        targetId: id,
        ip,
        data: clean,
      });
    });
    return this.view(adminId, id);
  }

  /** Translations in all 4 languages. Changing a published card bumps `card_version` (and is audited). */
  async setTranslations(adminId: string, id: string, texts: Translations, ip: string) {
    await this.tx.run(async (db) => {
      const lot = await db.lot.findUnique({ where: { id }, include: { translations: true } });
      if (!lot) throw new DomainError('NOT_FOUND', 404);
      if (!['SUBMITTED', 'APPROVED', 'PUBLISHED'].includes(lot.status))
        throw new DomainError('LOT_NOT_EDITABLE', 409, { status: lot.status });
      for (const lang of LANGS) {
        const src = lot.translations.find((t) => t.lang === lang)?.source ?? false;
        await db.lotTranslation.upsert({
          where: { lotId_lang: { lotId: id, lang } },
          create: {
            lotId: id,
            lang,
            title: texts[lang].title,
            description: texts[lang].description,
            source: false,
          },
          update: { title: texts[lang].title, description: texts[lang].description, source: src },
        });
      }
      if (lot.status === 'PUBLISHED')
        await db.lot.update({ where: { id }, data: { cardVersion: { increment: 1 } } });
      await this.audit.record(db, {
        actorUserId: adminId,
        action: 'LOT_TRANSLATIONS_UPDATED',
        targetType: 'lot',
        targetId: id,
        ip,
        data: { published: lot.status === 'PUBLISHED' },
      });
    });
    return this.view(adminId, id);
  }

  /**
   * Admin sets the basis of the sale of a lot in moderation or published (guide stage 12 §8: after publication only an
   * admin changes it, like other card fields). A bank basis needs a bank seller; the checklist items of the old basis
   * are cleared; a published card gets a new version.
   */
  async setSaleBasis(adminId: string, id: string, saleBasis: SaleBasis, reason: string, ip: string) {
    await this.tx.run(async (db) => {
      const rows = await db.$queryRaw<Array<{ id: string }>>`SELECT id FROM lots WHERE id = ${id}::uuid FOR UPDATE`;
      if (rows.length === 0) throw new DomainError('NOT_FOUND', 404);
      const lot = await db.lot.findUniqueOrThrow({ where: { id } });
      if (!['SUBMITTED', 'APPROVED', 'PUBLISHED'].includes(lot.status)) throw new DomainError('LOT_NOT_EDITABLE', 409, { status: lot.status });
      const from = saleBasisOf(lot);
      if (from === saleBasis) return;
      await assertSaleBasisAllowed(db, saleBasis, lot.sellerOrgId);
      const old = new Set(SALE_BASIS_CHECKLIST[from].map((c) => c.id));
      const checked = Object.fromEntries(Object.entries(lot.moderationChecklistJson as Record<string, boolean>).filter(([k]) => !old.has(k)));
      await db.lot.update({
        where: { id },
        data: { saleBasis, moderationChecklistJson: checked, ...(lot.status === 'PUBLISHED' ? { cardVersion: { increment: 1 } } : {}) },
      });
      await this.audit.record(db, {
        actorUserId: adminId,
        action: 'LOT_SALE_BASIS_CHANGED',
        targetType: 'lot',
        targetId: id,
        reason,
        ip,
        data: { from, to: saleBasis, published: lot.status === 'PUBLISHED' },
      });
    });
    return this.view(adminId, id);
  }

  async needsChanges(adminId: string, id: string, reason: string, ip: string) {
    return this.decide(adminId, id, 'NEEDS_CHANGES', reason, ip, 'LOT_NEEDS_CHANGES');
  }

  async reject(adminId: string, id: string, reason: string, ip: string) {
    return this.decide(adminId, id, 'REJECTED', reason, ip, 'LOT_REJECTED');
  }

  private async decide(
    adminId: string,
    id: string,
    to: LotStatus,
    reason: string,
    ip: string,
    notifType: string,
  ) {
    await this.tx.run(async (db) => {
      const { lot, fee } = await this.fees.lock(db, id);
      lotMachine.assertTransition(lot.status as LotStatus, to);
      // A rejected lot will not be sold: the entry fee goes back in full (docs/08 §2.2).
      if (to === 'REJECTED' && fee?.status === 'PAID') await this.fees.refund(db, lot, fee, 'LOT_REJECTED', { actorUserId: adminId, ip });
      await db.lot.update({
        where: { id },
        data: {
          status: to,
          rejectionReason: reason,
          ...(to === 'REJECTED' ? { closedAt: this.clock.now() } : {}),
        },
      });
      await this.audit.record(db, {
        actorUserId: adminId,
        action: notifType,
        targetType: 'lot',
        targetId: id,
        reason,
        ip,
      });
      await this.notifications.notify(db, {
        userId: lot.sellerUserId,
        type: notifType,
        vars: { title: pickTranslation(lot.translations, lot.sourceLang).title, reason },
        lotId: id,
        dedupeKey: `${notifType}:${id}:${lot.updatedAt.getTime()}`,
      });
    });
    return this.view(adminId, id);
  }

  /**
   * SUBMITTED → APPROVED → PUBLISHED in one transaction: approved base price, start price (53%), deposit (10%),
   * fee (5% or 2%), schedule and visible fields; creates the SCHEDULED auction and announces it to all users.
   * The schedule (docs/08 §3.1): the stop of applications, the descent and the quorum are fixed in the auction row
   * from `platform_settings.auction` — a later change of the settings does not touch it.
   */
  async publish(
    adminId: string,
    id: string,
    dto: {
      approvedBaseTenge: bigint;
      /** Ignored (always false) while `pricing.selfAdsEnabled` is off; absent → the seller's choice. */
      selfAdvertising?: boolean;
      startsAt: Date;
      firstBidDeadlineAt: Date;
      admissionClosesAt?: Date;
      dutch?: { enabled: boolean; startsAt?: Date };
      visibleFields: string[];
    },
    ip: string,
  ) {
    if (dto.startsAt <= this.clock.now()) throw new DomainError('START_IN_PAST', 400);
    await this.tx.run(async (db) => {
      const rows = await db.$queryRaw<
        Array<{ id: string }>
      >`SELECT id FROM lots WHERE id = ${id}::uuid FOR UPDATE`;
      if (rows.length === 0) throw new DomainError('NOT_FOUND', 404);
      const lot = await db.lot.findUniqueOrThrow({ where: { id }, include: LOT_INCLUDE });
      lotMachine.assertTransition(lot.status as LotStatus, 'APPROVED');
      // Paid or waived entry fee, under the lot lock (LISTING_FEE_REQUIRED otherwise).
      await this.fees.ensureOk(db, lot, { actorUserId: adminId, ip });
      const { value: mod } = await this.settings.getWithVersion('moderation', db);
      const category = categoryOf(lot);
      const checked = lot.moderationChecklistJson as Record<string, boolean>;
      // The category's checklist plus the items of the sale basis (pledged property: the bank's right, the pledgor notified).
      const items = lotChecklist(mod.checklists[category], saleBasisOf(lot));
      if (!checklistComplete(items, checked))
        throw new DomainError('CHECKLIST_INCOMPLETE', 400, { missing: items.filter((c) => !checked[c.id]).map((c) => c.id) });
      // A bank basis needs a bank seller at publication too.
      await assertSaleBasisAllowed(db, saleBasisOf(lot), lot.sellerOrgId);
      const allowed = new Set(publicFieldKeys(category));
      const foreign = dto.visibleFields.filter((f) => !allowed.has(f));
      if (foreign.length)
        throw new DomainError('VALIDATION_FAILED', 400, { issues: [{ path: 'visibleFields', message: 'INVALID_VALUE' }], fields: foreign });
      // The approved price keeps the kind's minimum, as the seller's proposal does (docs/08 §1.1: a car from 300 000 ₸).
      if (dto.approvedBaseTenge < ASSET_RULES[category].minBaseTenge)
        throw new DomainError('VALIDATION_FAILED', 400, { issues: [{ path: 'approvedBaseTenge', message: 'INVALID_PRICE' }] });
      if (!translationsComplete(lot.translations)) throw new DomainError('TRANSLATIONS_INCOMPLETE', 400);
      await this.guards.assertSellerNotBanned(lot, db);
      try {
        await this.guards.assertNotQuarantined(lot.asset, db);
      } catch (e) {
        await this.tx.run((d2) =>
          this.audit.record(d2, {
            actorUserId: adminId,
            action: 'LOT_PUBLISH_REFUSED_QUARANTINE',
            targetType: 'lot',
            targetId: id,
            ip,
          }),
        );
        throw e;
      }
      const { value: pricing, version: rulesVersion } = await this.settings.getWithVersion('pricing', db);
      const auctionSettings = await this.settings.get('auction', db);
      const now = this.clock.now();
      const sched = publicationSchedule(dto, now, auctionSettings);
      if (!sched.ok) throw new DomainError(sched.code, 400, { field: sched.field });
      const start = startPrice(dto.approvedBaseTenge, pricing);
      // «До ТОО» (docs/09 §3.1): a fixed advance by the kind of asset, capped by half of the start price.
      const dep = depositFor(category, start, pricing);
      const selfAdvertising = effectiveSelfAdvertising(dto.selfAdvertising ?? lot.selfAdvertising, pricing);
      await db.lot.update({ where: { id }, data: { status: 'APPROVED' } });
      lotMachine.assertTransition('APPROVED', 'PUBLISHED');
      await db.lot.update({
        where: { id },
        data: {
          status: 'PUBLISHED',
          approvedBaseTenge: dto.approvedBaseTenge,
          startPriceTenge: start,
          depositTiyn: dep,
          selfAdvertising,
          feePercentBp: feeBp(selfAdvertising, pricing),
          visibleFields: [...new Set(dto.visibleFields)],
          rulesVersion,
          publishedAt: now,
          rejectionReason: null,
        },
      });
      const auction = await db.auction.create({
        data: {
          lotId: id,
          status: 'SCHEDULED',
          startsAt: dto.startsAt,
          firstBidDeadlineAt: dto.firstBidDeadlineAt,
          startPriceTenge: start,
          basePriceTenge: dto.approvedBaseTenge,
          startPriceBp: pricing.startPriceBp,
          admissionClosesAt: sched.admissionClosesAt,
          dutchStartsAt: sched.dutchStartsAt,
          dutchSteps: sched.dutchSteps,
          quorumMin: auctionSettings.quorumMin,
          // What happens without a quorum is fixed now too (docs/09 §3.7): a later change of the settings never
          // touches published auctions.
          noQuorumAction: auctionSettings.noQuorumAction,
          postponeDays: auctionSettings.noQuorumAction === 'POSTPONE' ? auctionSettings.postponeDays : null,
          maxPostpones: auctionSettings.noQuorumAction === 'POSTPONE' ? auctionSettings.maxPostpones : 0,
          rulesVersion,
        },
      });
      await this.audit.record(db, {
        actorUserId: adminId,
        action: 'LOT_PUBLISHED',
        targetType: 'lot',
        targetId: id,
        ip,
        data: {
          approvedBaseTenge: dto.approvedBaseTenge.toString(),
          startPriceTenge: start.toString(),
          depositTiyn: dep.toString(),
          auctionId: auction.id,
          startsAt: dto.startsAt.toISOString(),
          firstBidDeadlineAt: dto.firstBidDeadlineAt.toISOString(),
          admissionClosesAt: sched.admissionClosesAt.toISOString(),
          dutchStartsAt: sched.dutchStartsAt?.toISOString() ?? null,
          dutchSteps: sched.dutchSteps,
          quorumMin: auctionSettings.quorumMin,
          noQuorumAction: auctionSettings.noQuorumAction,
          rulesVersion,
        },
      });
      const vars = LotsService.announceVars({ ...lot, auction });
      await this.notifications.notify(db, {
        userId: lot.sellerUserId,
        type: 'LOT_PUBLISHED',
        vars: { title: pickTranslation(lot.translations, lot.sourceLang).title, when: vars.when },
        lotId: id,
        dedupeKey: `lot-published:${id}`,
      });
      await this.outbox.enqueue(db, {
        type: 'lot.announce',
        payload: { lotId: id, startsAt: dto.startsAt.toISOString(), ...vars },
        dedupeKey: `lot.announce:${id}:${dto.startsAt.toISOString()}`,
      });
    });
    return this.view(adminId, id);
  }

  /**
   * Withdraw a published lot before the first bid (AT03). The auction row is locked, so a bid racing with
   * the withdrawal is decided by whichever commits first. All deposits are returned in the same transaction.
   * The seller's guarantee deposit (docs/09 §3.2): returned. Only with `listingFee.keepOnSellerWithdrawal` on (the MVP
   * rule, docs/08 §2.2) a withdrawal at the seller's request keeps it, and `refundListingFee` overrides that default. Lock order: auction → lot → fee → deposits.
   */
  async withdraw(adminId: string, id: string, reason: string, ip: string, refundListingFee?: boolean) {
    await this.tx.run(async (db) => {
      const head = await db.lot.findUnique({ where: { id }, include: { auction: true } });
      if (!head) throw new DomainError('NOT_FOUND', 404);
      if (head.auction) await db.$queryRaw`SELECT id FROM auctions WHERE id = ${head.auction.id}::uuid FOR UPDATE`;
      const { lot, fee } = await this.fees.lock(db, id);
      lotMachine.assertTransition(lot.status as LotStatus, 'WITHDRAWN');
      if (head.auction) {
        const a = await db.auction.findUniqueOrThrow({ where: { id: head.auction.id } });
        if (a.bidsCount > 0) throw new DomainError('AUCTION_HAS_BIDS', 409);
        auctionMachine.assertTransition(a.status as AuctionStatus, 'WITHDRAWN');
        const withdrawn = await db.auction.update({
          where: { id: a.id },
          data: {
            status: 'WITHDRAWN',
            cancelReason: reason,
            finishedAt: this.clock.now(),
            version: { increment: 1 },
          },
        });
        // Everybody watching the auction sees the withdrawal at once.
        const [pricing, deadlines] = await Promise.all([this.settings.get('pricing', db), this.settings.get('deadlines', db)]);
        await enqueueAuctionEvent(
          this.outbox,
          db,
          'AUCTION_WITHDRAWN',
          publicSnapshot(withdrawn, pricing, deadlines.bidTimerSeconds, this.clock.now(), await admittedCountOf(db, a)),
        );
        // Every deposit goes back to its card; unpaid applications are closed (docs/01 §4).
        await this.participations.refundAllForAuction(db, a.id, 'LOT_WITHDRAWN', { actorUserId: adminId, ip });
      }
      // «До ТОО» (docs/09 §3.2): with `keepOnSellerWithdrawal` off the guarantee deposit always goes back.
      const refundFee = withdrawalOutcome(await this.settings.get('listingFee', db)) === 'REFUND' || (refundListingFee ?? !lot.withdrawRequestedAt);
      let feeOutcome: 'REFUNDED' | 'FORFEITED' | null = null;
      if (fee?.status === 'PAID') {
        if (refundFee) await this.fees.refund(db, lot, fee, 'LOT_WITHDRAWN', { actorUserId: adminId, ip });
        else await this.fees.forfeit(db, lot, fee, 'WITHDRAWN_AT_SELLER_REQUEST', { actorUserId: adminId, ip });
        feeOutcome = refundFee ? 'REFUNDED' : 'FORFEITED';
      }
      await db.lot.update({
        where: { id },
        data: { status: 'WITHDRAWN', rejectionReason: reason, closedAt: this.clock.now() },
      });
      await this.audit.record(db, {
        actorUserId: adminId,
        action: 'LOT_WITHDRAWN',
        targetType: 'lot',
        targetId: id,
        reason,
        ip,
        data: { sellerRequested: !!lot.withdrawRequestedAt, listingFee: feeOutcome, listingFeeTiyn: fee?.status === 'PAID' ? fee.amountTiyn.toString() : '0' },
      });
      await this.notifications.notify(db, {
        userId: lot.sellerUserId,
        type: 'LOT_WITHDRAWN',
        vars: { title: pickTranslation(lot.translations, lot.sourceLang).title, reason },
        lotId: id,
        dedupeKey: `lot-withdrawn:${id}`,
      });
    });
    return this.view(adminId, id);
  }

  async calendar(from: Date, to: Date, category?: AssetCategory) {
    const rows = await this.prisma.auction.findMany({
      where: { startsAt: { gte: from, lt: to }, ...(category ? { lot: { category } } : {}) },
      include: { lot: { include: { translations: true } } },
      orderBy: { startsAt: 'asc' },
    });
    return rows.map((a) => ({
      auctionId: a.id,
      lotId: a.lotId,
      status: a.status,
      startsAt: a.startsAt,
      firstBidDeadlineAt: a.firstBidDeadlineAt,
      admissionClosesAt: a.admissionClosesAt,
      dutchStartsAt: a.dutchStartsAt,
      quorumMin: a.quorumMin,
      startPriceTenge: a.startPriceTenge,
      title: pickTranslation(a.lot.translations, 'ru').title,
      category: categoryOf(a.lot),
      city: a.lot.city,
    }));
  }
}
