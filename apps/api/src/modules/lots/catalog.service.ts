import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AUCTION_LIVE, LOT_PUBLIC_FIELDS } from '@jso/shared';
import { PrismaService } from '../../common/db/prisma.service';
import { DomainError } from '../../common/errors/domain-error';
import { FilesService } from '../files/files.service';
import { LOT_INCLUDE } from './lots.service';
import { auctionOf, cardOf, pickTranslation, type LotWithAll } from './lot-views';

const PAGE = 24;
const PUBLIC_STATUSES = ['PUBLISHED', 'CLOSED'];

/** Public catalog and lot page: only published data; full address, cadastral number and documents stay private. */
@Injectable()
export class CatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
  ) {}

  private publicFields(lot: LotWithAll) {
    const card = cardOf(lot.asset);
    const shown = new Set(lot.visibleFields);
    return Object.fromEntries(LOT_PUBLIC_FIELDS.map((f) => [f, shown.has(f) ? card[f] : null])) as Record<
      (typeof LOT_PUBLIC_FIELDS)[number],
      string | number | null
    >;
  }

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

  async list(q: {
    city?: string;
    rooms?: number;
    priceMin?: bigint;
    priceMax?: bigint;
    status: string;
    lang: string;
    page: number;
  }) {
    const auction: Prisma.AuctionWhereInput = {
      ...(q.status === 'ALL'
        ? { status: { in: ['SCHEDULED', ...AUCTION_LIVE, 'FINISHED', 'UNSOLD'] } }
        : q.status === 'RUNNING'
          ? { status: { in: [...AUCTION_LIVE] } }
          : { status: q.status }),
      ...(q.priceMin !== undefined || q.priceMax !== undefined
        ? {
            startPriceTenge: {
              ...(q.priceMin !== undefined ? { gte: q.priceMin } : {}),
              ...(q.priceMax !== undefined ? { lte: q.priceMax } : {}),
            },
          }
        : {}),
    };
    const where: Prisma.LotWhereInput = {
      status: { in: PUBLIC_STATUSES },
      auction,
      asset: {
        ...(q.city ? { city: { equals: q.city, mode: 'insensitive' } } : {}),
        ...(q.rooms ? { rooms: q.rooms } : {}),
      },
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
    const items = await Promise.all(
      lots.map(async (l) => ({
        id: l.id,
        title: pickTranslation(l.translations, q.lang).title,
        ...this.publicFields(l),
        startPriceTenge: l.startPriceTenge,
        depositTiyn: l.depositTiyn,
        auction: auctionOf(l.auction),
        cover: (await this.photos(l.id, 1))[0] ?? null,
      })),
    );
    return { total, page: q.page, pageSize: PAGE, items };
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
      ...this.publicFields(lot),
      approvedBaseTenge: lot.approvedBaseTenge,
      startPriceTenge: lot.startPriceTenge,
      depositTiyn: lot.depositTiyn,
      cardVersion: lot.cardVersion,
      rulesVersion: lot.rulesVersion,
      auction: auctionOf(lot.auction),
      photos: await this.photos(lot.id),
    };
  }
}
