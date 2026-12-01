import type { MessageTree } from '../types';

/** In-cabinet notification texts: `notifications.<TYPE>.title/body`. Variables come from the payload. */
export const notifications = {
  PROFILE_VERIFIED: {
    title: { ru: 'Профиль подтверждён', kk: 'Профиль расталды', en: 'Profile verified', zh: '资料已验证' },
    body: {
      ru: 'Личность подтверждена, телефон привязан. Можно участвовать в торгах и продавать.',
      kk: 'Жеке басы расталды, телефон байланыстырылды. Саудаға қатысуға және сатуға болады.',
      en: 'Your identity is verified and phone linked. You can bid and sell.',
      zh: '身份已验证，手机已绑定，可以参与竞拍和出售。',
    },
  },
  NEW_DEVICE: {
    title: {
      ru: 'Вход с нового устройства',
      kk: 'Жаңа құрылғыдан кіру',
      en: 'Sign-in from a new device',
      zh: '新设备登录',
    },
    body: {
      ru: 'Выполнен вход с нового устройства ({{device}}, IP {{ip}}). Если это не вы — завершите все сеансы в профиле.',
      kk: 'Жаңа құрылғыдан кіру орындалды ({{device}}, IP {{ip}}). Бұл сіз болмасаңыз — профильде барлық сеансты аяқтаңыз.',
      en: 'New sign-in from {{device}}, IP {{ip}}. If it was not you, end all sessions in your profile.',
      zh: '新设备登录（{{device}}，IP {{ip}}）。如非本人操作，请在个人资料中结束所有会话。',
    },
  },
  POA_APPROVED: {
    title: {
      ru: 'Доверенность принята',
      kk: 'Сенімхат қабылданды',
      en: 'Power of attorney approved',
      zh: '授权书已通过',
    },
    body: {
      ru: 'Вы можете действовать от имени {{company}}.',
      kk: 'Сіз {{company}} атынан әрекет ете аласыз.',
      en: 'You can now act on behalf of {{company}}.',
      zh: '您现在可以代表{{company}}操作。',
    },
  },
  POA_REJECTED: {
    title: {
      ru: 'Доверенность отклонена',
      kk: 'Сенімхат қабылданбады',
      en: 'Power of attorney rejected',
      zh: '授权书被拒绝',
    },
    body: {
      ru: '{{company}}: {{reason}}. Загрузите исправленную доверенность.',
      kk: '{{company}}: {{reason}}. Түзетілген сенімхатты жүктеңіз.',
      en: '{{company}}: {{reason}}. Please upload a corrected power of attorney.',
      zh: '{{company}}：{{reason}}。请上传更正后的授权书。',
    },
  },
  AUCTION_SCHEDULED: {
    title: { ru: 'Назначены торги', kk: 'Сауда тағайындалды', en: 'Auction scheduled', zh: '拍卖已安排' },
    body: {
      ru: '{{rooms}}-комнатная квартира, {{city}}. Старт торгов: {{when}} (время Алматы).',
      kk: '{{rooms}} бөлмелі пәтер, {{city}}. Сауда басталуы: {{when}} (Алматы уақыты).',
      en: '{{rooms}}-room flat, {{city}}. Auction starts {{when}} (Almaty time).',
      zh: '{{city}}，{{rooms}}居室公寓。拍卖开始：{{when}}（阿拉木图时间）。',
    },
  },
  LOT_PUBLISHED: {
    title: {
      ru: 'Квартира опубликована',
      kk: 'Пәтер жарияланды',
      en: 'Your flat is published',
      zh: '房源已发布',
    },
    body: {
      ru: '«{{title}}» прошла модерацию. Торги: {{when}} (время Алматы).',
      kk: '«{{title}}» модерациядан өтті. Сауда: {{when}} (Алматы уақыты).',
      en: '“{{title}}” passed moderation. Auction: {{when}} (Almaty time).',
      zh: '“{{title}}”已通过审核。拍卖时间：{{when}}（阿拉木图时间）。',
    },
  },
  LOT_NEEDS_CHANGES: {
    title: {
      ru: 'Нужна доработка карточки',
      kk: 'Карточканы толықтыру қажет',
      en: 'Listing needs changes',
      zh: '房源需修改',
    },
    body: {
      ru: '«{{title}}»: {{reason}}. Исправьте и отправьте снова.',
      kk: '«{{title}}»: {{reason}}. Түзетіп, қайта жіберіңіз.',
      en: '“{{title}}”: {{reason}}. Fix it and submit again.',
      zh: '“{{title}}”：{{reason}}。请修改后重新提交。',
    },
  },
  LOT_REJECTED: {
    title: {
      ru: 'Квартира не допущена к торгам',
      kk: 'Пәтер саудаға жіберілмеді',
      en: 'Listing rejected',
      zh: '房源未通过',
    },
    body: {
      ru: '«{{title}}»: {{reason}}.',
      kk: '«{{title}}»: {{reason}}.',
      en: '“{{title}}”: {{reason}}.',
      zh: '“{{title}}”：{{reason}}。',
    },
  },
  LOT_WITHDRAWN: {
    title: { ru: 'Лот снят с торгов', kk: 'Лот саудадан алынды', en: 'Lot withdrawn', zh: '拍品已撤回' },
    body: {
      ru: '«{{title}}»: {{reason}}.',
      kk: '«{{title}}»: {{reason}}.',
      en: '“{{title}}”: {{reason}}.',
      zh: '“{{title}}”：{{reason}}。',
    },
  },
} satisfies MessageTree;

