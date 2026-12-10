import type { PrismaClient } from '@prisma/client';
import { DEFAULT_PRICING, depositFor, depositInPostings, publicFieldKeys, startPrice } from '@jso/shared';
import { quorumPolicyOf, seedRules } from './rules';
import { postEntry } from '../modules/ledger/ledger.core';
import { DEMO_CADASTRAL, seedLotDocs, seedLotPhotos, upsertFlat, type StoreFn } from './demo-lots';
import { seedPaidListingFee } from './demo-fees';

const TEXT = {
  ru: ['3-комнатная квартира в Самал-2', 'Просторная квартира 86 м² на 7 этаже. Два санузла, вид на горы, охраняемый двор, рядом школа и парк.'],
  kk: ['Самал-2 ықшам ауданындағы 3 бөлмелі пәтер', '7-қабаттағы 86 м² кең пәтер. Екі санторап, тауға қараған терезелер, күзетілетін аула, мектеп пен саябақ жанында.'],
  en: ['3-room flat in Samal-2', 'Spacious 86 m² flat on the 7th floor. Two bathrooms, mountain view, guarded yard, a school and a park nearby.'],
  'zh-Hans': ['萨马尔-2区三居室', '7楼86平方米宽敞住宅。两个卫生间，可观山景，小区有安保，附近有学校和公园。'],
} as const;

/**
 * Demo data for stage 4 (docs/05): a published flat with base 30 000 000 ₸ and three buyers already admitted
 * (their deposits are real ledger entries, frozen under their participations). Buyer 4 pays by himself.
 */
export async function seedDemoWallet(prisma: PrismaClient, ids: Record<string, string>, store?: StoreFn): Promise<void> {
  if (!ids.seller || !ids.buyer1) return;
  const { asset, card } = await upsertFlat(prisma, {
    cadastralNumber: DEMO_CADASTRAL.published,
    city: 'Алматы',
    addressFull: 'Алматы, мкр. Самал-2, д. 33, кв. 48',
    addressPublic: 'Медеуский р-н, мкр. Самал-2',
    areaM2: '86.00',
    rooms: 3,
    floor: 7,
    floorsTotal: 12,
  });
  if ((await prisma.lot.count({ where: { assetId: asset.id } })) > 0) return;

  const now = Date.now();
  const base = 30_000_000n;
  const rules = await seedRules(prisma);
  const start = startPrice(base, DEFAULT_PRICING);
  const dep = depositFor('APARTMENT', start, rules.pricing);
  const startsAt = new Date(now + 24 * 3_600_000);
  const lot = await prisma.lot.create({
    data: {
      assetId: asset.id,
      ...card,
      sellerUserId: ids.seller,
      status: 'PUBLISHED',
      proposedBaseTenge: base,
      approvedBaseTenge: base,
      startPriceTenge: start,
      depositTiyn: dep,
      feePercentBp: DEFAULT_PRICING.feeBp,
      submittedAt: new Date(now - 6 * 3_600_000),
      publishedAt: new Date(now - 3_600_000),
      sourceLang: 'ru',
      visibleFields: publicFieldKeys('APARTMENT'),
      moderationChecklistJson: {},
      translations: {
        create: (Object.keys(TEXT) as Array<keyof typeof TEXT>).map((lang) => ({ lang, source: lang === 'ru', title: TEXT[lang][0], description: TEXT[lang][1] })),
      },
    },
  });
  // Production defaults (docs/01 §2): applications stop 12 h before the session, quorum 5. The descent is switched on
  // by the full demo seed (seedDemoDutch); integration tests that need the MVP flow reschedule the auction themselves.
  const auction = await prisma.auction.create({
    data: {
      lotId: lot.id,
      status: 'SCHEDULED',
      startsAt,
      firstBidDeadlineAt: new Date(startsAt.getTime() + 30 * 60_000),
      admissionClosesAt: new Date(startsAt.getTime() - rules.auction.admissionStopHours * 3_600_000),
      quorumMin: rules.auction.quorumMin,
      ...quorumPolicyOf(rules.auction),
      basePriceTenge: base,
      startPriceBp: DEFAULT_PRICING.startPriceBp,
      startPriceTenge: start,
      rulesVersion: 0,
    },
  });
  await seedPaidListingFee(prisma, { lotId: lot.id, sellerId: ids.seller, category: 'APARTMENT', tag: 'published', paidAt: new Date(now - 7 * 3_600_000) });
  if (store) {
    await seedLotPhotos(prisma, lot.id, ids.seller, store, ['#7a4fa3', '#2b7a8c', '#b5732f']);
    await seedLotDocs(prisma, lot.id, ids.seller, store, ['title_doc', 'encumbrance_cert']);
  }
  await admitDemoBuyers(prisma, ids, { auctionId: auction.id, depositTiyn: dep, buyers: ['buyer1', 'buyer2', 'buyer3'], tag: '', now });
}

