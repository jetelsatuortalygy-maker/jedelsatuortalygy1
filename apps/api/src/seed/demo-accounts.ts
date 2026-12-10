/** Demo accounts (docs/05). ИИН/БИН are fictional but have valid control digits. */
export interface DemoAccount {
  key: string;
  iin?: string;
  cert?: string;
  phone: string;
  roles: string[];
  label: { ru: string; kk: string; en: string; zh: string };
}

export const DEMO_ACCOUNTS: DemoAccount[] = [
  { key: 'owner', iin: '900101300007', phone: '+77000000001', roles: ['OWNER', 'ADMIN'], label: { ru: 'Владелец системы', kk: 'Жүйе иесі', en: 'System owner', zh: '系统所有者' } },
  { key: 'admin1', iin: '850515400002', phone: '+77000000002', roles: ['ADMIN'], label: { ru: 'Админ 1', kk: 'Әкімші 1', en: 'Admin 1', zh: '管理员1' } },
  { key: 'admin2', iin: '920303300009', phone: '+77000000003', roles: ['ADMIN'], label: { ru: 'Админ 2', kk: 'Әкімші 2', en: 'Admin 2', zh: '管理员2' } },
  { key: 'seller', iin: '880808400000', phone: '+77000000010', roles: [], label: { ru: 'Продавец (физлицо)', kk: 'Сатушы (жеке тұлға)', en: 'Seller (individual)', zh: '卖方（个人）' } },
  { key: 'sellerOrg', iin: '910707300003', phone: '+77000000011', roles: [], label: { ru: 'Продавец (директор ТОО)', kk: 'Сатушы (ЖШС директоры)', en: 'Seller (LLP director)', zh: '卖方（公司负责人）' } },
  { key: 'representative', iin: '870404400002', phone: '+77000000012', roles: [], label: { ru: 'Представитель ТОО', kk: 'ЖШС өкілі', en: 'LLP representative', zh: '公司代表' } },
  { key: 'bank', iin: '860606400019', phone: '+77000000013', roles: [], label: { ru: 'Сотрудник банка', kk: 'Банк қызметкері', en: 'Bank employee', zh: '银行员工' } },
  { key: 'buyer1', iin: '930909300005', phone: '+77000000021', roles: [], label: { ru: 'Покупатель 1', kk: 'Сатып алушы 1', en: 'Buyer 1', zh: '买方1' } },
  { key: 'buyer2', iin: '000101500001', phone: '+77000000022', roles: [], label: { ru: 'Покупатель 2', kk: 'Сатып алушы 2', en: 'Buyer 2', zh: '买方2' } },
  { key: 'buyer3', iin: '890101300012', phone: '+77000000023', roles: [], label: { ru: 'Покупатель 3', kk: 'Сатып алушы 3', en: 'Buyer 3', zh: '买方3' } },
  { key: 'buyer4', iin: '990101300013', phone: '+77000000024', roles: [], label: { ru: 'Покупатель 4 (новый)', kk: 'Сатып алушы 4 (жаңа)', en: 'Buyer 4 (new)', zh: '买方4（新）' } },
  { key: 'buyer5', iin: '960606300013', phone: '+77000000025', roles: [], label: { ru: 'Покупатель 5', kk: 'Сатып алушы 5', en: 'Buyer 5', zh: '买方5' } },
  { key: 'buyer6', iin: '970707300034', phone: '+77000000026', roles: [], label: { ru: 'Покупатель 6', kk: 'Сатып алушы 6', en: 'Buyer 6', zh: '买方6' } },
  { key: 'buyer7', iin: '980808300055', phone: '+77000000027', roles: [], label: { ru: 'Покупатель 7', kk: 'Сатып алушы 7', en: 'Buyer 7', zh: '买方7' } },
  { key: 'foreigner', cert: 'DEMO-NONRES-001', phone: '+77000000030', roles: [], label: { ru: 'Иностранец (ЭЦП)', kk: 'Шетелдік (ЭЦҚ)', en: 'Foreigner (digital signature)', zh: '外国人（电子签名）' } },
  { key: 'banned', iin: '800101300958', phone: '+77000000040', roles: [], label: { ru: 'Забаненный', kk: 'Бұғатталған', en: 'Banned', zh: '已封禁' } },
];

export const DEMO_ORG = { bin: '150540000126', name: 'ТОО «Демо Недвижимость»', directorKey: 'sellerOrg' };
/** Stage 12: the demo bank, accredited by the seed; the «Сотрудник банка» account is its director (simulator fixture). */
export const DEMO_BANK = { bin: '940540000305', name: 'АО «Демо Банк»', directorKey: 'bank', licenseNo: '1.2.34/567' };
/** Fixed TOTP secret for seed admins (demo only; also printed by the seed). The demo code 000000 works too. */
export const DEMO_TOTP_SECRET = 'JBSWY3DPEHPK3PXP';

/**
 * Stage 14 («до ТОО», docs/09 §1): accounts opened by phone, at each level of the анкета. They sign in by phone with
 * the demo code 000000 (APP_MODE=demo only). `passport` marks a non-resident.
 */
export interface DemoKycAccount {
  key: string;
  phone: string;
  kyc: 'NONE' | 'PENDING' | 'REJECTED' | 'VERIFIED';
  fullName?: string;
  iin?: string;
  passport?: { no: string; country: string };
  label: { ru: string; kk: string; en: string; zh: string };
}

export const DEMO_KYC_ACCOUNTS: DemoKycAccount[] = [
  {
    key: 'newbie',
    phone: '+77000000050',
    kyc: 'NONE',
    label: {
      ru: 'Новичок (только телефон)',
      kk: 'Жаңадан келген (тек телефон)',
      en: 'Newcomer (phone only)',
      zh: '新用户（仅手机号）',
    },
  },
  {
    key: 'kycPending',
    phone: '+77000000051',
    kyc: 'PENDING',
    fullName: 'Ахметов Ерлан Серикович',
    iin: '950505300101',
    label: {
      ru: 'Анкета на проверке',
      kk: 'Сауалнама тексерілуде',
      en: 'Profile under review',
      zh: '资料审核中',
    },
  },
  {
    key: 'kycRejected',
    phone: '+77000000052',
    kyc: 'REJECTED',
    fullName: 'Нурланова Айгерим Болатовна',
    iin: '940404400206',
    label: { ru: 'Анкета отклонена', kk: 'Сауалнама қабылданбады', en: 'Profile rejected', zh: '资料被拒绝' },
  },
  {
    key: 'nonresident',
    phone: '+77000000053',
    kyc: 'PENDING',
    fullName: 'John Smith',
    passport: { no: 'GB1234567', country: 'GB' },
    label: {
      ru: 'Нерезидент (паспорт)',
      kk: 'Бейрезидент (паспорт)',
      en: 'Non-resident (passport)',
      zh: '非居民（护照）',
    },
  },
];

/** Stage 14: a company added by the «Продавец (физлицо)» without Smart Bridge, waiting for the admin's check. */
export const DEMO_MANUAL_ORG = { bin: '160540000128', name: 'ТОО «Ручная проверка»', memberKey: 'seller' };
