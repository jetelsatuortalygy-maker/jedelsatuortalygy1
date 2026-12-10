import type { Prisma, PrismaClient } from '@prisma/client';
import {
  DEFAULT_AUCTION_SETTINGS,
  DEFAULT_DEADLINES,
  DEFAULT_PRICING,
  assetAttrsSchema,
  assetRegistryKey,
  companyInfoSchema,
  depositFor,
  depositInPostings,
  depositToSellerPostings,
  notaryDeadline,
  notaryInfoSchema,
  postponedSchedule,
  publicFieldKeys,
  startPrice,
  type AssetCategory,
  type AuctionStatus,
  type Lang,
} from '@jso/shared';
import { postEntry } from '../modules/ledger/ledger.core';
import { sellerSubject } from '../modules/sanctions/subjects';
import { seedAssetList, type DemoAsset } from './demo-assets';
import { lotCard, seedLotDocs, seedLotPhotos, upsertAsset, type StoreFn } from './demo-lots';
import { seedPaidListingFee } from './demo-fees';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The «до ТОО» rules (docs/09 §3): fixed advance, postponement without a quorum. Used even on an MVP-rules database. */
const PRE_TOO_RULES = { pricing: DEFAULT_PRICING, auction: DEFAULT_AUCTION_SETTINGS };

/** Titles of the stage-16 demo lots (e2e and the operator guide refer to them). */
export const PRE_TOO_DEMO = {
  stop: 'Склад 1 200 м² в Алматы',
  moved: 'Магазин 95 м² в Астане',
  car: 'Kia Rio 2019',
  debt: '2-комнатная квартира в Астане',
} as const;

const DEMO_LOTS: DemoAsset[] = [
  {
    // Applications stop in about 2 hours with 4 admitted of 5: «закрыть приём заявок сейчас» shows the postponement.
    tag: 'pt-stop',
    category: 'COMMERCIAL',
    sellerKey: 'seller',
    city: 'Алматы',
    addressPublic: 'Алатауский р-н, ул. Северное кольцо',
    addressFull: 'Алматы, ул. Северное кольцо, д. 9/3',
    attrs: {
      cadastralNumber: '20:318:061:404',
      purpose: 'WAREHOUSE',
      areaM2: '1200.00',
      floor: 1,
      floorsTotal: 1,
      hasTenants: false,
    },
    baseTenge: 120_000_000n,
    status: 'PUBLISHED',
    startsInHours: DEFAULT_AUCTION_SETTINGS.admissionStopHours + 2,
    dutchInHours: -20,
    buyers: ['buyer2', 'buyer3', 'buyer5', 'buyer7'],
    docs: ['title_doc', 'encumbrance_cert'],
    photos: { colors: ['#5c6b73', '#9db4c0', '#253237'], label: 'Склад' },
    texts: {
      ru: [
        PRE_TOO_DEMO.stop,
        'Тёплый склад класса B: высота 9 м, две рампы, площадка для фур, охрана. Свободен, можно заезжать сразу после сделки.',
      ],
      kk: [
        'Алматыдағы 1 200 м² қойма',
        'B класты жылы қойма: биіктігі 9 м, екі рампа, фураларға алаң, күзет. Бос, мәміледен кейін бірден кіруге болады.',
      ],
      en: [
        '1,200 m² warehouse in Almaty',
        'A heated class B warehouse: 9 m ceilings, two ramps, a truck yard, security. Vacant: move in right after the deal.',
      ],
      'zh-Hans': [
        '阿拉木图1,200平方米仓库',
        'B级保温仓库：层高9米，两个装卸平台，货车场地，有安保。空置，交易后即可入驻。',
      ],
    },
  },
  {
    // Already postponed once for want of a quorum: the banner, the held price and «Выйти и вернуть аванс».
    tag: 'pt-moved',
    category: 'COMMERCIAL',
    sellerKey: 'seller',
    city: 'Астана',
    addressPublic: 'Есильский р-н, пр. Туран',
    addressFull: 'Астана, пр. Туран, д. 37, н.п. 2',
    attrs: {
      cadastralNumber: '21:320:044:118',
      purpose: 'RETAIL',
      areaM2: '95.00',
      floor: 1,
      floorsTotal: 9,
      hasTenants: false,
    },
    baseTenge: 48_000_000n,
    status: 'PUBLISHED',
    // Applications closed an hour ago (startsAt − 12 h); the seed moves the auction by 7 days below.
    startsInHours: DEFAULT_AUCTION_SETTINGS.admissionStopHours - 1,
    dutchInHours: -40,
    buyers: ['buyer6', 'buyer7'],
    docs: ['title_doc', 'encumbrance_cert'],
    photos: { colors: ['#b56576', '#e56b6f', '#355070'], label: 'Магазин' },
    texts: {
      ru: [
        PRE_TOO_DEMO.moved,
        'Помещение на первом этаже жилого комплекса, отдельный вход с улицы, витринные окна, высокий пешеходный поток.',
      ],
      kk: [
        'Астанадағы 95 м² дүкен',
        'Тұрғын үй кешенінің бірінші қабатындағы үй-жай, көшеден жеке кіреберіс, витрина терезелері, жаяу жүргіншілер ағыны жоғары.',
      ],
      en: [
        '95 m² shop in Astana',
        'Ground-floor premises in a residential complex: own street entrance, shop windows, heavy foot traffic.',
      ],
      'zh-Hans': ['阿斯塔纳95平方米商铺', '住宅区一楼商铺，临街独立入口，橱窗，人流量大。'],
    },
  },
];