/**
 * Admits demo buyers to a seeded auction: a paid simulator payment, the deposit frozen through a real ledger entry,
 * consents and the audit record, exactly as after a real payment. `tag` keeps payment ids unique per lot.
 */
export async function admitDemoBuyers(
  prisma: PrismaClient,
  ids: Record<string, string>,
  o: { auctionId: string; depositTiyn: bigint; buyers: readonly string[]; tag: string; now: number; firstPseudonymNo?: number },
): Promise<void> {
  const { auctionId, now } = o;
  const dep = o.depositTiyn;
  const auction = { id: auctionId };
  const version = async (type: string) =>
    (await prisma.legalDocument.findFirst({ where: { type }, orderBy: { version: 'desc' }, select: { version: true } }))?.version ?? 1;
  const depositTermsVersion = await version('DEPOSIT_TERMS');
  const publicOfferVersion = await version('PUBLIC_OFFER');

  const firstNo = o.firstPseudonymNo ?? 1;
  for (const [i, key] of o.buyers.entries()) {
    const userId = ids[key];
    if (!userId) continue;
    const pseudonymNo = firstNo + i;
    await prisma.$transaction(async (db) => {
      const part = await db.participation.create({
        data: {
          auctionId: auction.id,
          userId,
          status: 'ADMITTED',
          rulesAcceptedVersion: 0,
          depositTermsVersion,
          publicOfferVersion,
          depositTiyn: dep,
          pseudonymNo,
          admittedAt: new Date(now - Math.max(1, 60 - pseudonymNo * 10) * 60_000),
        },
      });
      const providerPaymentId = `sim_pay_seed_${o.tag ? `${o.tag}_` : ''}${key}`;
      const pay = await db.payment.create({
        data: { userId, participationId: part.id, provider: 'simulator', providerPaymentId, amountTiyn: dep, paidTiyn: dep, status: 'PAID', rawStatus: 'seed', paidAt: part.admittedAt },
      });
      await db.participation.update({ where: { id: part.id }, data: { depositPaymentId: pay.id } });
      // The simulator's own record, so that a refund of this deposit works like any other.
      await db.demoPspOperation.create({ data: { id: providerPaymentId, kind: 'PAYMENT', orderId: pay.id, amountTiyn: dep, description: 'Демо: аванс', status: 'PAID' } });
      await postEntry(db, {
        type: 'DEPOSIT_IN',
        refType: 'participation',
        refId: part.id,
        idempotencyKey: `deposit-in:${pay.id}`,
        createdBy: userId,
        memo: 'Демо-данные',
        postings: depositInPostings(userId, part.id, dep),
      });
      await db.consent.createMany({
        data: [
          { userId, documentType: 'DEPOSIT_TERMS', version: depositTermsVersion, lang: 'ru' },
          { userId, documentType: 'PUBLIC_OFFER', version: publicOfferVersion, lang: 'ru' },
        ],
      });
      await db.auditEvent.create({
        data: { actorUserId: userId, action: 'PARTICIPATION_ADMITTED', targetType: 'participation', targetId: part.id, dataJson: { auctionId: auction.id, paymentId: pay.id, pseudonymNo, basis: 'DEPOSIT_PAID', seed: true } },
      });
    });
  }
}
