import type { PrismaClient } from '@prisma/client';
import {
  DEFAULT_LISTING_FEE,
  DEFAULT_PRICING,
  completionPostings,
  dealFee,
  depositFor,
  depositInPostings,
  depositToSellerPostings,
  listingFeeAmountTiyn,
  maskRequisite,
  publicFieldKeys,
  settleFee,
  startPrice,
} from '@jso/shared';
import { postEntry } from '../modules/ledger/ledger.core';
import type { CryptoService } from '../common/crypto/crypto.service';
import { DEMO_CADASTRAL, seedLotDocs, seedLotPhotos, upsertFlat, type StoreFn } from './demo-lots';
import { seedPaidListingFee } from './demo-fees';
import { seedRules } from './rules';

/** Fictional account with a valid IBAN checksum. */
const DEMO_IBAN = 'KZ86125KZT5004100100';

const TEXT = {
  ru: ['1-комнатная квартира на Левом берегу', 'Квартира 41 м² на 9 этаже. Продана на торгах: пример завершённой сделки.'],
  kk: ['Сол жағалаудағы 1 бөлмелі пәтер', '9-қабаттағы 41 м² пәтер. Саудада сатылды: аяқталған мәміле мысалы.'],
  en: ['1-room flat on the Left Bank', '41 m² flat on the 9th floor. Sold at the auction: an example of a completed deal.'],
  'zh-Hans': ['左岸一居室', '9楼41平方米住宅。已通过拍卖售出：已完成交易示例。'],
} as const;

/**
 * A finished sale to look at (docs/05): one bid at the start price, the seller agreed, the notary step, both
 * confirmations and the final check. The money went through the same ledger entries as a real deal.
 */