/**
 * Stage 16 demo (docs/05, guide stage 16 §8): two lots for the postponement, two deals at the notary (the seller's
 * settlement with a payout and with a debt) and the company and notary marked «Демо». Always on the «до ТОО» rules,
 * whatever the stored settings say. Idempotent.
 */
export async function seedDemoPreToo(
  prisma: PrismaClient,
  ids: Record<string, string>,
  store?: StoreFn,
): Promise<void> {
  await seedAssetList(prisma, ids, DEMO_LOTS, store, PRE_TOO_RULES);
  await postponeOnce(prisma, ids, '21:320:044:118');
  await seedNotaryDeal(prisma, ids, store, {
    tag: 'pt-car',
    category: 'VEHICLE',
    sellerKey: 'seller',
    buyerKey: 'buyer6',
    city: 'Шымкент',
    addressPublic: 'Енбекшинский р-н',
    attrs: {
      vin: 'Z94C251BBKR123456',
      plateNumber: '456KIA17',
      make: 'Kia',
      model: 'Rio',
      year: 2019,
      mileageKm: 98000,
      fuel: 'PETROL',
      transmission: 'AUTO',
      engineVolumeL: '1.6',
      bodyType: 'SEDAN',
      color: 'Серый',
      customsCleared: true,
    },
    baseTenge: 3_800_000n,
    docs: ['vehicle_registration', 'no_pledge_cert'],
    photos: { colors: ['#6c757d', '#adb5bd', '#343a40'], label: 'Автомобиль' },
    texts: {
      ru: [
        PRE_TOO_DEMO.car,
        'Седан 1.6 АКПП, пробег 98 000 км, второй владелец, сервисная книжка. Продан на торгах, сделка у нотариуса.',
      ],
      kk: [
        'Kia Rio 2019',
        '1.6 седан, автомат, жүрісі 98 000 км, екінші иесі, сервистік кітапша. Саудада сатылды, мәміле нотариуста.',
      ],
      en: [
        'Kia Rio 2019',
        '1.6 sedan, automatic, 98,000 km, second owner, service book. Sold at the auction, the deal is at the notary.',
      ],
      'zh-Hans': [
        '2019款起亚Rio',
        '1.6升自动挡轿车，行驶98,000公里，二手车主，有保养记录。已拍卖成交，正在公证。',
      ],
    },
  });
  await seedNotaryDeal(prisma, ids, store, {
    tag: 'pt-debt',
    category: 'APARTMENT',
    sellerKey: 'seller',
    buyerKey: 'buyer3',
    city: 'Астана',
    addressPublic: 'Алматинский р-н, ул. Жубанова',
    addressFull: 'Астана, ул. Жубанова, д. 6, кв. 31',
    attrs: { cadastralNumber: '21:319:077:031', areaM2: '64.00', rooms: 2, floor: 5, floorsTotal: 10 },
    baseTenge: 40_000_000n,
    docs: ['title_doc', 'encumbrance_cert'],
    photos: { colors: ['#2a9d8f', '#e9c46a', '#264653'], label: 'Фото' },
    texts: {
      ru: [
        PRE_TOO_DEMO.debt,
        'Квартира 64 м² на 5 этаже, ремонт 2022 года. Продана на торгах: комиссия больше взноса и аванса, разницу продавец платит у нотариуса.',
      ],
      kk: [
        'Астанадағы 2 бөлмелі пәтер',
        '5-қабаттағы 64 м² пәтер, 2022 жылғы жөндеу. Саудада сатылды: комиссия жарна мен аванстан көп, айырманы сатушы нотариуста төлейді.',
      ],
      en: [
        '2-room flat in Astana',
        '64 m² flat on the 5th floor, renovated in 2022. Sold at the auction: the fee is above the deposit and the advance, the seller pays the rest at the notary.',
      ],
      'zh-Hans': [
        '阿斯塔纳两居室',
        '5楼64平方米住宅，2022年装修。已拍卖成交：佣金高于保证金与预付款，差额由卖方在公证处支付。',
      ],
    },
  });
  await seedDemoCompany(prisma);
}

