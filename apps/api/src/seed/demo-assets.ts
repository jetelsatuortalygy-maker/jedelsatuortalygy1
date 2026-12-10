import type { Prisma, PrismaClient } from '@prisma/client';
import {
  DEFAULT_PRICING,
  assetAttrsSchema,
  assetRegistryKey,
  depositFor,
  lotChecklist,
  publicFieldKeys,
  startPrice,
  type AssetCategory,
  type Lang,
  type SaleBasis,
} from '@jso/shared';
import { assetChecklistDefaults } from '@jso/i18n';
import { sellerSubject } from '../modules/sanctions/subjects';
import { admitDemoBuyers } from './demo-wallet';
import { lotCard, seedLotDocs, seedLotPhotos, upsertAsset, type StoreFn } from './demo-lots';
import { seedPaidListingFee } from './demo-fees';
import { quorumPolicyOf, seedRules } from './rules';

type Texts = Record<Lang, readonly [title: string, description: string]>;

export interface DemoAsset {
  /** Short tag for payment ids and photo names. */
  tag: string;
  category: AssetCategory;
  sellerKey: string;
  /** List on behalf of the seller's company (ТОО «Демо Недвижимость»). */
  asCompany?: boolean;
  /** Stage 12: list on behalf of the seller's bank (АО «Демо Банк»): no entry fee (WAIVED, reason BANK). */
  asBank?: boolean;
  saleBasis?: SaleBasis;
  city: string;
  addressPublic?: string;
  addressFull?: string;
  attrs: Record<string, unknown>;
  baseTenge: bigint;
  status: 'DRAFT' | 'SUBMITTED' | 'PUBLISHED';
  /** Hours from the seed to the start of the auction (published lots). */
  startsInHours?: number;
  /** Hours from the seed to the start of the price descent (negative — it is already going). */
  dutchInHours?: number;
  buyers?: readonly string[];
  docs: readonly string[];
  photos?: { colors: string[]; label: string };
  texts: Partial<Texts> & { ru: Texts['ru'] };
}

