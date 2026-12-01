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
  ADMISSION_GRANTED: {
    title: {
      ru: 'Вы допущены к торгам',
      kk: 'Сіз саудаға жіберілдіңіз',
      en: 'You are admitted to the auction',
      zh: '您已获准参与拍卖',
    },
    body: {
      ru: 'Задаток {{amount}} получен. Лот «{{title}}». Ваше имя на торгах: {{name}}.',
      kk: 'Кепілақы {{amount}} алынды. Лот «{{title}}». Сауда кезіндегі атыңыз: {{name}}.',
      en: 'Deposit {{amount}} received. Lot “{{title}}”. Your name in the auction: {{name}}.',
      zh: '已收到保证金{{amount}}。拍品“{{title}}”。您在拍卖中的名称：{{name}}。',
    },
  },
  PAYMENT_FAILED: {
    title: {
      ru: 'Оплата задатка не прошла',
      kk: 'Кепілақы төлемі өтпеді',
      en: 'Deposit payment failed',
      zh: '保证金支付未成功',
    },
    body: {
      ru: 'Лот «{{title}}». Деньги не списаны, попробуйте ещё раз.',
      kk: 'Лот «{{title}}». Ақша есептен шығарылған жоқ, қайталап көріңіз.',
      en: 'Lot “{{title}}”. No money was charged, please try again.',
      zh: '拍品“{{title}}”。未扣款，请重试。',
    },
  },
  ADMISSION_REJECTED: {
    title: {
      ru: 'Заявка на участие отклонена',
      kk: 'Қатысуға өтінім қабылданбады',
      en: 'Application to take part rejected',
      zh: '参拍申请被拒绝',
    },
    body: {
      ru: 'Лот «{{title}}». Задаток {{amount}} будет возвращён на карту.',
      kk: 'Лот «{{title}}». Кепілақы {{amount}} картаға қайтарылады.',
      en: 'Lot “{{title}}”. The deposit of {{amount}} will be returned to your card.',
      zh: '拍品“{{title}}”。保证金{{amount}}将退回您的银行卡。',
    },
  },
  DEPOSIT_REFUND_STARTED: {
    title: {
      ru: 'Задаток возвращается',
      kk: 'Кепілақы қайтарылып жатыр',
      en: 'Deposit is being returned',
      zh: '保证金正在退还',
    },
    body: {
      ru: 'Возвращаем {{amount}} на вашу карту. Лот «{{title}}».',
      kk: '{{amount}} сомасын картаңызға қайтарып жатырмыз. Лот «{{title}}».',
      en: 'We are returning {{amount}} to your card. Lot “{{title}}”.',
      zh: '正在将{{amount}}退回您的银行卡。拍品“{{title}}”。',
    },
  },
  DEPOSIT_REFUND_DONE: {
    title: { ru: 'Задаток возвращён', kk: 'Кепілақы қайтарылды', en: 'Deposit refunded', zh: '保证金已退还' },
    body: {
      ru: 'Банк подтвердил возврат {{amount}}. Лот «{{title}}».',
      kk: 'Банк {{amount}} қайтарылғанын растады. Лот «{{title}}».',
      en: 'The bank confirmed the refund of {{amount}}. Lot “{{title}}”.',
      zh: '银行已确认退还{{amount}}。拍品“{{title}}”。',
    },
  },
  REFUND_FAILED: {
    title: {
      ru: 'Возврат задатка не прошёл',
      kk: 'Кепілақы қайтарылмады',
      en: 'Deposit refund failed',
      zh: '保证金退还失败',
    },
    body: {
      ru: 'Банк отклонил возврат {{amount}}. Нужна повторная попытка в разделе «Платежи и возвраты».',
      kk: 'Банк {{amount}} қайтаруынан бас тартты. «Төлемдер мен қайтарулар» бөлімінде қайталау қажет.',
      en: 'The bank declined the refund of {{amount}}. A retry is needed in the “Payments and refunds” section.',
      zh: '银行拒绝了{{amount}}的退款。需在“支付与退款”栏目中重试。',
    },
  },
  LEDGER_MISMATCH: {
    title: {
      ru: 'Сверка денег не сошлась',
      kk: 'Ақша салыстыруы сәйкес келмеді',
      en: 'Money reconciliation does not match',
      zh: '资金对账不一致',
    },
    body: {
      ru: 'Найдены расхождения в учёте денег. Откройте раздел «Финансы».',
      kk: 'Ақшаны есепке алуда алшақтықтар табылды. «Қаржы» бөлімін ашыңыз.',
      en: 'Discrepancies were found in the money records. Open the “Finance” section.',
      zh: '资金记录中发现差异，请打开“财务”栏目。',
    },
  },
  AUCTION_STARTED: {
    title: { ru: 'Торги начались', kk: 'Сауда басталды', en: 'The auction has started', zh: '拍卖已开始' },
    body: {
      ru: 'Торги по лоту «{{title}}» начались. Стартовая цена {{price}}.',
      kk: '«{{title}}» лоты бойынша сауда басталды. Бастапқы баға {{price}}.',
      en: 'The auction for “{{title}}” has started. Start price {{price}}.',
      zh: '拍品“{{title}}”的拍卖已开始。起拍价{{price}}。',
    },
  },
  BID_OUTBID: {
    title: {
      ru: 'Вашу ставку перебили',
      kk: 'Бәсіңізден асып түсті',
      en: 'You have been outbid',
      zh: '您的出价已被超过',
    },
    body: {
      ru: 'Новая цена по лоту «{{title}}»: {{price}}.',
      kk: '«{{title}}» лоты бойынша жаңа баға: {{price}}.',
      en: 'New price for “{{title}}”: {{price}}.',
      zh: '拍品“{{title}}”的新价格：{{price}}。',
    },
  },
  AUCTION_WON: {
    title: {
      ru: 'Вы победили в торгах',
      kk: 'Сіз саудада жеңдіңіз',
      en: 'You won the auction',
      zh: '您已中拍',
    },
    body: {
      ru: 'Лот «{{title}}», цена {{price}}. Продавец ответит в течение 24 часов.',
      kk: 'Лот «{{title}}», баға {{price}}. Сатушы 24 сағат ішінде жауап береді.',
      en: 'Lot “{{title}}”, price {{price}}. The seller will respond within 24 hours.',
      zh: '拍品“{{title}}”，价格{{price}}。卖家将在24小时内答复。',
    },
  },
  AUCTION_SOLD: {
    title: {
      ru: 'Торги завершены: есть победитель',
      kk: 'Сауда аяқталды: жеңімпаз бар',
      en: 'Auction finished: there is a winner',
      zh: '拍卖结束：已有中拍者',
    },
    body: {
      ru: 'Лот «{{title}}» продан за {{price}}. Ответьте в кабинете в течение {{hours}} часов: согласие или отказ.',
      kk: '«{{title}}» лоты {{price}} сомаға сатылды. Кабинетте {{hours}} сағат ішінде жауап беріңіз: келісім немесе бас тарту.',
      en: 'Lot “{{title}}” sold for {{price}}. Reply in your account within {{hours}} hours: accept or decline.',
      zh: '拍品“{{title}}”以{{price}}成交。请在{{hours}}小时内于个人中心答复：同意或拒绝。',
    },
  },
  AUCTION_RUNNER_UP: {
    title: {
      ru: 'Вы на втором месте',
      kk: 'Сіз екінші орындасыз',
      en: 'You are in second place',
      zh: '您位列第二',
    },
    body: {
      ru: 'Лот «{{title}}», итоговая цена {{price}}. Ваш задаток заморожен до завершения сделки с победителем.',
      kk: 'Лот «{{title}}», түпкілікті баға {{price}}. Жеңімпазбен мәміле аяқталғанша кепілақыңыз бұғатталып тұрады.',
      en: 'Lot “{{title}}”, final price {{price}}. Your deposit stays frozen until the deal with the winner is completed.',
      zh: '拍品“{{title}}”，成交价{{price}}。在与中拍者的交易完成前，您的保证金将保持冻结。',
    },
  },
  AUCTION_LOST: {
    title: { ru: 'Торги завершены', kk: 'Сауда аяқталды', en: 'Auction finished', zh: '拍卖已结束' },
    body: {
      ru: 'Лот «{{title}}» ушёл за {{price}}. Ваш задаток возвращается на карту.',
      kk: '«{{title}}» лоты {{price}} сомаға кетті. Кепілақыңыз картаға қайтарылады.',
      en: 'Lot “{{title}}” went for {{price}}. Your deposit is being returned to your card.',
      zh: '拍品“{{title}}”以{{price}}成交。您的保证金将退回银行卡。',
    },
  },
  AUCTION_UNSOLD: {
    title: {
      ru: 'Торги не состоялись',
      kk: 'Сауда өтпеді',
      en: 'The auction did not take place',
      zh: '拍卖流拍',
    },
    body: {
      ru: 'По лоту «{{title}}» никто не подал первую заявку. Задатки возвращаются.',
      kk: '«{{title}}» лоты бойынша ешкім алғашқы өтінім бермеді. Кепілақылар қайтарылады.',
      en: 'Nobody submitted the first bid for “{{title}}”. Deposits are being returned.',
      zh: '拍品“{{title}}”无人提交首次出价。保证金将退还。',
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
  AUCTION_STARTED: {
    ru: 'JSO: торги по лоту «{{title}}» начались. Стартовая цена {{price}}.',
    kk: 'JSO: «{{title}}» лоты бойынша сауда басталды. Бастапқы баға {{price}}.',
    en: 'JSO: the auction for “{{title}}” has started. Start price {{price}}.',
    zh: 'JSO：拍品“{{title}}”拍卖已开始，起拍价{{price}}。',
  },
  AUCTION_WON: {
    ru: 'JSO: вы победили в торгах по лоту «{{title}}», цена {{price}}. Ждите ответа продавца.',
    kk: 'JSO: «{{title}}» лоты бойынша саудада жеңдіңіз, баға {{price}}. Сатушының жауабын күтіңіз.',
    en: 'JSO: you won the auction for “{{title}}”, price {{price}}. Wait for the seller’s reply.',
    zh: 'JSO：您已中拍“{{title}}”，价格{{price}}。请等待卖家答复。',
  },
  AUCTION_SOLD: {
    ru: 'JSO: лот «{{title}}» продан за {{price}}. Ответьте в кабинете в течение {{hours}} ч.',
    kk: 'JSO: «{{title}}» лоты {{price}} сомаға сатылды. Кабинетте {{hours}} сағат ішінде жауап беріңіз.',
    en: 'JSO: lot “{{title}}” sold for {{price}}. Reply in your account within {{hours}} h.',
    zh: 'JSO：拍品“{{title}}”以{{price}}成交。请在{{hours}}小时内于个人中心答复。',
  },
} satisfies MessageTree;
