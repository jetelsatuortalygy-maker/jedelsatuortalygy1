import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ASSET_CATEGORIES, AUCTION_ADMISSION_OPEN, AUCTION_LIVE, AUCTION_UPCOMING, attrFilters, type AssetCategory, type AttrFilter, type AuctionStatus, type CatalogQuery } from '@jso/shared';
import { PrismaService } from '../../common/db/prisma.service';
import { DomainError } from '../../common/errors/domain-error';
import { FilesService } from '../files/files.service';
import { LOT_INCLUDE } from './lots.service';
import { bankIds, bankNames, publicSeller } from '../organizations/bank';
import { auctionOf, pickTranslation, publicCardOf } from './lot-views';

/** Statuses the catalog filter means (docs/guides/stage-11 §6): «Скоро» covers the descent and the quorum wait. */
const STATUS_FILTER: Record<CatalogQuery['status'], readonly AuctionStatus[]> = {
  ALL: [...AUCTION_UPCOMING, ...AUCTION_LIVE, 'FINISHED', 'UNSOLD', 'NO_QUORUM'],
  SCHEDULED: AUCTION_UPCOMING,
  DUTCH: ['DUTCH'],
  RUNNING: AUCTION_LIVE,
  FINISHED: ['FINISHED'],
};

const PAGE = 24;
const PUBLIC_STATUSES = ['PUBLISHED', 'CLOSED'];

/** One attribute filter on the lot's card as a Prisma jsonb path condition (`attrs->'year' >= 2018`, `ILIKE '%toy%'`). */
function attrCondition(f: AttrFilter): Prisma.LotWhereInput {
  switch (f.op) {
    case 'gte':
      return { attrs: { path: [f.key], gte: f.value } };
    case 'contains':
      return { attrs: { path: [f.key], string_contains: String(f.value), mode: 'insensitive' } };
    default:
      return { attrs: { path: [f.key], equals: f.value } };
  }
}

/**
 * Public catalog and lot page: only published data. Private attributes (cadastral number, VIN, БИН, debtor…), the
 * full address and documents never leave the server; hidden attributes are absent from the answer (AT29).
 */
