import type { PrismaClient } from '@prisma/client';
import { CryptoService } from '../common/crypto/crypto.service';
import { simulatedName, SIM_COMPANIES } from '../providers/identity/simulator.fixtures';
import { DEMO_BANK } from './demo-accounts';
import { seedAssetList, type DemoAsset } from './demo-assets';
import type { StoreFn } from './demo-lots';

/**
 * Stage 12 demo lots of АО «Демо Банк» (docs/05, guide stage-12 §6): a pledged flat on sale with the descent going
 * (two buyers admitted), a pledged car in moderation with every PLEDGE document, a commercial unit on the bank's
 * balance as a draft. No entry fee anywhere: the bank does not pay it.
 */
const BANK_ASSETS: DemoAsset[] = [
  {
    tag: 'bankflat',
    category: 'APARTMENT',
    sellerKey: DEMO_BANK.directorKey,
    asBank: true,
    saleBasis: 'PLEDGE',
    city: 'Астана',
    addressPublic: 'Есильский р-н, пр. Туран',
    addressFull: 'Астана, пр. Туран, д. 37, кв. 88',
    attrs: { cadastralNumber: '21:320:111:088', areaM2: '72.50', rooms: 3, floor: 7, floorsTotal: 16 },
    baseTenge: 38_000_000n,
    status: 'PUBLISHED',
    startsInHours: 96,
    dutchInHours: -1,
    buyers: ['buyer6', 'buyer7'],
    docs: ['title_doc', 'encumbrance_cert', 'tech_passport', 'pledge_agreement', 'enforcement_basis', 'default_notice', 'valuation_report'],
    photos: { colors: ['#1d3557', '#457b9d', '#a8dadc'], label: 'Квартира' },
    texts: {
      ru: ['Залоговая 3-комнатная квартира у Есиля', 'Квартира 72,5 м² на 7 этаже, вид на набережную, ремонт от застройщика. Реализуется банком как залоговое имущество: право банка подтверждено, залогодатель уведомлён.'],
      kk: ['Есіл жағасындағы кепілдегі 3 бөлмелі пәтер', '7-қабаттағы 72,5 м² пәтер, жағалауға қарайды, құрылыс салушының жөндеуі. Банк кепіл мүлкі ретінде сатады: банктің құқығы расталған, кепіл беруші хабардар етілген.'],
      en: ['Pledged 3-room flat by the Yesil river', 'A 72.5 m² flat on the 7th floor overlooking the embankment, finished by the developer. Sold by the bank as pledged property: the bank’s right is confirmed and the pledgor has been notified.'],
      'zh-Hans': ['伊希姆河畔抵押三居室', '7层72.5平方米公寓，可眺望河堤，开发商精装修。由银行作为抵押财产出售：银行的变卖权已确认，出质人已获通知。'],
    },
  },
  {
    tag: 'bankcar',
    category: 'VEHICLE',
    sellerKey: DEMO_BANK.directorKey,
    asBank: true,
    saleBasis: 'PLEDGE',
    city: 'Астана',
    addressPublic: 'Алматинский р-н',
    attrs: {
      vin: 'XWEPH81ABL0012345',
      plateNumber: '456KZA01',
      make: 'Kia',
      model: 'Sportage',
      year: 2020,
      mileageKm: 68000,
      fuel: 'PETROL',
      transmission: 'AUTO',
      engineVolumeL: '2.0',
      bodyType: 'SUV',
      color: 'Серый',
      customsCleared: true,
    },
    baseTenge: 9_500_000n,
    status: 'SUBMITTED',
    docs: ['vehicle_registration', 'pledge_agreement', 'enforcement_basis', 'default_notice', 'valuation_report'],
    photos: { colors: ['#4a4e69', '#9a8c98', '#22223b'], label: 'Автомобиль' },
    texts: { ru: ['Kia Sportage 2020, залоговый автомобиль', 'Кроссовер 2.0 АКПП, пробег 68 000 км. Реализуется банком по исполнительной надписи нотариуса, должник уведомлён.'] },
  },
  {
    tag: 'bankshop',
    category: 'COMMERCIAL',
    sellerKey: DEMO_BANK.directorKey,
    asBank: true,
    saleBasis: 'BANK_OWNED',
    city: 'Астана',
    addressPublic: 'р-н Сарыарка',
    addressFull: 'Астана, ул. Бейбитшилик, д. 14, н.п. 2',
    attrs: { cadastralNumber: '21:320:222:015', purpose: 'RETAIL', areaM2: '140.00', floor: 1, floorsTotal: 2, hasTenants: false },
    baseTenge: 54_000_000n,
    status: 'DRAFT',
    // The balance certificate is not uploaded yet: the employee sees what is missing before sending.
    docs: ['title_doc', 'encumbrance_cert'],
    texts: { ru: ['Торговое помещение 140 м² на балансе банка', 'Помещение на первом этаже с отдельным входом, витринные окна, своя парковка. Имущество банка, без арендаторов.'] },
  },
];

/**
 * АО «Демо Банк» (stage 12): an organization of kind BANK with its licence, accredited by «Админ 1»; «Сотрудник банка»
 * is its director (simulator fixture) and lists its lots. The demo ТОО stays an ordinary company. Idempotent.
 */
export async function seedDemoBanks(prisma: PrismaClient, ids: Record<string, string>, crypto: CryptoService, store?: StoreFn): Promise<void> {
  const employeeId = ids[DEMO_BANK.directorKey];
  if (!employeeId) return;
  const now = new Date();
  const binHash = crypto.hash('bin', DEMO_BANK.bin);
  let org = await prisma.organization.findUnique({ where: { binHash } });
  if (!org) {
    const c = SIM_COMPANIES[DEMO_BANK.bin]!;
    org = await prisma.organization.create({
      data: {
        binEnc: crypto.encrypt(DEMO_BANK.bin),
        binHash,
        name: c.name,
        directorIinHash: crypto.hash('iin', c.directorIin),
        directorName: simulatedName(c.directorIin),
        verifiedAt: now,
        kind: 'BANK',
        bankLicenseNo: DEMO_BANK.licenseNo,
        bankAccreditedAt: now,
        bankAccreditedBy: ids.admin1 ?? null,
        bankNote: 'Демо: лицензия проверена (тестовая запись)',
      },
    });
    await prisma.entityRelation.create({
      data: { subjectHash: binHash, subjectType: 'BIN', relatedHash: crypto.hash('iin', c.directorIin), relatedType: 'IIN', relation: 'DIRECTOR', source: 'seed', actualAt: now },
    });
    await prisma.auditEvent.create({
      data: {
        actorUserId: ids.admin1 ?? null,
        action: 'ORG_BANK_ACCREDITED',
        targetType: 'organization',
        targetId: org.id,
        reason: 'Демо: лицензия проверена (тестовая запись)',
        dataJson: { licenseNo: DEMO_BANK.licenseNo, seed: true },
      },
    });
  }
  await prisma.organizationMember.upsert({
    where: { orgId_userId: { orgId: org.id, userId: employeeId } },
    create: { orgId: org.id, userId: employeeId, role: 'DIRECTOR', status: 'ACTIVE' },
    update: {},
  });
  await seedAssetList(prisma, ids, BANK_ASSETS, store);
}
