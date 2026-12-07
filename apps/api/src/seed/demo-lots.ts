import type { Prisma, PrismaClient } from '@prisma/client';
import sharp from 'sharp';
import { publicFieldKeys, type AssetCategory } from '@jso/shared';
import { seedPaidListingFee } from './demo-fees';

export type StoreFn = (key: string, body: Buffer, visibility: 'PUBLIC' | 'PRIVATE') => Promise<void>;

export const PDF_STUB = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

/** Demo cadastral numbers (docs/05): an active quarantine, an expired one, and a flat waiting for moderation. */
export const DEMO_CADASTRAL = {
  quarantined: '20:316:999:001',
  quarantineExpired: '20:316:999:002',
  moderation: '20:316:012:345',
  published: '20:316:777:001',
  sold: '21:320:555:014',
} as const;

/** Windows of a building: a grid of small rectangles in the background colour, «cut» out of the white facade. */
function windows(x: number, y: number, cols: number, rows: number, w: number, h: number, gap: number, color: string): string {
  let out = '';
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) out += `<rect x="${x + c * (w + gap)}" y="${y + r * (h + gap)}" width="${w}" height="${h}" fill="${color}"/>`;
  return out;
}

/**
 * A simple white pictogram of the asset kind in the middle of a 1200×800 placeholder: an apartment block, a shop
 * front, a plot outline with corner posts, a car; a document for the kinds without a picture of their own.
 */
function pictogram(category: AssetCategory, color: string): string {
  const W = 'fill="#ffffff" opacity="0.88"';
  switch (category) {
    case 'APARTMENT':
      return (
        `<rect x="480" y="150" width="240" height="440" ${W}/><rect x="460" y="140" width="280" height="22" ${W}/>` +
        windows(510, 190, 4, 7, 30, 34, 20, color) +
        `<rect x="575" y="520" width="50" height="70" fill="${color}"/>`
      );
    case 'COMMERCIAL':
      return (
        `<rect x="370" y="250" width="460" height="340" ${W}/>` +
        `<polygon points="350,250 850,250 820,190 380,190" ${W}/>` +
        windows(400, 290, 3, 1, 120, 80, 30, color) +
        `<rect x="400" y="420" width="150" height="130" fill="${color}"/><rect x="650" y="420" width="150" height="130" fill="${color}"/>` +
        `<rect x="570" y="440" width="60" height="150" fill="${color}"/>`
      );
    case 'LAND':
      return (
        `<polygon points="300,580 470,260 900,290 930,590" fill="#ffffff" opacity="0.18" stroke="#ffffff" stroke-width="10" stroke-dasharray="34 20" stroke-linejoin="round"/>` +
        (
          [
            [300, 580],
            [470, 260],
            [900, 290],
            [930, 590],
          ] as const
        )
          .map(([x, y]) => `<rect x="${x - 9}" y="${y - 46}" width="18" height="52" ${W}/>`)
          .join('') +
        `<polygon points="615,330 615,250 690,275 615,300" ${W}/><rect x="609" y="250" width="8" height="140" ${W}/>`
      );
    case 'VEHICLE':
      return (
        `<path d="M300 500 L330 420 Q345 390 380 385 L470 380 L540 300 Q560 280 590 280 L760 280 Q790 280 810 305 L880 385 L920 392 Q950 398 955 430 L960 500 Z" ${W}/>` +
        `<path d="M560 310 L520 375 L655 375 L655 310 Z M680 310 L680 375 L840 375 L790 315 Q780 310 770 310 Z" fill="${color}"/>` +
        [430, 820]
          .map((cx) => `<circle cx="${cx}" cy="505" r="62" fill="${color}"/><circle cx="${cx}" cy="505" r="46" fill="#ffffff" opacity="0.88"/><circle cx="${cx}" cy="505" r="16" fill="${color}"/>`)
          .join('')
      );
    default:
      return (
        `<path d="M470 150 L680 150 L750 220 L750 590 L470 590 Z" ${W}/><path d="M680 150 L680 220 L750 220 Z" fill="${color}" opacity="0.5"/>` +
        windows(510, 260, 1, 6, 200, 14, 34, color)
      );
  }
}