@Injectable()
export class CatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
  ) {}

  private async photos(lotId: string, take?: number) {
    const rows = await this.prisma.file.findMany({
      where: { lotId, kind: 'PHOTO', status: 'READY', visibility: 'PUBLIC' },
      orderBy: { sortOrder: 'asc' },
      take,
    });
    return Promise.all(
      rows.map(async (f) => ({
        id: f.id,
        url: (await this.files.url(f.id, undefined, false)).url,
        previewUrl: f.previewKey ? (await this.files.url(f.id, undefined, false, true)).url : null,
      })),
    );
  }

  /** Filters shared by the list and the tab counters: public lots, auction status, start price, city, «только от банков». */
  private async baseWhere(q: CatalogQuery): Promise<Prisma.LotWhereInput> {
    const auction: Prisma.AuctionWhereInput = {
      status: { in: [...STATUS_FILTER[q.status]] },
      ...(q.priceMin !== undefined || q.priceMax !== undefined
        ? {
            startPriceTenge: {
              ...(q.priceMin !== undefined ? { gte: q.priceMin } : {}),
              ...(q.priceMax !== undefined ? { lte: q.priceMax } : {}),
            },
          }
        : {}),
    };
    return {
      status: { in: PUBLIC_STATUSES },
      auction,
      ...(q.city ? { city: { equals: q.city, mode: 'insensitive' } } : {}),
      ...(q.bankOnly ? { sellerOrgId: { in: await bankIds(this.prisma) } } : {}),
    };
  }

  async list(q: CatalogQuery) {
    const base = await this.baseWhere(q);
    let filters: AttrFilter[] = [];
    if (q.category) {
      const r = attrFilters(q.category, q.filters);
      if (r.invalid.length)
        throw new DomainError('VALIDATION_FAILED', 400, { issues: r.invalid.map((p) => ({ path: p, message: 'INVALID_VALUE' })) });
      filters = r.filters;
    }
    const where: Prisma.LotWhereInput = {
      ...base,
      ...(q.category ? { category: q.category } : {}),
      ...(filters.length ? { AND: filters.map(attrCondition) } : {}),
    };
    const [total, lots] = await Promise.all([
      this.prisma.lot.count({ where }),
      this.prisma.lot.findMany({
        where,
        include: LOT_INCLUDE,
        orderBy: { auction: { startsAt: 'asc' } },
        skip: (q.page - 1) * PAGE,
        take: PAGE,
      }),
    ]);
    const admitted = await this.admittedCounts(lots.map((l) => l.auction).filter((a): a is NonNullable<typeof a> => !!a));
    const banks = await bankNames(this.prisma, lots.map((l) => l.sellerOrgId));
    const items = await Promise.all(
      lots.map(async (l) => ({
        id: l.id,
        title: pickTranslation(l.translations, q.lang).title,
        ...publicCardOf(l),
        /** «Продаёт банк» + the bank's name; null for every other seller (their names are never public). */
        seller: publicSeller(banks, l.sellerOrgId),
        startPriceTenge: l.startPriceTenge,
        depositTiyn: l.depositTiyn,
        auction: auctionOf(l.auction, l.auction ? admitted.get(l.auction.id) : undefined),
        cover: (await this.photos(l.id, 1))[0] ?? null,
      })),
    );
    return { total, page: q.page, pageSize: PAGE, items };
  }

  /** «Заявок X из Y» while applications are open: admitted participations, counted (never stored). */
  private async admittedCounts(auctions: Array<{ id: string; status: string }>): Promise<Map<string, number>> {
    const open = auctions.filter((a) => AUCTION_ADMISSION_OPEN.includes(a.status as AuctionStatus)).map((a) => a.id);
    const out = new Map<string, number>(open.map((id) => [id, 0]));
    if (!open.length) return out;
    const rows = await this.prisma.participation.groupBy({ by: ['auctionId'], where: { auctionId: { in: open }, status: 'ADMITTED' }, _count: { _all: true } });
    for (const r of rows) out.set(r.auctionId, r._count._all);
    return out;
  }

  /** Counters for the category tabs: every category, zeros included, in the fixed order of `ASSET_CATEGORIES`. */
  async categories(q: CatalogQuery): Promise<Array<{ category: AssetCategory; count: number }>> {
    const base = await this.baseWhere(q);
    const counts = await Promise.all(
      ASSET_CATEGORIES.map((category) => this.prisma.lot.count({ where: { ...base, category } })),
    );
    return ASSET_CATEGORIES.map((category, i) => ({ category, count: counts[i] ?? 0 }));
  }

  async card(id: string, lang: string) {
    const lot = await this.prisma.lot.findUnique({ where: { id }, include: LOT_INCLUDE });
    if (!lot || !(PUBLIC_STATUSES.includes(lot.status) || (lot.status === 'WITHDRAWN' && lot.publishedAt)))
      throw new DomainError('NOT_FOUND', 404);
    const t = pickTranslation(lot.translations, lang);
    return {
      id: lot.id,
      status: lot.status,
      title: t.title,
      description: t.description,
      lang: t.lang,
      ...publicCardOf(lot),
      seller: publicSeller(await bankNames(this.prisma, [lot.sellerOrgId]), lot.sellerOrgId),
      approvedBaseTenge: lot.approvedBaseTenge,
      startPriceTenge: lot.startPriceTenge,
      depositTiyn: lot.depositTiyn,
      cardVersion: lot.cardVersion,
      rulesVersion: lot.rulesVersion,
      auction: auctionOf(lot.auction, lot.auction ? (await this.admittedCounts([lot.auction])).get(lot.auction.id) : undefined),
      photos: await this.photos(lot.id),
    };
  }
}
