import { DEFAULT_DEADLINES, DEFAULT_PRICING, type DeadlineParams, type PricingParams } from '@jso/shared';

/** Default platform settings (docs/01). Stored in `platform_settings` with a version; admins edit them. */
export interface PlatformSettings {
  pricing: PricingParams;
  deadlines: DeadlineParams;
  otp: { ttlSeconds: number; maxAttempts: number; lockMinutes: number; resendSeconds: number; length: number };
  security: {
    withdrawCooldownHours: number;
    newDeviceWithdrawCooldownHours: number;
    confirmSellerAgreeBySms: boolean;
    adminSessionHours: number;
  };
  moderation: { slaHours: number; checklist: Array<{ id: string; ru: string; kk: string; en: string; zh: string }> };
}

export const DEFAULT_SETTINGS: PlatformSettings = {
  pricing: DEFAULT_PRICING,
  deadlines: DEFAULT_DEADLINES,
  otp: { ttlSeconds: 300, maxAttempts: 5, lockMinutes: 15, resendSeconds: 60, length: 6 },
  security: { withdrawCooldownHours: 24, newDeviceWithdrawCooldownHours: 24, confirmSellerAgreeBySms: false, adminSessionHours: 8 },
  moderation: {
    slaHours: 8,
    checklist: [
      { id: 'title_doc', ru: 'Правоустанавливающий документ', kk: 'Құқық белгілейтін құжат', en: 'Title document', zh: '产权证明文件' },
      { id: 'no_encumbrance', ru: 'Справка об отсутствии обременений и арестов', kk: 'Ауыртпалықтың және тыйым салудың жоқтығы туралы анықтама', en: 'No encumbrances or arrests certificate', zh: '无抵押及查封证明' },
      { id: 'bank_pledge', ru: 'Нет залога в банке (или согласие банка)', kk: 'Банкте кепіл жоқ (немесе банктің келісімі)', en: 'No bank pledge (or bank consent)', zh: '无银行抵押（或银行同意）' },
      { id: 'spouse_consent', ru: 'Согласие супруга', kk: 'Жұбайының келісімі', en: 'Spouse consent', zh: '配偶同意书' },
      { id: 'minors', ru: 'Доли несовершеннолетних отсутствуют / согласовано', kk: 'Кәмелетке толмағандардың үлесі жоқ / келісілген', en: 'No minors’ shares / approved', zh: '无未成年人份额/已获批准' },
      { id: 'all_owners', ru: 'Все собственники согласны', kk: 'Барлық меншік иелері келіседі', en: 'All owners agree', zh: '所有业主同意' },
      { id: 'representative', ru: 'Полномочия представителя (если есть)', kk: 'Өкілдің өкілеттігі (бар болса)', en: 'Representative’s authority (if any)', zh: '代理人授权（如有）' },
    ],
  },
};

export type SettingsKey = keyof PlatformSettings;
export const SETTINGS_KEYS = Object.keys(DEFAULT_SETTINGS) as SettingsKey[];