/**
 * One postponement for want of a quorum, exactly as the engine makes it at the stop of applications (docs/09 §3.7):
 * the descent freezes at the level of the stop, the dates move by 7 days, the admitted stay.
 */
async function postponeOnce(
  prisma: PrismaClient,
  ids: Record<string, string>,
  cadastralNumber: string,
): Promise<void> {
  const sellerUserId = ids.seller;
  if (!sellerUserId) return;
  const subject = await sellerSubject(prisma, { sellerUserId, sellerOrgId: null });
  const key = assetRegistryKey('COMMERCIAL', { cadastralNumber }, subject.hash);
  const asset = await prisma.asset.findFirst({ where: { category: 'COMMERCIAL', registryKey: key } });
  const lot = asset
    ? await prisma.lot.findFirst({
        where: { assetId: asset.id, status: 'PUBLISHED' },
        include: { auction: true },
      })
    : null;
  const a = lot?.auction;
  if (!a || a.status !== 'DUTCH' || a.originalStartsAt || a.bidsCount > 0) return;
  // Moved at the moment of the stop (an hour ago): the new stop is 7 days after the old one.
  const at = a.admissionClosesAt;
  const r = postponedSchedule(
    { ...a, status: a.status as AuctionStatus },
    { days: a.postponeDays ?? DEFAULT_AUCTION_SETTINGS.postponeDays },
    at,
  );
  if (!r.ok) return;
  const p = r.plan;
  const admitted = await prisma.participation.count({ where: { auctionId: a.id, status: 'ADMITTED' } });
  await prisma.$transaction(async (db) => {
    await db.auction.update({
      where: { id: a.id },
      data: {
        status: p.status,
        startsAt: p.startsAt,
        firstBidDeadlineAt: p.firstBidDeadlineAt,
        admissionClosesAt: p.admissionClosesAt,
        dutchStartsAt: p.dutchStartsAt,
        dutchFrozenAt: p.dutchFrozenAt,
        dutchFrozenLevel: p.dutchFrozenLevel,
        originalStartsAt: a.startsAt,
        postponedCount: 1,
        version: { increment: 1 },
      },
    });
    await db.auctionPostponement.create({
      data: {
        auctionId: a.id,
        no: 1,
        reason: 'NO_QUORUM',
        fromStartsAt: a.startsAt,
        toStartsAt: p.startsAt,
        fromAdmissionClosesAt: a.admissionClosesAt,
        toAdmissionClosesAt: p.admissionClosesAt,
        admitted,
        quorumMin: a.quorumMin,
        createdAt: at,
      },
    });
    await db.auditEvent.create({
      data: {
        action: 'AUCTION_POSTPONED',
        targetType: 'auction',
        targetId: a.id,
        at,
        dataJson: {
          lotId: a.lotId,
          reason: 'NO_QUORUM',
          no: 1,
          admitted,
          quorumMin: a.quorumMin,
          toStartsAt: p.startsAt.toISOString(),
          frozenLevel: p.dutchFrozenLevel,
          seed: true,
        },
      },
    });
  });
}

