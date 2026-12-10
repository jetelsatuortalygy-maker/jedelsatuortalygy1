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
      ru: '$t(assets.category.{{category}}.one), {{city}}. Старт торгов: {{when}}, заявки принимаются до {{until}} (время Алматы).',
      kk: '$t(assets.category.{{category}}.one), {{city}}. Сауда басталуы: {{when}}, өтінімдер {{until}} дейін қабылданады (Алматы уақыты).',
      en: '$t(assets.category.{{category}}.one), {{city}}. Auction starts {{when}}; applications are accepted until {{until}} (Almaty time).',
      zh: '{{city}}，$t(assets.category.{{category}}.one)。拍卖开始：{{when}}，报名截止：{{until}}（阿拉木图时间）。',
    },
  },
  AUCTION_SCHEDULED_DUTCH: {
    title: { ru: 'Новый лот: цена снижается', kk: 'Жаңа лот: баға төмендеуде', en: 'New lot: the price is going down', zh: '新拍品：价格正在下调' },
    body: {
      ru: '$t(assets.category.{{category}}.one), {{city}}. Цена снижается от базовой до стартовой — зафиксируйте её, когда устроит. Заявки до {{until}}, очная сессия {{when}} (время Алматы).',
      kk: '$t(assets.category.{{category}}.one), {{city}}. Баға базалықтан бастапқыға дейін төмендейді — өзіңізге ыңғайлы кезде бекітіңіз. Өтінімдер {{until}} дейін, бетпе-бет сессия {{when}} (Алматы уақыты).',
      en: '$t(assets.category.{{category}}.one), {{city}}. The price goes down from the base to the start price — fix it when it suits you. Applications until {{until}}, live session {{when}} (Almaty time).',
      zh: '{{city}}，$t(assets.category.{{category}}.one)。价格从基准价逐步降至起拍价，价格合适时即可锁定。报名截止{{until}}，现场竞价{{when}}（阿拉木图时间）。',
    },
  },
  LOT_PUBLISHED: {
    title: {
      ru: 'Лот опубликован',
      kk: 'Лот жарияланды',
      en: 'Your lot is published',
      zh: '拍品已发布',
    },
    body: {
      ru: 'Лот «{{title}}» прошёл модерацию. Торги: {{when}} (время Алматы).',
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
      zh: '拍品需修改',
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
      ru: 'Лот не допущен к торгам',
      kk: 'Лот саудаға жіберілмеді',
      en: 'Listing rejected',
      zh: '拍品未通过审核',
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
      ru: 'Аванс {{amount}} получен. Лот «{{title}}». Ваше имя на торгах: {{name}}.',
      kk: 'Аванс {{amount}} алынды. Лот «{{title}}». Сауда кезіндегі атыңыз: {{name}}.',
      en: 'Advance {{amount}} received. Lot “{{title}}”. Your name in the auction: {{name}}.',
      zh: '已收到预付款{{amount}}。拍品“{{title}}”。您在拍卖中的名称：{{name}}。',
    },
  },
  PAYMENT_FAILED: {
    title: {
      ru: 'Оплата аванса не прошла',
      kk: 'Аванс төлемі өтпеді',
      en: 'Advance payment failed',
      zh: '预付款支付未成功',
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
      ru: 'Лот «{{title}}». Аванс {{amount}} будет возвращён на карту.',
      kk: 'Лот «{{title}}». Аванс {{amount}} картаға қайтарылады.',
      en: 'Lot “{{title}}”. The advance of {{amount}} will be returned to your card.',
      zh: '拍品“{{title}}”。预付款{{amount}}将退回您的银行卡。',
    },
  },
  DEPOSIT_REFUND_STARTED: {
    title: {
      ru: 'Аванс возвращается',
      kk: 'Аванс қайтарылып жатыр',
      en: 'Advance is being returned',
      zh: '预付款正在退还',
    },
    body: {
      ru: 'Возвращаем {{amount}} на вашу карту. Лот «{{title}}».',
      kk: '{{amount}} сомасын картаңызға қайтарып жатырмыз. Лот «{{title}}».',
      en: 'We are returning {{amount}} to your card. Lot “{{title}}”.',
      zh: '正在将{{amount}}退回您的银行卡。拍品“{{title}}”。',
    },
  },
  DEPOSIT_REFUND_DONE: {
    title: { ru: 'Аванс возвращён', kk: 'Аванс қайтарылды', en: 'Advance refunded', zh: '预付款已退还' },
    body: {
      ru: 'Банк подтвердил возврат {{amount}}. Лот «{{title}}».',
      kk: 'Банк {{amount}} қайтарылғанын растады. Лот «{{title}}».',
      en: 'The bank confirmed the refund of {{amount}}. Lot “{{title}}”.',
      zh: '银行已确认退还{{amount}}。拍品“{{title}}”。',
    },
  },
  REFUND_FAILED: {
    title: {
      ru: 'Возврат на карту не прошёл',
      kk: 'Картаға қайтару өтпеді',
      en: 'Card refund failed',
      zh: '退回银行卡失败',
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
      ru: 'Лот «{{title}}», итоговая цена {{price}}. Ваш аванс заморожен до завершения сделки с победителем.',
      kk: 'Лот «{{title}}», түпкілікті баға {{price}}. Жеңімпазбен мәміле аяқталғанша авансыңыз бұғатталып тұрады.',
      en: 'Lot “{{title}}”, final price {{price}}. Your advance stays frozen until the deal with the winner is completed.',
      zh: '拍品“{{title}}”，成交价{{price}}。在与中拍者的交易完成前，您的预付款将保持冻结。',
    },
  },
  AUCTION_LOST: {
    title: { ru: 'Торги завершены', kk: 'Сауда аяқталды', en: 'Auction finished', zh: '拍卖已结束' },
    body: {
      ru: 'Лот «{{title}}» ушёл за {{price}}. Ваш аванс возвращается на карту.',
      kk: '«{{title}}» лоты {{price}} сомаға кетті. Авансыңыз картаға қайтарылады.',
      en: 'Lot “{{title}}” went for {{price}}. Your advance is being returned to your card.',
      zh: '拍品“{{title}}”以{{price}}成交。您的预付款将退回银行卡。',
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
      ru: 'По лоту «{{title}}» никто не подал первую заявку. Авансы возвращаются.',
      kk: '«{{title}}» лоты бойынша ешкім алғашқы өтінім бермеді. Аванстар қайтарылады.',
      en: 'Nobody submitted the first bid for “{{title}}”. Advances are being returned.',
      zh: '拍品“{{title}}”无人提交首次出价。预付款将退还。',
    },
  },
  DUTCH_STARTED: {
    title: { ru: 'Начался спуск цены', kk: 'Бағаның төмендеуі басталды', en: 'The price descent has started', zh: '降价阶段已开始' },
    body: {
      ru: 'Лот «{{title}}»: цена снижается от {{base}} до {{start}}. Приём заявок до {{until}} (время Алматы).',
      kk: '«{{title}}» лоты: баға {{base}} сомадан {{start}} сомаға дейін төмендейді. Өтінімдер {{until}} дейін қабылданады (Алматы уақыты).',
      en: 'Lot “{{title}}”: the price goes down from {{base}} to {{start}}. Applications are accepted until {{until}} (Almaty time).',
      zh: '拍品“{{title}}”：价格从{{base}}降至{{start}}。报名截止：{{until}}（阿拉木图时间）。',
    },
  },
  DUTCH_FIXED: {
    title: { ru: 'Цена зафиксирована', kk: 'Баға бекітілді', en: 'The price has been fixed', zh: '价格已锁定' },
    body: {
      ru: 'Лот «{{title}}»: Участник {{no}} зафиксировал цену {{price}}. Очная сессия {{when}} (время Алматы), следующая ставка — от {{next}}.',
      kk: '«{{title}}» лоты: {{no}}-қатысушы {{price}} бағасын бекітті. Бетпе-бет сессия {{when}} (Алматы уақыты), келесі бәс — {{next}} сомадан бастап.',
      en: 'Lot “{{title}}”: Participant {{no}} fixed the price at {{price}}. Live session {{when}} (Almaty time); the next bid is from {{next}}.',
      zh: '拍品“{{title}}”：参与者{{no}}已锁定价格{{price}}。现场竞价{{when}}（阿拉木图时间），下一口价不低于{{next}}。',
    },
  },
  DUTCH_FIXED_LEADER: {
    title: { ru: 'Вы зафиксировали цену', kk: 'Сіз бағаны бекіттіңіз', en: 'You fixed the price', zh: '您已锁定价格' },
    body: {
      ru: 'Лот «{{title}}», цена {{price}}. Вы лидер. Очная сессия {{when}} (время Алматы): если никто не предложит больше, вы обязаны купить по этой цене.',
      kk: '«{{title}}» лоты, баға {{price}}. Сіз көшбасшысыз. Бетпе-бет сессия {{when}} (Алматы уақыты): ешкім көбірек ұсынбаса, осы бағамен сатып алуға міндеттісіз.',
      en: 'Lot “{{title}}”, price {{price}}. You are the leader. Live session {{when}} (Almaty time): if nobody offers more, you must buy at this price.',
      zh: '拍品“{{title}}”，价格{{price}}。您是领先者。现场竞价{{when}}（阿拉木图时间）：如无人出价更高，您须按此价格购买。',
    },
  },
  AUCTION_READY: {
    title: { ru: 'Кворум собран', kk: 'Кворум жиналды', en: 'Quorum reached', zh: '已达到法定人数' },
    body: {
      ru: 'Лот «{{title}}»: допущено участников — {{admitted}} при кворуме {{quorum}}. Очная сессия начнётся {{when}} (время Алматы).',
      kk: '«{{title}}» лоты: жіберілген қатысушылар — {{admitted}}, кворум {{quorum}}. Бетпе-бет сессия {{when}} басталады (Алматы уақыты).',
      en: 'Lot “{{title}}”: {{admitted}} participants admitted, the quorum is {{quorum}}. The live session starts {{when}} (Almaty time).',
      zh: '拍品“{{title}}”：已准入{{admitted}}名参与者（法定人数{{quorum}}）。现场竞价将于{{when}}开始（阿拉木图时间）。',
    },
  },
  AUCTION_NO_QUORUM: {
    title: { ru: 'Торги отменены: нет кворума', kk: 'Сауда болмайды: кворум жоқ', en: 'Auction cancelled: no quorum', zh: '拍卖取消：未达法定人数' },
    body: {
      ru: 'Лот «{{title}}»: подано заявок — {{admitted}} из {{quorum}} необходимых. Аванс возвращается на карту автоматически.',
      kk: '«{{title}}» лоты: қажетті {{quorum}} өтінімнің {{admitted}} өтінімі ғана берілді. Аванс картаға автоматты түрде қайтарылады.',
      en: 'Lot “{{title}}”: {{admitted}} applications of the {{quorum}} required. Your advance is returned to your card automatically.',
      zh: '拍品“{{title}}”：仅有{{admitted}}份报名，需要{{quorum}}份。预付款将自动退回银行卡。',
    },
  },
  AUCTION_NO_QUORUM_SELLER: {
    title: { ru: 'Торги отменены: нет кворума', kk: 'Сауда болмайды: кворум жоқ', en: 'Auction cancelled: no quorum', zh: '拍卖取消：未达法定人数' },
    body: {
      ru: 'Лот «{{title}}»: подано заявок — {{admitted}} из {{quorum}} необходимых, торги не проводятся. Оплаченный гарантийный взнос возвращается полностью.',
      kk: '«{{title}}» лоты: қажетті {{quorum}} өтінімнің {{admitted}} өтінімі ғана берілді, сауда өткізілмейді. Төленген кепілдік жарна толық қайтарылады.',
      en: 'Lot “{{title}}”: {{admitted}} applications of the {{quorum}} required, so the auction is not held. A paid guarantee deposit is returned in full.',
      zh: '拍品“{{title}}”：仅有{{admitted}}份报名，需要{{quorum}}份，拍卖不举行。已缴纳的卖方保证金将全额退还。',
    },
  },
  AUCTION_STARTED_FIXED: {
    title: { ru: 'Очная сессия началась', kk: 'Бетпе-бет сессия басталды', en: 'The live session has started', zh: '现场竞价已开始' },
    body: {
      ru: 'Лот «{{title}}»: лидер — Участник {{no}} с ценой {{price}}, зафиксированной на спуске. Следующая ставка {{next}}.',
      kk: '«{{title}}» лоты: көшбасшы — {{no}}-қатысушы, төмендеу кезінде бекітілген баға {{price}}. Келесі бәс {{next}}.',
      en: 'Lot “{{title}}”: the leader is Participant {{no}} at {{price}} fixed on the descent. Next bid {{next}}.',
      zh: '拍品“{{title}}”：领先者为参与者{{no}}，降价阶段锁定价格{{price}}。下一口价{{next}}。',
    },
  },
  DEAL_SELLER_AGREED: {
    title: {
      ru: 'Продавец согласился',
      kk: 'Сатушы келісті',
      en: 'The seller agreed',
      zh: '卖家已同意',
    },
    body: {
      ru: 'Продавец согласен продать «{{title}}» за {{price}}. Контакты открыты в кабинете. Срок у нотариуса до {{until}}.',
      kk: 'Сатушы «{{title}}» лотын {{price}} сомаға сатуға келісті. Байланыс деректері кабинетте ашық. Нотариустағы мерзім {{until}} дейін.',
      en: 'The seller agreed to sell “{{title}}” for {{price}}. Contacts are open in your account. Notary term until {{until}}.',
      zh: '卖家同意以 {{price}} 出售“{{title}}”。联系方式已在个人中心开放。公证期限至 {{until}}。',
    },
  },
  DEAL_AGREED_SELLER: {
    title: {
      ru: 'Вы согласились продать',
      kk: 'Сіз сатуға келістіңіз',
      en: 'You agreed to sell',
      zh: '您已同意出售',
    },
    body: {
      ru: 'Сделка по «{{title}}» за {{price}}. Контакты покупателя открыты в кабинете. Срок у нотариуса до {{until}}.',
      kk: '«{{title}}» бойынша мәміле, {{price}}. Сатып алушының байланыс деректері кабинетте ашық. Нотариустағы мерзім {{until}} дейін.',
      en: 'Deal for “{{title}}” at {{price}}. The buyer’s contacts are open in your account. Notary term until {{until}}.',
      zh: '“{{title}}”交易，价格 {{price}}。买家联系方式已在个人中心开放。公证期限至 {{until}}。',
    },
  },
  DEAL_SELLER_SILENT: {
    title: {
      ru: 'Аккаунт заморожен: ответьте по сделке',
      kk: 'Аккаунт тоңазытылды: мәміле бойынша жауап беріңіз',
      en: 'Account frozen: reply to the deal',
      zh: '账户已冻结：请答复交易',
    },
    body: {
      ru: 'Вы не ответили по лоту «{{title}}» за 24 часа. Ответьте до {{until}}, иначе аккаунт будет заблокирован навсегда.',
      kk: 'Сіз «{{title}}» лоты бойынша 24 сағатта жауап бермедіңіз. {{until}} дейін жауап беріңіз, әйтпесе аккаунт біржола бұғатталады.',
      en: 'You did not reply about lot “{{title}}” within 24 hours. Reply by {{until}} or your account will be banned permanently.',
      zh: '您未在24小时内答复拍品“{{title}}”。请在 {{until}} 前答复，否则账户将被永久封禁。',
    },
  },
  DEAL_SELLER_REFUSED: {
    title: {
      ru: 'Продажа не состоялась',
      kk: 'Сату өтпеді',
      en: 'The sale did not happen',
      zh: '出售未成交',
    },
    body: {
      ru: 'Продавец не продаёт «{{title}}». Ваш аванс возвращается на карту.',
      kk: 'Сатушы «{{title}}» лотын сатпайды. Авансыңыз картаға қайтарылады.',
      en: 'The seller is not selling “{{title}}”. Your advance is being returned to your card.',
      zh: '卖家不再出售“{{title}}”。您的预付款将退回银行卡。',
    },
  },
  DEAL_SELLER_BANNED: {
    title: {
      ru: 'Аккаунт заблокирован',
      kk: 'Аккаунт бұғатталды',
      en: 'Account banned',
      zh: '账户已封禁',
    },
    body: {
      ru: 'Вы отказались или не ответили по лоту «{{title}}». Аккаунт заблокирован, актив на карантине до {{until}}.',
      kk: 'Сіз «{{title}}» лоты бойынша бас тарттыңыз немесе жауап бермедіңіз. Аккаунт бұғатталды, актив {{until}} дейін карантинде.',
      en: 'You refused or did not reply about lot “{{title}}”. Your account is banned and the asset is on hold until {{until}}.',
      zh: '您拒绝或未答复拍品“{{title}}”。账户已封禁，该资产至 {{until}} 禁止上架。',
    },
  },
  DEAL_UNDER_REVIEW: {
    title: {
      ru: 'Сделка на проверке',
      kk: 'Мәміле тексеруде',
      en: 'Deal under review',
      zh: '交易审核中',
    },
    body: {
      ru: 'По сделке «{{title}}» истёк срок или получен отказ. Администратор свяжется с вами.',
      kk: '«{{title}}» мәмілесі бойынша мерзім өтті немесе бас тарту алынды. Әкімші сізбен байланысады.',
      en: 'The term for “{{title}}” expired or a refusal was received. The administrator will contact you.',
      zh: '交易“{{title}}”已过期或收到拒绝。管理员将联系您。',
    },
  },
  DEAL_MEETING_SET: {
    title: {
      ru: 'Назначена встреча у нотариуса',
      kk: 'Нотариуста кездесу тағайындалды',
      en: 'Meeting at the notary scheduled',
      zh: '已安排公证处会面',
    },
    body: {
      ru: '{{title}}: {{at}}, нотариус {{notary}}, адрес {{address}}.',
      kk: '{{title}}: {{at}}, нотариус {{notary}}, мекенжай {{address}}.',
      en: '{{title}}: {{at}}, notary {{notary}}, address {{address}}.',
      zh: '{{title}}：{{at}}，公证员 {{notary}}，地址 {{address}}。',
    },
  },
  DEAL_NOTARY_SIGNED: {
    title: {
      ru: 'Договор подписан',
      kk: 'Шартқа қол қойылды',
      en: 'Contract signed',
      zh: '合同已签署',
    },
    body: {
      ru: 'Подтвердите завершение сделки «{{title}}» в кабинете.',
      kk: '«{{title}}» мәмілесінің аяқталғанын кабинетте растаңыз.',
      en: 'Confirm the completion of the deal for “{{title}}” in your account.',
      zh: '请在个人中心确认交易“{{title}}”已完成。',
    },
  },
  DEAL_TERM_EXTENDED: {
    title: {
      ru: 'Срок сделки продлён',
      kk: 'Мәміле мерзімі ұзартылды',
      en: 'Deal deadline extended',
      zh: '交易期限已延长',
    },
    body: {
      ru: 'Новый срок у нотариуса по «{{title}}»: до {{until}}.',
      kk: '«{{title}}» бойынша нотариустағы жаңа мерзім: {{until}} дейін.',
      en: 'New notary term for “{{title}}”: until {{until}}.',
      zh: '“{{title}}”的新公证期限：至 {{until}}。',
    },
  },
  DEAL_BUYER_DEFAULTED: {
    title: {
      ru: 'Сделка отменена, удержан штраф',
      kk: 'Мәміле бұзылды, айыппұл ұсталды',
      en: 'Deal cancelled, penalty withheld',
      zh: '交易已取消，已扣罚款',
    },
    body: {
      ru: 'По лоту «{{title}}» удержан штраф {{amount}}. Доступ к аккаунту ограничен.',
      kk: '«{{title}}» лоты бойынша {{amount}} айыппұл ұсталды. Аккаунтқа қолжетімділік шектелді.',
      en: 'A penalty of {{amount}} was withheld for lot “{{title}}”. Your account access is restricted.',
      zh: '拍品“{{title}}”已扣除罚款 {{amount}}。账户访问受限。',
    },
  },
  DEAL_BUYER_DEFAULT_SELLER: {
    title: {
      ru: 'Покупатель не выполнил сделку',
      kk: 'Сатып алушы мәмілені орындамады',
      en: 'The buyer failed to complete the deal',
      zh: '买家未履行交易',
    },
    body: {
      ru: 'По лоту «{{title}}» вам начислена компенсация {{amount}}. Лот будет предложен следующему покупателю или вернётся на модерацию.',
      kk: '«{{title}}» лоты бойынша сізге {{amount}} өтемақы есептелді. Лот келесі сатып алушыға ұсынылады немесе модерацияға қайтады.',
      en: 'Compensation of {{amount}} was credited to you for lot “{{title}}”. The lot will be offered to the next buyer or return to moderation.',
      zh: '拍品“{{title}}”已向您发放补偿 {{amount}}。该拍品将提供给下一位买家或退回审核。',
    },
  },
  DEAL_COMPLETED: {
    title: {
      ru: 'Сделка завершена',
      kk: 'Мәміле аяқталды',
      en: 'Deal completed',
      zh: '交易已完成',
    },
    body: {
      ru: 'Сделка по «{{title}}» за {{price}} завершена. Поздравляем!',
      kk: '«{{title}}» бойынша {{price}} мәмілесі аяқталды. Құттықтаймыз!',
      en: 'The deal for “{{title}}” at {{price}} is completed. Congratulations!',
      zh: '“{{title}}”以 {{price}} 成交，交易已完成。恭喜！',
    },
  },
  DEAL_COMPLETED_SELLER: {
    title: {
      ru: 'Сделка завершена',
      kk: 'Мәміле аяқталды',
      en: 'Deal completed',
      zh: '交易已完成',
    },
    body: {
      ru: 'Сделка по «{{title}}» завершена. Комиссия {{fee}}. Вам доступно к выводу {{amount}}.',
      kk: '«{{title}}» бойынша мәміле аяқталды. Комиссия {{fee}}. Сізге шығаруға {{amount}} қолжетімді.',
      en: 'The deal for “{{title}}” is completed. Fee {{fee}}. {{amount}} is available for withdrawal.',
      zh: '“{{title}}”交易已完成。佣金 {{fee}}。可提现 {{amount}}。',
    },
  },
  DEAL_COMPLETED_FEE_DEBT: {
    title: {
      ru: 'Сделка завершена: нужна доплата комиссии',
      kk: 'Мәміле аяқталды: комиссияны қосымша төлеу керек',
      en: 'Deal completed: fee top-up needed',
      zh: '交易已完成：需补缴佣金',
    },
    body: {
      ru: 'Комиссия {{fee}} по «{{title}}» больше аванса и гарантийного взноса. Долг {{amount}} оплачивается у нотариуса.',
      kk: '«{{title}}» бойынша {{fee}} комиссия аванс мен кепілдік жарнадан көп. {{amount}} қарыз нотариуста төленеді.',
      en: 'The fee {{fee}} for “{{title}}” is larger than the advance and the guarantee deposit. The debt of {{amount}} is paid at the notary.',
      zh: '“{{title}}”的佣金 {{fee}} 高于预付款与卖方保证金之和。欠款 {{amount}} 须在公证处支付。',
    },
  },
  BACKUP_OFFER: {
    title: {
      ru: 'Вам предложен лот',
      kk: 'Сізге лот ұсынылды',
      en: 'A lot is offered to you',
      zh: '向您提供拍品',
    },
    body: {
      ru: 'Победитель не выполнил сделку. Вы можете купить «{{title}}» за {{price}}. Ответьте до {{until}}.',
      kk: 'Жеңімпаз мәмілені орындамады. Сіз «{{title}}» лотын {{price}} сомаға сатып ала аласыз. {{until}} дейін жауап беріңіз.',
      en: 'The winner failed to complete the deal. You can buy “{{title}}” for {{price}}. Reply by {{until}}.',
      zh: '得主未履行交易。您可以以 {{price}} 购买“{{title}}”。请在 {{until}} 前答复。',
    },
  },
  BACKUP_OFFER_ACCEPTED: {
    title: {
      ru: 'Новый покупатель',
      kk: 'Жаңа сатып алушы',
      en: 'New buyer',
      zh: '新买家',
    },
    body: {
      ru: 'Следующий покупатель согласен купить «{{title}}» за {{price}}. Ответьте в кабинете в течение {{hours}} часов.',
      kk: 'Келесі сатып алушы «{{title}}» лотын {{price}} сомаға алуға келісті. Кабинетте {{hours}} сағат ішінде жауап беріңіз.',
      en: 'The next buyer agreed to buy “{{title}}” for {{price}}. Reply in your account within {{hours}} hours.',
      zh: '下一位买家同意以 {{price}} 购买“{{title}}”。请在 {{hours}} 小时内于个人中心答复。',
    },
  },
  LOT_RELISTED: {
    title: {
      ru: 'Лот возвращён на модерацию',
      kk: 'Лот модерацияға қайтарылды',
      en: 'The lot returned to moderation',
      zh: '拍品已退回审核',
    },
    body: {
      ru: 'Сделка по «{{title}}» не состоялась не по вашей вине. Заявка снова на проверке.',
      kk: '«{{title}}» бойынша мәміле сіздің кінәңізсіз өтпеді. Өтінім қайтадан тексеруде.',
      en: 'The deal for “{{title}}” failed through no fault of yours. Your application is under review again.',
      zh: '“{{title}}”交易失败，并非您的责任。申请已重新进入审核。',
    },
  },
  LISTING_FEE_PAID: {
    title: {
      ru: 'Гарантийный взнос оплачен',
      kk: 'Кепілдік жарна төленді',
      en: 'Guarantee deposit paid',
      zh: '卖方保证金已支付',
    },
    body: {
      ru: 'Взнос {{amount}} по лоту «{{title}}» получен и заморожен на вашем балансе. Теперь лот можно отправить на модерацию.',
      kk: '«{{title}}» лоты бойынша {{amount}} жарна алынып, балансыңызда бұғатталды. Енді лотты модерацияға жіберуге болады.',
      en: 'The guarantee deposit of {{amount}} for the lot “{{title}}” is received and frozen on your balance. You can now submit the lot for moderation.',
      zh: '拍品“{{title}}”的保证金 {{amount}} 已收到并冻结在您的余额中。现在可以提交审核。',
    },
  },
  LISTING_FEE_PAYMENT_FAILED: {
    title: {
      ru: 'Оплата гарантийного взноса не прошла',
      kk: 'Кепілдік жарнаның төлемі өтпеді',
      en: 'Guarantee deposit payment failed',
      zh: '卖方保证金支付未成功',
    },
    body: {
      ru: 'Лот «{{title}}». Деньги не списаны, попробуйте ещё раз.',
      kk: '«{{title}}» лоты. Ақша есептен шығарылмады, қайталап көріңіз.',
      en: 'Lot “{{title}}”. No money was charged, please try again.',
      zh: '拍品“{{title}}”。未扣款，请重试。',
    },
  },
  LISTING_FEE_REFUNDED: {
    title: {
      ru: 'Гарантийный взнос возвращается',
      kk: 'Кепілдік жарна қайтарылып жатыр',
      en: 'Guarantee deposit is being returned',
      zh: '卖方保证金正在退还',
    },
    body: {
      ru: 'Возвращаем взнос {{amount}} на вашу карту. Лот «{{title}}».',
      kk: '{{amount}} жарнаны картаңызға қайтарып жатырмыз. Лот «{{title}}».',
      en: 'We are returning the guarantee deposit of {{amount}} to your card. Lot “{{title}}”.',
      zh: '正在将保证金 {{amount}} 退回您的银行卡。拍品“{{title}}”。',
    },
  },
  LISTING_FEE_REFUND_DONE: {
    title: {
      ru: 'Гарантийный взнос возвращён',
      kk: 'Кепілдік жарна қайтарылды',
      en: 'Guarantee deposit refunded',
      zh: '卖方保证金已退还',
    },
    body: {
      ru: 'Банк подтвердил возврат взноса {{amount}}. Лот «{{title}}».',
      kk: 'Банк {{amount}} жарнаның қайтарылғанын растады. Лот «{{title}}».',
      en: 'The bank confirmed the refund of the guarantee deposit of {{amount}}. Lot “{{title}}”.',
      zh: '银行已确认退还保证金 {{amount}}。拍品“{{title}}”。',
    },
  },
  LISTING_FEE_FORFEITED: {
    title: {
      ru: 'Гарантийный взнос удержан',
      kk: 'Кепілдік жарна ұсталды',
      en: 'Guarantee deposit kept',
      zh: '卖方保证金已扣留',
    },
    body: {
      ru: 'Продажа «{{title}}» не состоялась по вашей инициативе, поэтому взнос {{amount}} не возвращается.',
      kk: '«{{title}}» сатылымы сіздің бастамаңызбен өтпеді, сондықтан {{amount}} жарна қайтарылмайды.',
      en: 'The sale of “{{title}}” did not happen at your initiative, so the guarantee deposit of {{amount}} is not returned.',
      zh: '“{{title}}”因您的原因未能成交，保证金 {{amount}} 不予退还。',
    },
  },
  LISTING_FEE_APPLIED: {
    title: {
      ru: 'Взнос засчитан в комиссию',
      kk: 'Жарна комиссияға есептелді',
      en: 'Guarantee deposit counted towards the fee',
      zh: '保证金已抵扣佣金',
    },
    body: {
      ru: '«{{title}}»: комиссия {{fee}}. Из взноса: {{fromListing}}, из аванса: {{fromDeposit}}. К выводу: {{amount}}.',
      kk: '«{{title}}»: комиссия {{fee}}. Жарнадан: {{fromListing}}, аванстан: {{fromDeposit}}. Шығаруға: {{amount}}.',
      en: '“{{title}}”: fee {{fee}}. From the guarantee deposit: {{fromListing}}, from the advance: {{fromDeposit}}. Available for withdrawal: {{amount}}.',
      zh: '“{{title}}”：佣金 {{fee}}。保证金抵扣：{{fromListing}}，预付款抵扣：{{fromDeposit}}。可提现：{{amount}}。',
    },
  },
  SELLER_REFUSAL_COMPENSATION: {
    title: {
      ru: 'Вам начислена компенсация',
      kk: 'Сізге өтемақы есептелді',
      en: 'Compensation credited',
      zh: '已向您发放补偿',
    },
    body: {
      ru: 'Продавец «{{title}}» отказался от сделки. Вам начислена компенсация {{amount}} — она доступна к выводу в кошельке.',
      kk: '«{{title}}» сатушысы мәміледен бас тартты. Сізге {{amount}} өтемақы есептелді — ол әмиянда шығаруға қолжетімді.',
      en: 'The seller of “{{title}}” refused the deal. You have been credited {{amount}} in compensation, available for withdrawal in your wallet.',
      zh: '“{{title}}”的卖方拒绝成交。已向您发放补偿 {{amount}}，可在钱包中提现。',
    },
  },
  BANK_ACCREDITED: {
    title: {
      ru: 'Организация отмечена как банк',
      kk: 'Ұйым банк ретінде белгіленді',
      en: 'The organization is marked as a bank',
      zh: '机构已被标记为银行',
    },
    body: {
      ru: '«{{company}}» аккредитован как банк (лицензия № {{licenseNo}}). Лоты банка не платят гарантийный взнос, доступны основания «залоговое имущество» и «имущество на балансе банка».',
      kk: '«{{company}}» банк ретінде аккредиттелді (лицензия № {{licenseNo}}). Банк лоттары кепілдік жарнаны төлемейді, «кепіл мүлкі» және «банк балансындағы мүлік» негіздері қолжетімді.',
      en: '“{{company}}” is accredited as a bank (licence No. {{licenseNo}}). The bank’s lots pay no guarantee deposit; the “pledged property” and “bank-owned property” bases are available.',
      zh: '“{{company}}”已认证为银行（许可证号 {{licenseNo}}）。银行拍品免卖方保证金，可使用“抵押财产”和“银行自有财产”依据。',
    },
  },
  BANK_REVOKED: {
    title: {
      ru: 'Статус банка снят',
      kk: 'Банк мәртебесі алынды',
      en: 'Bank status revoked',
      zh: '银行身份已取消',
    },
    body: {
      ru: '«{{company}}» больше не отмечен как банк: {{reason}}. Новые лоты платят гарантийный взнос, основание «залог» недоступно.',
      kk: '«{{company}}» енді банк ретінде белгіленбейді: {{reason}}. Жаңа лоттар кепілдік жарнаны төлейді, «кепіл» негізі қолжетімсіз.',
      en: '“{{company}}” is no longer marked as a bank: {{reason}}. New lots pay the guarantee deposit; the “pledge” basis is not available.',
      zh: '“{{company}}”已不再标记为银行：{{reason}}。新拍品需支付卖方保证金，无法使用“抵押”依据。',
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
  AUCTION_STARTED_FIXED: {
    ru: 'JSO: очная сессия по лоту «{{title}}» началась. Лидер — Участник {{no}} с ценой {{price}}, следующая ставка {{next}}.',
    kk: 'JSO: «{{title}}» лоты бойынша бетпе-бет сессия басталды. Көшбасшы — {{no}}-қатысушы, баға {{price}}, келесі бәс {{next}}.',
    en: 'JSO: the live session for “{{title}}” has started. Leader: Participant {{no}} at {{price}}; next bid {{next}}.',
    zh: 'JSO：拍品“{{title}}”现场竞价已开始。领先者：参与者{{no}}，价格{{price}}，下一口价{{next}}。',
  },
  AUCTION_READY: {
    ru: 'JSO: кворум по лоту «{{title}}» собран ({{admitted}} из {{quorum}}). Очная сессия {{when}} (время Алматы).',
    kk: 'JSO: «{{title}}» лоты бойынша кворум жиналды ({{admitted}}/{{quorum}}). Бетпе-бет сессия {{when}} (Алматы уақыты).',
    en: 'JSO: quorum reached for “{{title}}” ({{admitted}} of {{quorum}}). Live session {{when}} (Almaty time).',
    zh: 'JSO：拍品“{{title}}”已达法定人数（{{admitted}}/{{quorum}}）。现场竞价{{when}}（阿拉木图时间）。',
  },
  AUCTION_NO_QUORUM: {
    ru: 'JSO: торги по лоту «{{title}}» отменены — нет кворума ({{admitted}} из {{quorum}}). Аванс возвращается на карту.',
    kk: 'JSO: «{{title}}» лоты бойынша сауда болмайды — кворум жоқ ({{admitted}}/{{quorum}}). Аванс картаға қайтарылады.',
    en: 'JSO: the auction for “{{title}}” is cancelled — no quorum ({{admitted}} of {{quorum}}). Your advance is being returned.',
    zh: 'JSO：拍品“{{title}}”拍卖取消——未达法定人数（{{admitted}}/{{quorum}}）。预付款将退回银行卡。',
  },
  AUCTION_NO_QUORUM_SELLER: {
    ru: 'JSO: торги по лоту «{{title}}» отменены — нет кворума ({{admitted}} из {{quorum}}). Гарантийный взнос возвращается.',
    kk: 'JSO: «{{title}}» лоты бойынша сауда болмайды — кворум жоқ ({{admitted}}/{{quorum}}). Кепілдік жарна қайтарылады.',
    en: 'JSO: the auction for “{{title}}” is cancelled — no quorum ({{admitted}} of {{quorum}}). Your guarantee deposit is being returned.',
    zh: 'JSO：拍品“{{title}}”拍卖取消——未达法定人数（{{admitted}}/{{quorum}}）。卖方保证金将退还。',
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
  DEAL_SELLER_AGREED: {
    ru: 'JSO: продавец согласен продать «{{title}}». Контакты в кабинете. Срок у нотариуса до {{until}}.',
    kk: 'JSO: сатушы «{{title}}» лотын сатуға келісті. Байланыс деректері кабинетте. Нотариустағы мерзім {{until}} дейін.',
    en: 'JSO: the seller agreed to sell “{{title}}”. Contacts are in your account. Notary term until {{until}}.',
    zh: 'JSO：卖家同意出售“{{title}}”。联系方式见个人中心。公证期限至 {{until}}。',
  },
  DEAL_SELLER_SILENT: {
    ru: 'JSO: вы не ответили по лоту «{{title}}». Аккаунт заморожен. Ответьте до {{until}}, иначе блокировка навсегда.',
    kk: 'JSO: сіз «{{title}}» лоты бойынша жауап бермедіңіз. Аккаунт тоңазытылды. {{until}} дейін жауап беріңіз, әйтпесе біржола бұғатталады.',
    en: 'JSO: you did not reply about lot “{{title}}”. Account frozen. Reply by {{until}} or you will be banned permanently.',
    zh: 'JSO：您未答复拍品“{{title}}”。账户已冻结。请在 {{until}} 前答复，否则将被永久封禁。',
  },
  DEAL_SELLER_REFUSED: {
    ru: 'JSO: продажа «{{title}}» не состоялась. Аванс возвращается на карту.',
    kk: 'JSO: «{{title}}» сатылымы өтпеді. Аванс картаға қайтарылады.',
    en: 'JSO: the sale of “{{title}}” did not happen. The advance is being returned to your card.',
    zh: 'JSO：“{{title}}”出售未成交。预付款将退回银行卡。',
  },
  DEAL_SELLER_BANNED: {
    ru: 'JSO: аккаунт заблокирован из-за отказа или молчания по лоту «{{title}}».',
    kk: 'JSO: «{{title}}» лоты бойынша бас тарту немесе үнсіздік салдарынан аккаунт бұғатталды.',
    en: 'JSO: your account is banned because of a refusal or silence on lot “{{title}}”.',
    zh: 'JSO：因拍品“{{title}}”拒绝或未答复，账户已封禁。',
  },
  DEAL_MEETING_SET: {
    ru: 'JSO: встреча у нотариуса {{at}}, {{notary}}, {{address}}.',
    kk: 'JSO: нотариуста кездесу {{at}}, {{notary}}, {{address}}.',
    en: 'JSO: meeting at the notary {{at}}, {{notary}}, {{address}}.',
    zh: 'JSO：公证处会面 {{at}}，{{notary}}，{{address}}。',
  },
  DEAL_NOTARY_SIGNED: {
    ru: 'JSO: договор по «{{title}}» подписан. Подтвердите завершение в кабинете.',
    kk: 'JSO: «{{title}}» бойынша шартқа қол қойылды. Аяқталғанын кабинетте растаңыз.',
    en: 'JSO: the contract for “{{title}}” is signed. Confirm completion in your account.',
    zh: 'JSO：“{{title}}”合同已签署。请在个人中心确认完成。',
  },
  DEAL_TERM_EXTENDED: {
    ru: 'JSO: срок сделки по «{{title}}» продлён до {{until}}.',
    kk: 'JSO: «{{title}}» бойынша мәміле мерзімі {{until}} дейін ұзартылды.',
    en: 'JSO: the deal deadline for “{{title}}” is extended until {{until}}.',
    zh: 'JSO：“{{title}}”交易期限延长至 {{until}}。',
  },
  DEAL_BUYER_DEFAULTED: {
    ru: 'JSO: сделка по «{{title}}» отменена. Удержан штраф {{amount}}.',
    kk: 'JSO: «{{title}}» бойынша мәміле бұзылды. {{amount}} айыппұл ұсталды.',
    en: 'JSO: the deal for “{{title}}” is cancelled. A penalty of {{amount}} was withheld.',
    zh: 'JSO：“{{title}}”交易已取消。已扣除罚款 {{amount}}。',
  },
  DEAL_BUYER_DEFAULT_SELLER: {
    ru: 'JSO: покупатель не выполнил сделку по «{{title}}». Вам начислено {{amount}}.',
    kk: 'JSO: сатып алушы «{{title}}» бойынша мәмілені орындамады. Сізге {{amount}} есептелді.',
    en: 'JSO: the buyer failed to complete the deal for “{{title}}”. You received {{amount}}.',
    zh: 'JSO：买家未履行“{{title}}”交易。已向您发放 {{amount}}。',
  },
  DEAL_COMPLETED_SELLER: {
    ru: 'JSO: сделка по «{{title}}» завершена. К выводу {{amount}}.',
    kk: 'JSO: «{{title}}» бойынша мәміле аяқталды. Шығаруға {{amount}}.',
    en: 'JSO: the deal for “{{title}}” is completed. {{amount}} available for withdrawal.',
    zh: 'JSO：“{{title}}”交易已完成。可提现 {{amount}}。',
  },
  DEAL_COMPLETED_FEE_DEBT: {
    ru: 'JSO: сделка по «{{title}}» завершена. Доплата комиссии {{amount}} у нотариуса.',
    kk: 'JSO: «{{title}}» бойынша мәміле аяқталды. Комиссияны қосымша төлеу {{amount}} нотариуста.',
    en: 'JSO: the deal for “{{title}}” is completed. Fee top-up of {{amount}} at the notary.',
    zh: 'JSO：“{{title}}”交易已完成。需在公证处补缴佣金 {{amount}}。',
  },
  BACKUP_OFFER: {
    ru: 'JSO: вам предложен лот «{{title}}» за {{price}}. Ответьте в кабинете до {{until}}.',
    kk: 'JSO: сізге «{{title}}» лоты {{price}} сомаға ұсынылды. Кабинетте {{until}} дейін жауап беріңіз.',
    en: 'JSO: the lot “{{title}}” is offered to you for {{price}}. Reply in your account by {{until}}.',
    zh: 'JSO：向您提供拍品“{{title}}”，价格 {{price}}。请在 {{until}} 前于个人中心答复。',
  },
  BACKUP_OFFER_ACCEPTED: {
    ru: 'JSO: новый покупатель по «{{title}}» за {{price}}. Ответьте в кабинете за {{hours}} ч.',
    kk: 'JSO: «{{title}}» бойынша жаңа сатып алушы, {{price}}. Кабинетте {{hours}} сағат ішінде жауап беріңіз.',
    en: 'JSO: new buyer for “{{title}}” at {{price}}. Reply in your account within {{hours}} h.',
    zh: 'JSO：“{{title}}”新买家，价格 {{price}}。请在 {{hours}} 小时内于个人中心答复。',
  },
} satisfies MessageTree;
