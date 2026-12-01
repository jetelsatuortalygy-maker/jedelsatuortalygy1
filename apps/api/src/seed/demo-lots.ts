import { Prisma, type PrismaClient } from '@prisma/client';
import sharp from 'sharp';

export type StoreFn = (key: string, body: Buffer, visibility: 'PUBLIC' | 'PRIVATE') => Promise<void>;

const PDF_STUB = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

/** Demo cadastral numbers (docs/05): an active quarantine, an expired one, and a flat waiting for moderation. */
export const DEMO_CADASTRAL = {
  quarantined: '20:316:999:001',
  quarantineExpired: '20:316:999:002',
  moderation: '20:316:012:345',
  published: '20:316:777:001',
  sold: '21:320:555:014',
} as const;

async function photo(color: string, label: string): Promise<{ body: Buffer; preview: Buffer }> {
  const svg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="100%" height="100%" fill="${color}"/>` +
      `<rect x="420" y="300" width="360" height="260" fill="#ffffff" opacity="0.85"/><polygon points="400,310 600,170 800,310" fill="#ffffff" opacity="0.85"/>` +
      `<text x="600" y="700" font-size="56" text-anchor="middle" fill="#ffffff" font-family="sans-serif">${label}</text></svg>`,
  );
  const body = await sharp(svg).jpeg({ quality: 80 }).toBuffer();
  const preview = await sharp(body).resize(480).webp().toBuffer();
  return { body, preview };
}

/** Three generated placeholder photos for a seeded lot. */
export async function seedLotPhotos(prisma: PrismaClient, lotId: string, ownerUserId: string, store: StoreFn, colors = ['#2f6fb5', '#3b8a6e', '#a0673a']): Promise<void> {
  for (const [i, c] of colors.entries()) {
    const p = await photo(c, `Фото ${i + 1}`);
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

/** Idempotent demo data for stage 3. */
export async function seedDemoLots(prisma: PrismaClient, ids: Record<string, string>, store?: StoreFn): Promise<void> {
  const now = Date.now();
  const flat = (cadastralNumber: string, city: string, addressPublic: string, rooms: number, area: string, floor: number, floors: number) =>
    prisma.asset.upsert({
      where: { category_cadastralNumber: { category: 'APARTMENT', cadastralNumber } },
      create: { cadastralNumber, city, addressFull: `${city}, ${addressPublic}, д. 10, кв. 15`, addressPublic, areaM2: new Prisma.Decimal(area), rooms, floor, floorsTotal: floors },
      update: {},
    });

  // AT23: an active 6-month quarantine and one that already ended.
  const q1 = await flat(DEMO_CADASTRAL.quarantined, 'Алматы', 'мкр. Самал-2', 3, '86.40', 7, 12);
  const q2 = await flat(DEMO_CADASTRAL.quarantineExpired, 'Астана', 'пр. Мангилик Ел', 1, '41.00', 4, 16);
  if ((await prisma.quarantine.count({ where: { assetId: q1.id } })) === 0) {
    await prisma.quarantine.create({
      data: { assetId: q1.id, cadastralNumber: q1.cadastralNumber, reason: 'Демо: отказ продавца от сделки', startsAt: new Date(now - 30 * 86_400_000), endsAt: new Date(now + 150 * 86_400_000) },
    });
  }
  if ((await prisma.quarantine.count({ where: { assetId: q2.id } })) === 0) {
    await prisma.quarantine.create({
      data: { assetId: q2.id, cadastralNumber: q2.cadastralNumber, reason: 'Демо: карантин истёк', startsAt: new Date(now - 200 * 86_400_000), endsAt: new Date(now - 86_400_000), status: 'EXPIRED' },
    });
  }

  // A flat from the demo seller waiting for moderation (the «Готово» flow of stage 3 starts here).
  const a = await flat(DEMO_CADASTRAL.moderation, 'Алматы', 'Бостандыкский р-н, ул. Тимирязева', 2, '54.50', 5, 9);
  if ((await prisma.lot.count({ where: { assetId: a.id } })) > 0 || !ids.seller) return;
  const lot = await prisma.lot.create({
    data: {
      assetId: a.id,
      sellerUserId: ids.seller,
      status: 'SUBMITTED',
      proposedBaseTenge: 30_000_000n,
      submittedAt: new Date(now - 2 * 3_600_000),
      sourceLang: 'ru',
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
  const docKey = `ownership_doc/seed-${lot.id}.pdf`;
  await store(docKey, PDF_STUB, 'PRIVATE');
  await prisma.file.create({
    data: { ownerUserId: ids.seller, lotId: lot.id, kind: 'OWNERSHIP_DOC', visibility: 'PRIVATE', storageKey: docKey, originalName: 'pravo-sobstvennosti.pdf', mime: 'application/pdf', size: PDF_STUB.length, sha256: 'seed' },
  });
}