async function photo(color: string, label: string, category: AssetCategory): Promise<{ body: Buffer; preview: Buffer }> {
  label = label.replace(/[<>&"]/g, '');
  const svg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="100%" height="100%" fill="${color}"/>` +
      pictogram(category, color) +
      `<text x="600" y="700" font-size="56" text-anchor="middle" fill="#ffffff" font-family="sans-serif">${label}</text></svg>`,
  );
  const body = await sharp(svg).jpeg({ quality: 80 }).toBuffer();
  const preview = await sharp(body).resize(480).webp().toBuffer();
  return { body, preview };
}

/**
 * Three generated placeholder photos for a seeded lot: a pictogram of the asset kind, signed with it
 * («Автомобиль · фото 1»).
 */
export async function seedLotPhotos(
  prisma: PrismaClient,
  lotId: string,
  ownerUserId: string,
  store: StoreFn,
  colors = ['#2f6fb5', '#3b8a6e', '#a0673a'],
  label = 'Фото',
  category: AssetCategory = 'APARTMENT',
): Promise<void> {
  for (const [i, c] of colors.entries()) {
    const p = await photo(c, label === 'Фото' ? `Фото ${i + 1}` : `${label} · фото ${i + 1}`, category);
    const key = `photo/seed-${lotId}-${i}.jpg`;
    await store(key, p.body, 'PUBLIC');
    await store(`photo/seed-${lotId}-${i}.preview.webp`, p.preview, 'PUBLIC');
    await prisma.file.create({
      data: {
        ownerUserId,
        lotId,
        kind: 'PHOTO',
        visibility: 'PUBLIC',
        storageKey: key,
        previewKey: `photo/seed-${lotId}-${i}.preview.webp`,
        originalName: `photo-${i + 1}.jpg`,
        mime: 'image/jpeg',
        size: p.body.length,
        sha256: 'seed',
        sortOrder: i,
      },
    });
  }
}

/** PDF stubs for the private documents of a seeded lot, one per document type (`files.doc_type`). */
export async function seedLotDocs(prisma: PrismaClient, lotId: string, ownerUserId: string, store: StoreFn, docTypes: readonly string[]): Promise<void> {
  for (const docType of docTypes) {
    const key = `ownership_doc/seed-${lotId}-${docType}.pdf`;
    await store(key, PDF_STUB, 'PRIVATE');
    await prisma.file.create({
      data: { ownerUserId, lotId, kind: 'OWNERSHIP_DOC', docType, visibility: 'PRIVATE', storageKey: key, originalName: `${docType}.pdf`, mime: 'application/pdf', size: PDF_STUB.length, sha256: 'seed' },
    });
  }
}

/** One asset per (category, registry key) — identity only; an existing one is reused (the seed is idempotent). */
export function upsertAsset(prisma: PrismaClient, category: AssetCategory, registryKey: string) {
  return prisma.asset.upsert({
    where: { category_registryKey: { category, registryKey } },
    create: { category, registryKey },
    update: {},
  });
}

/** The card columns of a seeded lot: each lot carries its own card (S101). */
export function lotCard(c: { category: AssetCategory; city: string; addressFull?: string; addressPublic?: string; attrs: Prisma.InputJsonObject }) {
  return { category: c.category, city: c.city, addressFull: c.addressFull ?? '', addressPublic: c.addressPublic ?? '', attrs: c.attrs };
}

/** A seeded flat: its asset (the registry key of real estate is the cadastral number) and the MVP card for its lot. */
export async function upsertFlat(
  prisma: PrismaClient,
  f: { cadastralNumber: string; city: string; addressFull: string; addressPublic: string; areaM2: string; rooms: number; floor: number; floorsTotal: number },
) {
  const card = lotCard({
    category: 'APARTMENT',
    city: f.city,
    addressFull: f.addressFull,
    addressPublic: f.addressPublic,
    attrs: { cadastralNumber: f.cadastralNumber, areaM2: f.areaM2, rooms: f.rooms, floor: f.floor, floorsTotal: f.floorsTotal },
  });
  return { asset: await upsertAsset(prisma, 'APARTMENT', f.cadastralNumber), card };
}

/** Idempotent demo data for stage 3. */
export async function seedDemoLots(prisma: PrismaClient, ids: Record<string, string>, store?: StoreFn): Promise<void> {
  const now = Date.now();
  const flat = (cadastralNumber: string, city: string, addressPublic: string, rooms: number, areaM2: string, floor: number, floorsTotal: number) =>
    upsertFlat(prisma, { cadastralNumber, city, addressFull: `${city}, ${addressPublic}, д. 10, кв. 15`, addressPublic, areaM2, rooms, floor, floorsTotal });

  // AT23: an active 6-month quarantine and one that already ended.
  const { asset: q1 } = await flat(DEMO_CADASTRAL.quarantined, 'Алматы', 'мкр. Самал-2', 3, '86.40', 7, 12);
  const { asset: q2 } = await flat(DEMO_CADASTRAL.quarantineExpired, 'Астана', 'пр. Мангилик Ел', 1, '41.00', 4, 16);
  if ((await prisma.quarantine.count({ where: { assetId: q1.id } })) === 0) {
    await prisma.quarantine.create({
      data: { assetId: q1.id, registryKey: q1.registryKey, reason: 'Демо: отказ продавца от сделки', startsAt: new Date(now - 30 * 86_400_000), endsAt: new Date(now + 150 * 86_400_000) },
    });
  }
  if ((await prisma.quarantine.count({ where: { assetId: q2.id } })) === 0) {
    await prisma.quarantine.create({
      data: { assetId: q2.id, registryKey: q2.registryKey, reason: 'Демо: карантин истёк', startsAt: new Date(now - 200 * 86_400_000), endsAt: new Date(now - 86_400_000), status: 'EXPIRED' },
    });
  }

  // A flat from the demo seller waiting for moderation (the «Готово» flow of stage 3 starts here).
  const { asset: a, card } = await flat(DEMO_CADASTRAL.moderation, 'Алматы', 'Бостандыкский р-н, ул. Тимирязева', 2, '54.50', 5, 9);
  if ((await prisma.lot.count({ where: { assetId: a.id } })) > 0 || !ids.seller) return;
  const lot = await prisma.lot.create({
    data: {
      assetId: a.id,
      ...card,
      sellerUserId: ids.seller,
      status: 'SUBMITTED',
      proposedBaseTenge: 30_000_000n,
      submittedAt: new Date(now - 2 * 3_600_000),
      sourceLang: 'ru',
      visibleFields: publicFieldKeys('APARTMENT'),
      translations: {
        create: [
          {
            lang: 'ru',
            source: true,
            title: '2-комнатная квартира у ботанического сада',
            description: 'Светлая квартира 54,5 м² на 5 этаже 9-этажного дома. Ремонт 2024 года, кухня-гостиная, застеклённый балкон, подземный паркинг рядом.',
          },
        ],
      },
    },
  });
  await seedPaidListingFee(prisma, { lotId: lot.id, sellerId: ids.seller, category: 'APARTMENT', tag: 'moderation', paidAt: new Date(now - 3 * 3_600_000) });
  if (!store) return;
  await seedLotPhotos(prisma, lot.id, ids.seller, store);
  await seedLotDocs(prisma, lot.id, ids.seller, store, ['title_doc', 'encumbrance_cert']);
}