/** SMS texts: `sms.<TYPE>`. Short; codes are never logged. */
export const sms = {
  OTP_LOGIN: {
    ru: 'Код {{code}} для входа в ЖСО. Никому не сообщайте.',
    kk: 'ЖСО-ға кіру коды {{code}}. Ешкімге айтпаңыз.',
    en: 'JSO sign-in code {{code}}. Do not share it.',
    zh: 'JSO登录验证码{{code}}，请勿泄露。',
  },
  OTP_PHONE_BIND: {
    ru: 'Код {{code}} для привязки телефона к ЖСО. Никому не сообщайте.',
    kk: 'Телефонды ЖСО-ға байланыстыру коды {{code}}. Ешкімге айтпаңыз.',
    en: 'JSO phone confirmation code {{code}}. Do not share it.',
    zh: 'JSO手机绑定验证码{{code}}，请勿泄露。',
  },
  OTP_ADMIN_LOGIN: {
    ru: 'Код {{code}} для входа в админку ЖСО. Никому не сообщайте.',
    kk: 'ЖСО әкімші панеліне кіру коды {{code}}. Ешкімге айтпаңыз.',
    en: 'JSO admin sign-in code {{code}}. Do not share it.',
    zh: 'JSO管理后台登录验证码{{code}}，请勿泄露。',
  },
  OTP_CONFIRM_ACTION: {
    ru: 'Код {{code}} для подтверждения: {{action}}. Никому не сообщайте.',
    kk: 'Растау коды {{code}}: {{action}}. Ешкімге айтпаңыз.',
    en: 'Code {{code}} to confirm: {{action}}. Do not share it.',
    zh: '确认验证码{{code}}：{{action}}，请勿泄露。',
  },
  NEW_DEVICE: {
    ru: 'ЖСО: вход с нового устройства. Если это не вы — завершите сеансы в профиле.',
    kk: 'ЖСО: жаңа құрылғыдан кіру. Бұл сіз болмасаңыз — профильде сеанстарды аяқтаңыз.',
    en: 'JSO: sign-in from a new device. If it was not you, end sessions in your profile.',
    zh: 'JSO：新设备登录。如非本人，请在个人资料中结束会话。',
  },
  POA_APPROVED: {
    ru: 'ЖСО: доверенность {{company}} принята.',
    kk: 'ЖСО: {{company}} сенімхаты қабылданды.',
    en: 'JSO: power of attorney for {{company}} approved.',
    zh: 'JSO：{{company}}授权书已通过。',
  },
  POA_REJECTED: {
    ru: 'ЖСО: доверенность {{company}} отклонена. Подробности в кабинете.',
    kk: 'ЖСО: {{company}} сенімхаты қабылданбады. Толығырақ кабинетте.',
    en: 'JSO: power of attorney for {{company}} rejected. Details in your account.',
    zh: 'JSO：{{company}}授权书被拒绝，详情请查看个人中心。',
  },
} satisfies MessageTree;