interface NotaryDealSpec {
  tag: string;
  category: AssetCategory;
  sellerKey: string;
  buyerKey: string;
  city: string;
  addressPublic?: string;
  addressFull?: string;
  attrs: Record<string, unknown>;
  baseTenge: bigint;
  docs: readonly string[];
  photos: { colors: string[]; label: string };
  texts: Record<Lang, readonly [string, string]>;
}

/**
 * A sale waiting for the notary (status NOTARY_PENDING): one bid at the start price two days ago, the seller agreed,
 * the buyer's advance moved to the seller's locked balance, the guarantee deposit paid. The deal card then shows the
 * seller's settlement (docs/09 §3.5) and the buyer the default notary and the 10-day term.
 */
async function seedNotaryDeal(
  prisma: PrismaClient,
  ids: Record<string, string>,
  store: StoreFn | undefined,
  d: NotaryDealSpec,
): Promise<void> {
  const sellerId = ids[d.sellerKey];
  const buyerId = ids[d.buyerKey];
  if (!sellerId || !buyerId) return;
  const attrs = assetAttrsSchema(d.category).parse(d.attrs);
  const subject = await sellerSubject(prisma, { sellerUserId: sellerId, sellerOrgId: null });
  const asset = await upsertAsset(prisma, d.category, assetRegistryKey(d.category, attrs, subject.hash));
  if ((await prisma.lot.count({ where: { assetId: asset.id } })) > 0) return;

  const now = Date.now();
  const at = (hoursAgo: number) => new Date(now - hoursAgo * HOUR);
  const price = startPrice(d.baseTenge, DEFAULT_PRICING);
  const dep = depositFor(d.category, price, PRE_TOO_RULES.pricing);
  const feeBp = DEFAULT_PRICING.feeBp;
  const version = async (type: string) =>
    (
      await prisma.legalDocument.findFirst({
        where: { type },
        orderBy: { version: 'desc' },
        select: { version: true },
      })
    )?.version ?? 1;
  const depositTermsVersion = await version('DEPOSIT_TERMS');
  const publicOfferVersion = await version('PUBLIC_OFFER');

  const lotId = await prisma.$transaction(async (db) => {
    const lot = await db.lot.create({
      data: {
        assetId: asset.id,
        ...lotCard({
          category: d.category,
          city: d.city,
          addressPublic: d.addressPublic,
          addressFull: d.addressFull,
          attrs: attrs as Prisma.InputJsonObject,
        }),
        sellerUserId: sellerId,
        status: 'CLOSED',
        proposedBaseTenge: d.baseTenge,
        approvedBaseTenge: d.baseTenge,
        startPriceTenge: price,
        depositTiyn: dep,
        feePercentBp: feeBp,
        submittedAt: at(8 * 24),
        publishedAt: at(7 * 24),
        closedAt: at(48),
        sourceLang: 'ru',
        visibleFields: publicFieldKeys(d.category),
        moderationChecklistJson: {},
        translations: {
          create: (Object.keys(d.texts) as Lang[]).map((lang) => ({
            lang,
            source: lang === 'ru',
            title: d.texts[lang][0],
            description: d.texts[lang][1],
          })),
        },
      },
    });
    await seedPaidListingFee(db, {
      lotId: lot.id,
      sellerId,
      category: d.category,
      tag: d.tag,
      paidAt: at(8 * 24 + 1),
    });
    const startsAt = at(49);
    const bidAt = new Date(startsAt.getTime() + 3 * 60_000);
    const endsAt = new Date(bidAt.getTime() + DEFAULT_DEADLINES.bidTimerSeconds * 1000);
    const auction = await db.auction.create({
      data: {
        lotId: lot.id,
        status: 'FINISHED',
        startsAt,
        startedAt: startsAt,
        firstBidDeadlineAt: new Date(startsAt.getTime() + 30 * 60_000),
        endsAt,
        finishedAt: endsAt,
        basePriceTenge: d.baseTenge,
        startPriceBp: DEFAULT_PRICING.startPriceBp,
        admissionClosesAt: at(61),
        quorumMin: 1,
        admittedAtClose: 1,
        noQuorumAction: 'POSTPONE',
        postponeDays: DEFAULT_AUCTION_SETTINGS.postponeDays,
        maxPostpones: DEFAULT_AUCTION_SETTINGS.maxPostpones,
        startPriceTenge: price,
        currentPriceTenge: price,
        bidsCount: 1,
        version: 2,
        rulesVersion: 0,
      },
    });
    const part = await db.participation.create({
      data: {
        auctionId: auction.id,
        userId: buyerId,
        status: 'APPLIED_TO_DEAL',
        rulesAcceptedVersion: 0,
        depositTermsVersion,
        publicOfferVersion,
        depositTiyn: dep,
        pseudonymNo: 1,
        admittedAt: at(72),
      },
    });
    const providerPaymentId = `sim_pay_seed_${d.tag}`;
    const pay = await db.payment.create({
      data: {
        userId: buyerId,
        participationId: part.id,
        provider: 'simulator',
        providerPaymentId,
        amountTiyn: dep,
        paidTiyn: dep,
        status: 'PAID',
        rawStatus: 'seed',
        paidAt: part.admittedAt,
      },
    });
    await db.participation.update({ where: { id: part.id }, data: { depositPaymentId: pay.id } });
    await db.demoPspOperation.create({
      data: {
        id: providerPaymentId,
        kind: 'PAYMENT',
        orderId: pay.id,
        amountTiyn: dep,
        description: 'Демо: аванс',
        status: 'PAID',
      },
    });
    await db.bid.create({
      data: {
        auctionId: auction.id,
        participationId: part.id,
        seq: 1,
        amountTenge: price,
        acceptedAt: bidAt,
        endsAt,
        idempotencyKey: `seed-${d.tag}-bid-1`,
        auctionVersion: 1,
      },
    });
    await db.auction.update({
      where: { id: auction.id },
      data: { leaderParticipationId: part.id, winnerParticipationId: part.id },
    });

    const agreedAt = new Date(endsAt.getTime() + 90 * 60_000);
    const deal = await db.deal.create({
      data: {
        auctionId: auction.id,
        lotId: lot.id,
        buyerParticipationId: part.id,
        buyerUserId: buyerId,
        sellerUserId: sellerId,
        priceTenge: price,
        status: 'NOTARY_PENDING',
        sellerDeadlineAt: new Date(endsAt.getTime() + DAY),
        sellerBanAt: new Date(endsAt.getTime() + 3 * DAY),
        sellerRespondedAt: agreedAt,
        sellerRespondedBy: sellerId,
        depositTiyn: dep,
        notaryDeadlineAt: notaryDeadline(agreedAt, DEFAULT_DEADLINES),
        feeBp,
        createdAt: endsAt,
      },
    });
    const memo = 'Демо-данные';
    await postEntry(db, {
      type: 'DEPOSIT_IN',
      refType: 'participation',
      refId: part.id,
      idempotencyKey: `deposit-in:${pay.id}`,
      createdBy: buyerId,
      memo,
      postings: depositInPostings(buyerId, part.id, dep),
    });
    await postEntry(db, {
      type: 'DEPOSIT_TO_SELLER',
      refType: 'deal',
      refId: deal.id,
      idempotencyKey: `deal-deposit:${deal.id}`,
      createdBy: sellerId,
      memo,
      postings: depositToSellerPostings(buyerId, part.id, sellerId, deal.id, dep),
    });
    await db.consent.createMany({
      data: [
        { userId: buyerId, documentType: 'DEPOSIT_TERMS', version: depositTermsVersion, lang: 'ru' },
        { userId: buyerId, documentType: 'PUBLIC_OFFER', version: publicOfferVersion, lang: 'ru' },
      ],
    });
    await db.auditEvent.create({
      data: {
        actorUserId: sellerId,
        action: 'DEAL_SELLER_AGREED',
        targetType: 'deal',
        targetId: deal.id,
        at: agreedAt,
        dataJson: { seed: true },
      },
    });
    return lot.id;
  });
  if (store) {
    await seedLotPhotos(prisma, lotId, sellerId, store, d.photos.colors, d.photos.label, d.category);
    await seedLotDocs(prisma, lotId, sellerId, store, d.docs);
  }
}