/** Stage 9 demo lots (docs/05, guide §7): one of each new kind, in different states of the path. */
const DEMO_ASSETS: DemoAsset[] = [
  {
    tag: 'camry',
    category: 'VEHICLE',
    sellerKey: 'seller',
    city: 'Алматы',
    addressPublic: 'Бостандыкский р-н',
    attrs: {
      vin: 'JTNB11HK503012345',
      plateNumber: '123ABC02',
      make: 'Toyota',
      model: 'Camry',
      year: 2021,
      mileageKm: 45000,
      fuel: 'PETROL',
      transmission: 'AUTO',
      engineVolumeL: '2.5',
      bodyType: 'SEDAN',
      color: 'Белый',
      customsCleared: true,
    },
    baseTenge: 12_000_000n,
    status: 'PUBLISHED',
    startsInHours: 48,
    // Two admitted of the five needed: «закрыть приём заявок сейчас» shows the cancelled auction (no quorum).
    dutchInHours: -2,
    buyers: ['buyer1', 'buyer2'],
    docs: ['vehicle_registration', 'no_pledge_cert'],
    photos: { colors: ['#3d5a80', '#98c1d9', '#293241'], label: 'Автомобиль' },
    texts: {
      ru: ['Toyota Camry 2021, один владелец', 'Седан 2.5 АКПП, пробег 45 000 км, обслуживание у официального дилера, без ДТП. Растаможен, на учёте в Казахстане.'],
      kk: ['Toyota Camry 2021, бір иесі', '2.5 седан, автомат беріліс, жүрісі 45 000 км, ресми дилерде қызмет көрсетілген, апатқа түспеген. Кедендік ресімдеуден өткен, Қазақстанда есепте тұр.'],
      en: ['Toyota Camry 2021, one owner', '2.5 sedan, automatic, 45,000 km, serviced at the official dealer, no accidents. Customs-cleared and registered in Kazakhstan.'],
      'zh-Hans': ['2021款丰田凯美瑞，一手车', '2.5升自动挡轿车，行驶45,000公里，官方经销商保养，无事故。已清关并在哈萨克斯坦登记。'],
    },
  },
  {
    tag: 'office',
    category: 'COMMERCIAL',
    sellerKey: 'sellerOrg',
    asCompany: true,
    city: 'Алматы',
    addressPublic: 'Алмалинский р-н, пр. Абая',
    addressFull: 'Алматы, пр. Абая, д. 52, н.п. 3',
    attrs: { cadastralNumber: '20:315:045:210', purpose: 'OFFICE', areaM2: '180.00', floor: 1, floorsTotal: 5, hasTenants: true },
    baseTenge: 95_000_000n,
    status: 'SUBMITTED',
    docs: ['title_doc', 'encumbrance_cert', 'lease_agreements'],
    photos: { colors: ['#6d597a', '#b56576', '#355070'], label: 'Офис' },
    texts: { ru: ['Офис 180 м² на первой линии пр. Абая', 'Помещение на 1 этаже с отдельным входом и витринами, сдано в аренду до конца 2026 года. Парковка перед зданием.'] },
  },
  {
    tag: 'share',
    category: 'LLP_SHARE',
    sellerKey: 'seller',
    city: 'Алматы',
    attrs: {
      companyBin: '150540000245',
      companyName: 'ТОО «Алатау Логистик»',
      activity: 'Складская логистика и ответственное хранение',
      sharePercent: '30.00',
      charterCapitalTenge: '10000000',
      foundedYear: 2015,
      employees: 42,
      revenueLastYearTenge: '850000000',
    },
    baseTenge: 60_000_000n,
    status: 'PUBLISHED',
    startsInHours: 72,
    dutchInHours: 12,
    docs: ['charter', 'registration_cert', 'participants_waiver', 'financials'],
    texts: {
      ru: ['Доля 30% в логистической компании', 'Компания работает с 2015 года: склад класса А 6 000 м², 42 сотрудника, выручка за прошлый год 850 млн ₸. Остальные участники отказались от преимущественного права.'],
      kk: ['Логистикалық компаниядағы 30% үлес', 'Компания 2015 жылдан бері жұмыс істейді: 6 000 м² А класты қойма, 42 қызметкер, өткен жылғы түсім 850 млн ₸. Қалған қатысушылар басым құқықтан бас тартты.'],
      en: ['30% stake in a logistics company', 'Operating since 2015: a 6,000 m² class A warehouse, 42 employees, last year’s revenue 850 million ₸. The other participants waived their pre-emptive right.'],
      'zh-Hans': ['物流公司30%股权', '公司自2015年运营：6,000平方米A级仓库，42名员工，去年营收8.5亿坚戈。其他参与人已放弃优先购买权。'],
    },
  },
  {
    tag: 'debt',
    category: 'DEBT',
    sellerKey: 'sellerOrg',
    asCompany: true,
    city: 'Астана',
    attrs: {
      debtKind: 'RECEIVABLE',
      debtorKind: 'COMPANY',
      debtorName: 'ТОО «Степь Трейд»',
      debtorBin: '150540000364',
      contractNumber: 'ДП-2024/117',
      principalTenge: '45000000',
      totalClaimTenge: '45000000',
      overdueSince: '2025-03-01',
      hasCollateral: false,
      hasCourtDecision: false,
    },
    baseTenge: 31_500_000n,
    status: 'DRAFT',
    // The statement of the debt is not uploaded yet: the seller sees what is missing before sending.
    docs: ['debt_contract'],
    texts: { ru: ['Дебиторская задолженность 45 млн ₸', 'Право требования по договору поставки: товар отгружен, оплата не поступила с марта 2025 года. Акт сверки подписан должником.'] },
  },
  {
    tag: 'land',
    category: 'LAND',
    sellerKey: 'seller',
    city: 'Талгар',
    addressPublic: 'мкр. Акбулак',
    addressFull: 'Алматинская обл., г. Талгар, мкр. Акбулак, уч. 17',
    attrs: { cadastralNumber: '03:047:123:456', areaSotka: '10.00', purpose: 'IZHS', ownershipType: 'PRIVATE', hasUtilities: true },
    baseTenge: 18_000_000n,
    status: 'PUBLISHED',
    startsInHours: 120,
    dutchInHours: -3,
    docs: ['land_act', 'encumbrance_cert', 'purpose_cert'],
    photos: { colors: ['#606c38', '#a3b18a', '#dda15e'], label: 'Участок' },
    texts: {
      ru: ['Участок 10 соток под ИЖС в Талгаре', 'Ровный участок у подножия гор, свет и газ на границе участка, асфальт до ворот. Частная собственность, без обременений.'],
      kk: ['Талгардағы ЖТҚ үшін 10 сотық учаске', 'Тау етегіндегі тегіс учаске, жарық пен газ учаске шекарасында, қақпаға дейін асфальт. Жеке меншік, ауыртпалықсыз.'],
      en: ['10-sotka plot for a house in Talgar', 'A flat plot at the foot of the mountains, power and gas at the boundary, asphalt to the gate. Private ownership, no encumbrances.'],
      'zh-Hans': ['塔尔加尔10索特克个人住宅用地', '山脚下的平整地块，电和燃气已通至地界，柏油路直达门口。私人所有，无权利负担。'],
    },
  },
];

/** Idempotent demo lots of the new asset kinds (stage 9). Skips a lot whose asset already has one. */
export function seedDemoAssets(prisma: PrismaClient, ids: Record<string, string>, store?: StoreFn): Promise<void> {
  return seedAssetList(prisma, ids, DEMO_ASSETS, store);
}