export async function seedDemoDeal(prisma: PrismaClient, ids: Record<string, string>, crypto: CryptoService, store?: StoreFn): Promise<void> {
  const sellerId = ids.sellerOrg;
  const buyerId = ids.foreigner;
  const adminId = ids.admin1;
  if (!sellerId || !buyerId || !adminId) return;
  const { asset, card } = await upsertFlat(prisma, {
    cadastralNumber: DEMO_CADASTRAL.sold,
    city: 'Астана',
    addressFull: 'Астана, ул. Сыганак, д. 14, кв. 92',
    addressPublic: 'Есильский р-н, ул. Сыганак',
    areaM2: '41.00',
    rooms: 1,
    floor: 9,
    floorsTotal: 16,
  });
  if ((await prisma.lot.count({ where: { assetId: asset.id } })) > 0) return;

  const day = 86_400_000;
  const now = Date.now();
  const at = (daysAgo: number, minutes = 0) => new Date(now - daysAgo * day + minutes * 60_000);
  const base = 25_000_000n;
  const price = startPrice(base, DEFAULT_PRICING);
  const dep = depositFor('APARTMENT', price, (await seedRules(prisma)).pricing);
  const feeBp = DEFAULT_PRICING.feeBp;
  const fee = dealFee(price, feeBp);
  // The seller paid the 500 000 ₸ entry fee before moderation; it covers most of the fee (docs/08 §2.3).
  const listingTiyn = listingFeeAmountTiyn('APARTMENT', DEFAULT_LISTING_FEE);
  const settled = settleFee(dep, fee, listingTiyn);
  const version = async (type: string) =>
    (await prisma.legalDocument.findFirst({ where: { type }, orderBy: { version: 'desc' }, select: { version: true } }))?.version ?? 1;
  const depositTermsVersion = await version('DEPOSIT_TERMS');
  const publicOfferVersion = await version('PUBLIC_OFFER');

  const lotId = await prisma.$transaction(async (db) => {
    const lot = await db.lot.create({
      data: {
        assetId: asset.id,
        ...card,
        sellerUserId: sellerId,
        status: 'CLOSED',
        proposedBaseTenge: base,
        approvedBaseTenge: base,
        startPriceTenge: price,
        depositTiyn: dep,
        feePercentBp: feeBp,
        submittedAt: at(12),
        publishedAt: at(11),
        closedAt: at(1),
        sourceLang: 'ru',
        visibleFields: publicFieldKeys('APARTMENT'),
        moderationChecklistJson: {},
        translations: {
          create: (Object.keys(TEXT) as Array<keyof typeof TEXT>).map((lang) => ({ lang, source: lang === 'ru', title: TEXT[lang][0], description: TEXT[lang][1] })),
        },
      },
    });
    const listing = await seedPaidListingFee(db, { lotId: lot.id, sellerId, category: 'APARTMENT', tag: 'sold', paidAt: at(12, -30) });
    const startsAt = at(8);
    const bidAt = at(8, 2);
    const endsAt = new Date(bidAt.getTime() + 50_000);
    const auction = await db.auction.create({
      data: {
        lotId: lot.id,
        status: 'FINISHED',
        startsAt,
        startedAt: startsAt,
        firstBidDeadlineAt: new Date(startsAt.getTime() + 30 * 60_000),
        endsAt,
        finishedAt: endsAt,
        // Held without the descent (as before stage 11): applications stopped at the start, one admitted buyer.
        basePriceTenge: base,
        startPriceBp: DEFAULT_PRICING.startPriceBp,
        admissionClosesAt: startsAt,
        quorumMin: 1,
        admittedAtClose: 1,
        startPriceTenge: price,
        currentPriceTenge: price,
        bidsCount: 1,
        version: 2,
        rulesVersion: 0,
      },
    });
    const part = await db.participation.create({
      data: { auctionId: auction.id, userId: buyerId, status: 'APPLIED_TO_DEAL', rulesAcceptedVersion: 0, depositTermsVersion, publicOfferVersion, depositTiyn: dep, pseudonymNo: 1, admittedAt: at(9) },
    });
    const providerPaymentId = 'sim_pay_seed_sold';
    const pay = await db.payment.create({
      data: { userId: buyerId, participationId: part.id, provider: 'simulator', providerPaymentId, amountTiyn: dep, paidTiyn: dep, status: 'PAID', rawStatus: 'seed', paidAt: part.admittedAt },
    });
    await db.participation.update({ where: { id: part.id }, data: { depositPaymentId: pay.id } });
    await db.demoPspOperation.create({ data: { id: providerPaymentId, kind: 'PAYMENT', orderId: pay.id, amountTiyn: dep, description: 'Демо: аванс', status: 'PAID' } });
    await db.bid.create({ data: { auctionId: auction.id, participationId: part.id, seq: 1, amountTenge: price, acceptedAt: bidAt, endsAt, idempotencyKey: 'seed-sold-bid-1', auctionVersion: 1 } });
    await db.auction.update({ where: { id: auction.id }, data: { leaderParticipationId: part.id, winnerParticipationId: part.id } });

    const agreedAt = at(8, 90);
    const signedAt = at(3);
    const doneAt = at(1);
    const deal = await db.deal.create({
      data: {
        auctionId: auction.id,
        lotId: lot.id,
        buyerParticipationId: part.id,
        buyerUserId: buyerId,
        sellerUserId: sellerId,
        priceTenge: price,
        status: 'COMPLETED',
        sellerDeadlineAt: new Date(endsAt.getTime() + day),
        sellerBanAt: new Date(endsAt.getTime() + 3 * day),
        sellerRespondedAt: agreedAt,
        sellerRespondedBy: sellerId,
        depositTiyn: dep,
        notaryDeadlineAt: new Date(agreedAt.getTime() + 5 * day),
        notaryMeetingJson: { at: signedAt.toISOString(), notary: 'Нотариус Демо Д. Д.', address: 'Астана, пр. Кабанбай батыра, 11', note: '' },
        notarySignedAt: signedAt,
        notarySignedBy: adminId,
        sellerConfirmedAt: at(2),
        buyerConfirmedAt: at(2, 30),
        adminReviewedBy: adminId,
        adminReviewedAt: doneAt,
        adminReviewNote: 'Демо-данные',
        feeBp,
        feeTiyn: fee,
        feeDebtTiyn: settled.sellerDebt,
        listingFeeAppliedTiyn: settled.feeFromListing,
        listingFeeReturnedTiyn: settled.listingReturned,
        closedReason: 'COMPLETED',
        closedAt: doneAt,
        createdAt: endsAt,
      },
    });
    const memo = 'Демо-данные';
    await postEntry(db, { type: 'DEPOSIT_IN', refType: 'participation', refId: part.id, idempotencyKey: `deposit-in:${pay.id}`, createdBy: buyerId, memo, postings: depositInPostings(buyerId, part.id, dep) });
    await postEntry(db, {
      type: 'DEPOSIT_TO_SELLER',
      refType: 'deal',
      refId: deal.id,
      idempotencyKey: `deal-deposit:${deal.id}`,
      createdBy: sellerId,
      memo,
      postings: depositToSellerPostings(buyerId, part.id, sellerId, deal.id, dep),
    });
    const charged = await postEntry(db, {
      type: 'FEE_CHARGE',
      refType: 'deal',
      refId: deal.id,
      idempotencyKey: `deal-complete:${deal.id}`,
      createdBy: adminId,
      memo,
      postings: completionPostings(sellerId, deal.id, dep, fee, { feeId: listing.feeId, amountTiyn: listing.amountTiyn }),
    });
    await db.listingFee.update({
      where: { id: listing.feeId },
      data: { status: 'APPLIED', settledAt: doneAt, settleReason: 'DEAL_COMPLETED', journalEntryId: charged.entryId, dealId: deal.id },
    });
    await db.consent.createMany({
      data: [
        { userId: buyerId, documentType: 'DEPOSIT_TERMS', version: depositTermsVersion, lang: 'ru' },
        { userId: buyerId, documentType: 'PUBLIC_OFFER', version: publicOfferVersion, lang: 'ru' },
      ],
    });
    const event = (action: string, actorUserId: string, when: Date) => ({ actorUserId, action, targetType: 'deal', targetId: deal.id, at: when, dataJson: { seed: true } });
    await db.auditEvent.createMany({
      data: [
        event('DEAL_SELLER_AGREED', sellerId, agreedAt),
        event('DEAL_MEETING_SET', adminId, at(7)),
        event('DEAL_NOTARY_SIGNED', adminId, signedAt),
        event('DEAL_COMPLETION_CONFIRMED', sellerId, at(2)),
        event('DEAL_COMPLETION_CONFIRMED', buyerId, at(2, 30)),
        event('DEAL_COMPLETED', adminId, doneAt),
      ],
    });
    // The seller's payout requisites are older than the 24-hour cooldown, so «Вывести деньги» works at once.
    const seller = await db.user.findUniqueOrThrow({ where: { id: sellerId }, include: { person: { select: { fullName: true } } } });
    await db.payoutRequisite.create({
      data: {
        userId: sellerId,
        type: 'IBAN',
        masked: maskRequisite('IBAN', DEMO_IBAN),
        valueEnc: crypto.encrypt(DEMO_IBAN),
        holderName: seller.person?.fullName ?? '',
        verifiedAt: at(10),
        createdAt: at(10),
      },
    });
    return lot.id;
  });
  if (store) {
    await seedLotPhotos(prisma, lotId, sellerId, store, ['#4f7fa3', '#8c6a2b', '#2f8f6f']);
    await seedLotDocs(prisma, lotId, sellerId, store, ['title_doc', 'encumbrance_cert']);
  }
}
