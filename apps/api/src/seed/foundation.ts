import type { Prisma, PrismaClient } from '@prisma/client';
import { DEFAULT_SETTINGS, SETTINGS_KEYS } from '../common/settings/defaults';
import { LEGAL_TYPES } from '../modules/legal/legal.service';

const PLACEHOLDER: Record<string, string> = {
  ru: '[Текст будет предоставлен после регистрации ТОО]',
  kk: '[Мәтін ЖШС тіркелгеннен кейін беріледі]',
  en: '[The text will be provided after the operator LLP is registered]',
  'zh-Hans': '[文本将在运营公司注册后提供]',
};

const TITLES: Record<string, Record<string, string>> = {
  PUBLIC_OFFER: { ru: 'Публичная оферта и правила торгов', kk: 'Жария оферта және сауда ережелері', en: 'Public offer and auction rules', 'zh-Hans': '公开要约与拍卖规则' },
  DEPOSIT_TERMS: { ru: 'Условия аванса', kk: 'Аванс шарттары', en: 'Advance terms', 'zh-Hans': '预付款条款' },
  SELLER_AGREEMENT: { ru: 'Договор с продавцом', kk: 'Сатушымен шарт', en: 'Seller agreement', 'zh-Hans': '卖方协议' },
  PERSONAL_DATA_CONSENT: { ru: 'Согласие на обработку персональных данных', kk: 'Дербес деректерді өңдеуге келісім', en: 'Personal data processing consent', 'zh-Hans': '个人数据处理同意书' },
  PRIVACY_POLICY: { ru: 'Политика конфиденциальности', kk: 'Құпиялылық саясаты', en: 'Privacy policy', 'zh-Hans': '隐私政策' },
  FOREIGNER_GUIDE: { ru: 'Инструкция для иностранцев (временная ЭЦП)', kk: 'Шетелдіктерге арналған нұсқаулық (уақытша ЭЦҚ)', en: 'Guide for foreigners (temporary digital signature)', 'zh-Hans': '外国人指南（临时电子签名）' },
};

/** Idempotent: platform settings, legal placeholders (v1, 4 languages), operator requisites placeholders. */
export async function seedFoundation(prisma: PrismaClient): Promise<void> {
  for (const key of SETTINGS_KEYS) {
    await prisma.platformSetting.upsert({
      where: { key },
      create: { key, valueJson: DEFAULT_SETTINGS[key] as unknown as Prisma.InputJsonValue },
      update: {},
    });
  }
  const effectiveFrom = new Date('2026-01-01T00:00:00Z');
  for (const type of LEGAL_TYPES) {
    for (const lang of ['ru', 'kk', 'en', 'zh-Hans']) {
      await prisma.legalDocument.upsert({
        where: { type_version_lang: { type, version: 1, lang } },
        create: { type, version: 1, lang, title: TITLES[type][lang], bodyMd: `# ${TITLES[type][lang]}\n\n${PLACEHOLDER[lang]}`, effectiveFrom },
        update: {},
      });
    }
  }
  const operator: Record<string, Prisma.InputJsonValue> = {
    legalName: 'ТОО «[Наименование будет указано после регистрации]»',
    bin: '[БИН]',
    address: '[Юридический адрес]',
    bank: { name: '[Банк]', iban: '[IBAN]', bik: '[БИК]' },
    support: { phone: '[Телефон поддержки]', email: '[Email поддержки]', hours: '[Часы работы]' },
    // Stage 16 (docs/09 §3.6, §3.8): the company on the site and the default notary — empty until the owner fills
    // them in the admin («Реквизиты»); the screens hide empty fields.
    company: {
      name: '',
      address: '',
      phone: '',
      email: '',
      hours: '',
      whatsapp: '',
      telegram: '',
      mapUrl: '',
      about: { ru: '', kk: '', en: '', zh: '' },
      status: { ru: '', kk: '', en: '', zh: '' },
    },
    notary: { name: '', address: '', phone: '', hours: '', mapUrl: '', note: '' },
    // Stage 15: the account payers transfer to. Placeholders keep payments by transfer closed until the owner enters
    // the real requisites in the admin and a second administrator approves them (docs/09 §2.1).
    paymentRequisites: {
      recipient: '[Получатель]',
      iinBin: '[ИИН/БИН]',
      bank: '[Банк]',
      iban: '[IBAN]',
      bik: '[БИК]',
      kbe: '[КБе]',
      kaspiPhone: null,
      purposeTemplate: 'Оплата по оферте ЖСО, код {code}',
    },
  };
  for (const [key, valueJson] of Object.entries(operator)) {
    await prisma.operatorSetting.upsert({ where: { key }, create: { key, valueJson }, update: {} });
  }
}