/**
 * The company on the site and the default notary (docs/09 §3.6, §3.8), clearly marked as demo. Written only while the
 * foundation left them empty: what the owner entered in the admin is never overwritten. Production runs only the
 * foundation seed.
 */
async function seedDemoCompany(prisma: PrismaClient): Promise<void> {
  const company = companyInfoSchema.parse({
    name: 'Жедел Сату Орталығы (демо)',
    address: 'Алматы, пр. Примерный, 1 (демо-адрес)',
    phone: '+7 700 000-00-00 (демо)',
    email: 'demo@example.com',
    hours: 'Пн–Пт 9:00–18:00',
    whatsapp: '',
    telegram: '',
    mapUrl: '',
    about: {
      ru: 'Демо-текст. Онлайн-торги недвижимостью, автомобилями и бизнесом в Казахстане: открытая цена, аванс на защищённом счёте, сделка у нотариуса.',
      kk: 'Демо-мәтін. Қазақстандағы жылжымайтын мүлік, автокөлік және бизнес бойынша онлайн-сауда: ашық баға, қорғалған шоттағы аванс, нотариустағы мәміле.',
      en: 'Demo text. Online auctions of property, cars and businesses in Kazakhstan: an open price, the advance on a protected account, the deal at a notary.',
      zh: '演示文本。哈萨克斯坦房产、汽车和企业在线拍卖：公开价格，预付款存于受保护账户，在公证处完成交易。',
    },
    status: {
      ru: 'Демо: ТОО в процессе регистрации',
      kk: 'Демо: ЖШС тіркелу үстінде',
      en: 'Demo: the LLP is being registered',
      zh: '演示：有限责任公司正在注册中',
    },
  });
  const notary = notaryInfoSchema.parse({
    name: 'Нотариус Демо Д. Д. (пример)',
    address: 'Астана, пр. Примерный, 11 (демо-адрес)',
    phone: '+7 700 000-00-11 (демо)',
    hours: 'Пн–Сб 10:00–19:00',
    mapUrl: '',
    note: 'Демо-данные: укажите своего нотариуса в админке, раздел «Реквизиты оператора».',
  });
  for (const [key, value, empty] of [
    ['company', company, (v: Record<string, unknown>) => !v.name],
    ['notary', notary, (v: Record<string, unknown>) => !v.name],
  ] as const) {
    const row = await prisma.operatorSetting.findUnique({ where: { key } });
    const stored = (row?.valueJson ?? {}) as Record<string, unknown>;
    if (row && !empty(stored)) continue;
    const valueJson = value as unknown as Prisma.InputJsonValue;
    await prisma.operatorSetting.upsert({
      where: { key },
      create: { key, valueJson },
      update: { valueJson },
    });
  }
}
