import type { Prisma, PrismaClient } from '@prisma/client';
import sharp from 'sharp';
import { publicFieldKeys, type AssetCategory } from '@jso/shared';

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

async function photo(color: string, label: string): Promise<{ body: Buffer; preview: Buffer }> {
  label = label.replace(/[<>&"]/g, '');
  const svg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="100%" height="100%" fill="${color}"/>` +
      `<rect x="420" y="300" width="360" height="260" fill="#ffffff" opacity="0.85"/><polygon points="400,310 600,170 800,310" fill="#ffffff" opacity="0.85"/>` +
      `<text x="600" y="700" font-size="56" text-anchor="middle" fill="#ffffff" font-family="sans-serif">${label}</text></svg>`,
  );
  const body = await sharp(svg).jpeg({ quality: 80 }).toBuffer();
  const preview = await sharp(body).resize(480).webp().toBuffer();
  return { body, preview };
}

/** Three generated placeholder photos for a seeded lot, signed with the asset kind («Автомобиль · фото 1»). */
export async function seedLotPhotos(
  prisma: PrismaClient,
  lotId: string,
  ownerUserId: string,
  store: StoreFn,
  colors = ['#2f6fb5', '#3b8a6e', '#a0673a'],
  label = 'Фото',
): Promise<void> {
  for (const [i, c] of colors.entries()) {
    const p = await photo(c, label === 'Фото' ? `Фото ${i + 1}` : `${label} · фото ${i + 1}`);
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
  if (!store) return;
  await seedLotPhotos(prisma, lot.id, ids.seller, store);
  await seedLotDocs(prisma, lot.id, ids.seller, store, ['title_doc', 'encumbrance_cert']);
}