/** Seeds the given demo lots (stage 9 kinds, stage 12 bank lots). Skips a lot whose asset already has one. */
export async function seedAssetList(
  prisma: PrismaClient,
  ids: Record<string, string>,
  list: readonly DemoAsset[],
  store?: StoreFn,
  /** Stage 16: publish with these rules instead of the stored ones (the «до ТОО» demo lots). */
  rulesOverride?: Awaited<ReturnType<typeof seedRules>>,
): Promise<void> {
  const now = Date.now();
  const rules = rulesOverride ?? (await seedRules(prisma));
  for (const d of list) {
    const sellerUserId = ids[d.sellerKey];
    if (!sellerUserId) continue;
    const sellerOrgId =
      d.asCompany || d.asBank
        ? ((await prisma.organizationMember.findFirst({ where: { userId: sellerUserId, status: 'ACTIVE', org: { kind: d.asBank ? 'BANK' : 'COMPANY' } } }))?.orgId ?? null)
        : null;
    if (d.asBank && !sellerOrgId) continue;
    const saleBasis = d.saleBasis ?? 'OWNER';
    const attrs = assetAttrsSchema(d.category).parse(d.attrs);
    const subject = await sellerSubject(prisma, { sellerUserId, sellerOrgId });
    const asset = await upsertAsset(prisma, d.category, assetRegistryKey(d.category, attrs, subject.hash));
    if ((await prisma.lot.count({ where: { assetId: asset.id } })) > 0) continue;

    const published = d.status === 'PUBLISHED';
    const start = startPrice(d.baseTenge, DEFAULT_PRICING);
    const dep = depositFor(d.category, start, rules.pricing);
    const texts = Object.entries(d.texts) as Array<[Lang, Texts[Lang]]>;
    const lot = await prisma.lot.create({
      data: {
        assetId: asset.id,
        ...lotCard({ category: d.category, city: d.city, addressPublic: d.addressPublic, addressFull: d.addressFull, attrs: attrs as Prisma.InputJsonObject }),
        sellerUserId,
        sellerOrgId,
        saleBasis,
        status: d.status,
        proposedBaseTenge: d.baseTenge,
        feePercentBp: DEFAULT_PRICING.feeBp,
        sourceLang: 'ru',
        visibleFields: publicFieldKeys(d.category),
        ...(d.status !== 'DRAFT' ? { submittedAt: new Date(now - 5 * 3_600_000) } : {}),
        ...(published
          ? {
              approvedBaseTenge: d.baseTenge,
              startPriceTenge: start,
              depositTiyn: dep,
              publishedAt: new Date(now - 2 * 3_600_000),
              moderationChecklistJson: Object.fromEntries(lotChecklist(assetChecklistDefaults(d.category), saleBasis).map((i) => [i.id, true])),
            }
          : { moderationChecklistJson: {} }),
        translations: { create: texts.map(([lang, [title, description]]) => ({ lang, source: lang === 'ru', title, description })) },
      },
    });
    // Lots in moderation or on sale have paid the seller's entry fee; the draft has not (the demo seller pays it).
    // A bank pays none: the fee was waived when the lot was sent (docs/08 §4).
    if (d.status !== 'DRAFT' && d.asBank)
      await prisma.listingFee.create({
        data: { lotId: lot.id, userId: sellerUserId, amountTiyn: 0n, status: 'WAIVED', waiveReason: 'BANK', settledAt: new Date(now - 5 * 3_600_000), settleReason: 'WAIVED' },
      });
    else if (d.status !== 'DRAFT') await seedPaidListingFee(prisma, { lotId: lot.id, sellerId: sellerUserId, category: d.category, tag: d.tag, paidAt: new Date(now - 6 * 3_600_000) });
    if (store) {
      if (d.photos) await seedLotPhotos(prisma, lot.id, sellerUserId, store, d.photos.colors, d.photos.label, d.category);
      await seedLotDocs(prisma, lot.id, sellerUserId, store, d.docs);
    }
    if (!published) continue;
    // Stage 11: the descent is on for every seeded lot, with the dates spread out (guide §8).
    const startsAt = new Date(now + (d.startsInHours ?? 48) * 3_600_000);
    const dutchStartsAt = d.dutchInHours === undefined ? null : new Date(now + d.dutchInHours * 3_600_000);
    const auction = await prisma.auction.create({
      data: {
        lotId: lot.id,
        status: dutchStartsAt && dutchStartsAt.getTime() <= now ? 'DUTCH' : 'SCHEDULED',
        startsAt,
        firstBidDeadlineAt: new Date(startsAt.getTime() + 30 * 60_000),
        admissionClosesAt: new Date(startsAt.getTime() - rules.auction.admissionStopHours * 3_600_000),
        dutchStartsAt,
        dutchSteps: dutchStartsAt ? rules.auction.dutchSteps : null,
        quorumMin: rules.auction.quorumMin,
        ...quorumPolicyOf(rules.auction),
        basePriceTenge: d.baseTenge,
        startPriceBp: DEFAULT_PRICING.startPriceBp,
        startPriceTenge: start,
        rulesVersion: 0,
      },
    });
    if (d.buyers?.length) await admitDemoBuyers(prisma, ids, { auctionId: auction.id, depositTiyn: dep, buyers: d.buyers, tag: d.tag, now });
  }
}
