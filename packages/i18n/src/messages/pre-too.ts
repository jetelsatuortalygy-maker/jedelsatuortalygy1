import type { MessageTree } from '../types';

/**
 * Stage 16 («до ТОО», docs/09 §3): the buyer's advance, the guarantee deposit, the commission and the settlement with
 * the seller, the notary, the postponement of an auction and the company on the site. Terms: ru «аванс» /
 * «гарантийный взнос», kk «аванс» / «кепілдік жарна», en «advance» / «guarantee deposit», zh «预付款» / «卖方保证金».
 */
export const pt = {
  advance: {
    title: { ru: 'Аванс за участие', kk: 'Қатысу авансы', en: 'Participation advance', zh: '参拍预付款' },
    counted: {
      ru: 'Засчитывается в цену, если вы победите. Проигравшим возвращается сразу после торгов.',
      kk: 'Жеңсеңіз, бағаға есептеледі. Жеңілгендерге сауда біткен соң бірден қайтарылады.',
      en: 'Counts towards the price if you win. Returned to the others right after the auction.',
      zh: '中拍后计入成交价；未中拍者在拍卖结束后立即退还。',
    },
    /** A percent advance (the MVP rule) while payments go by requisites: the money comes back to the balance, not a card. */
    percentHintBalance: {
      ru: '10% от стартовой цены. Замораживается на вашем кошельке до конца торгов; если вы не победили, сразу возвращается на баланс в кабинете.',
      kk: 'Бастапқы бағаның 10%-ы. Сауда аяқталғанша әмияныңызда бұғатталып тұрады; жеңбесеңіз, кабинеттегі балансқа бірден қайтарылады.',
      en: '10% of the start price. It is frozen in your wallet until the auction ends; if you do not win, it goes back to the balance in your account at once.',
      zh: '起拍价的10%。拍卖结束前冻结在您的钱包中；若未中拍，将立即退回到个人中心的余额。',
    },
    refundTerms: {
      ru: 'Торги перенесли — можно выйти и вернуть аванс. Торги не состоялись — аванс возвращается полностью.',
      kk: 'Сауда ауыстырылса — шығып, авансты қайтаруға болады. Сауда өтпесе — аванс толық қайтарылады.',
      en: 'If the auction is postponed, you may leave and get the advance back. If it does not take place, the advance is returned in full.',
      zh: '拍卖延期时可退出并取回预付款；拍卖未举行则全额退还预付款。',
    },
  },
  postponed: {
    banner: {
      ru: 'Торги перенесены на {{when}}: заявок {{admitted}} из {{quorum}}. Перенос {{no}} из {{max}}.',
      kk: 'Сауда {{when}} күніне ауыстырылды: {{quorum}} өтінімнің {{admitted}}. Ауыстыру {{max}} реттің {{no}}.',
      en: 'The auction is postponed to {{when}}: {{admitted}} of {{quorum}} applications. Postponement {{no}} of {{max}}.',
      zh: '拍卖延期至{{when}}：报名{{admitted}}/{{quorum}}。第{{no}}次延期（最多{{max}}次）。',
    },
    bannerAdmin: {
      ru: 'Торги перенесены на {{when}}.',
      kk: 'Сауда {{when}} күніне ауыстырылды.',
      en: 'The auction is postponed to {{when}}.',
      zh: '拍卖延期至{{when}}。',
    },
    original: {
      ru: 'Исходная дата: {{when}}',
      kk: 'Бастапқы күні: {{when}}',
      en: 'Original date: {{when}}',
      zh: '原定日期：{{when}}',
    },
    priceHeld: {
      ru: 'Спуск остановлен: цена {{price}} держится до нового стопа заявок.',
      kk: 'Төмендеу тоқтатылды: {{price}} баға жаңа өтінім тоқтағанша сақталады.',
      en: 'The descent is stopped: the price of {{price}} holds until the new close of applications.',
      zh: '降价已停止：{{price}}的价格保持至新的报名截止。',
    },
    applicationsUntil: {
      ru: 'Заявки до {{until}}',
      kk: 'Өтінімдер {{until}} дейін',
      en: 'Applications until {{until}}',
      zh: '报名截止{{until}}',
    },
  },
  exit: {
    button: {
      ru: 'Выйти и вернуть аванс',
      kk: 'Шығып, авансты қайтару',
      en: 'Leave and get the advance back',
      zh: '退出并取回预付款',
    },
    title: { ru: 'Выйти из торгов?', kk: 'Саудадан шығасыз ба?', en: 'Leave the auction?', zh: '退出拍卖？' },
    text: {
      ru: 'Аванс {{amount}} вернётся сразу. Вернуться в эти торги можно только новой заявкой и новым авансом.',
      kk: '{{amount}} аванс бірден қайтарылады. Бұл саудаға тек жаңа өтініммен және жаңа авансқа қайта қатысуға болады.',
      en: 'The advance of {{amount}} is returned at once. You can come back to this auction only with a new application and a new advance.',
      zh: '预付款{{amount}}将立即退还。之后只能重新报名并再次缴纳预付款才能参加本场拍卖。',
    },
    getCode: {
      ru: 'Получить код по SMS',
      kk: 'SMS арқылы код алу',
      en: 'Get the SMS code',
      zh: '获取短信验证码',
    },
    codeSent: {
      ru: 'Код отправлен на ваш телефон.',
      kk: 'Код телефоныңызға жіберілді.',
      en: 'The code has been sent to your phone.',
      zh: '验证码已发送至您的手机。',
    },
    confirm: { ru: 'Подтвердить выход', kk: 'Шығуды растау', en: 'Confirm leaving', zh: '确认退出' },
    done: {
      ru: 'Вы вышли из торгов. Аванс возвращён.',
      kk: 'Сіз саудадан шықтыңыз. Аванс қайтарылды.',
      en: 'You have left the auction. The advance is returned.',
      zh: '您已退出拍卖，预付款已退还。',
    },
    fixer: {
      ru: 'Вы зафиксировали цену на спуске — эта ставка обязывающая, выйти нельзя.',
      kk: 'Сіз төмендеуде бағаны бекіттіңіз — бұл міндетті ұсыныс, шығуға болмайды.',
      en: 'You fixed the price on the descent: that bid is binding, so you cannot leave.',
      zh: '您已在降价阶段锁定价格，该出价具有约束力，无法退出。',
    },
    exited: {
      ru: 'Вышел после переноса',
      kk: 'Ауыстырудан кейін шықты',
      en: 'Left after the postponement',
      zh: '延期后退出',
    },
  },
  fee: {
    title: {
      ru: 'Комиссия {{pct}}%',
      kk: 'Комиссия {{pct}}%',
      en: '{{pct}}% commission',
      zh: '佣金{{pct}}%',
    },
    example: {
      ru: 'При продаже за {{price}} комиссия — {{fee}}. Она удерживается из гарантийного взноса, затем из аванса покупателя; если их не хватит, остаток вы доплатите у нотариуса.',
      kk: '{{price}} сомаға сатылса, комиссия — {{fee}}. Ол алдымен кепілдік жарнадан, сосын сатып алушы авансынан ұсталады; жетпесе, қалғанын нотариуста төлейсіз.',
      en: 'If sold for {{price}}, the commission is {{fee}}. It is taken from the guarantee deposit, then from the buyer’s advance; whatever is still missing you pay at the notary.',
      zh: '若以{{price}}成交，佣金为{{fee}}。先从卖方保证金扣除，再从买方预付款扣除；不足部分在公证处补缴。',
    },
    noChoice: {
      ru: 'Ставка одна для всех лотов.',
      kk: 'Мөлшерлеме барлық лотқа бірдей.',
      en: 'The rate is the same for every lot.',
      zh: '所有拍品费率相同。',
    },
  },
  settle: {
    title: {
      ru: 'Расчёт с продавцом',
      kk: 'Сатушымен есеп айырысу',
      en: 'Settlement with the seller',
      zh: '与卖方结算',
    },
    formula: {
      ru: 'Гарантийный взнос + аванс покупателя − комиссия',
      kk: 'Кепілдік жарна + сатып алушы авансы − комиссия',
      en: 'Guarantee deposit + buyer’s advance − commission',
      zh: '卖方保证金 + 买方预付款 − 佣金',
    },
    listing: { ru: 'Гарантийный взнос', kk: 'Кепілдік жарна', en: 'Guarantee deposit', zh: '卖方保证金' },
    advance: { ru: 'Аванс покупателя', kk: 'Сатып алушы авансы', en: 'Buyer’s advance', zh: '买方预付款' },
    fee: { ru: 'Комиссия', kk: 'Комиссия', en: 'Commission', zh: '佣金' },
    toSeller: {
      ru: 'К выплате продавцу',
      kk: 'Сатушыға төленеді',
      en: 'Paid to the seller',
      zh: '支付给卖方',
    },
    debt: {
      ru: 'К доплате у нотариуса',
      kk: 'Нотариуста қосымша төлем',
      en: 'To pay at the notary',
      zh: '在公证处补缴',
    },
    term: {
      ru: 'Срок сделки — {{days}} дней после согласия продавца.',
      kk: 'Мәміле мерзімі — сатушы келіскен соң {{days}} күн.',
      en: 'The deal is due within {{days}} days after the seller agrees.',
      zh: '交易须在卖方同意后{{days}}天内完成。',
    },
  },
  notary: {
    title: { ru: 'Нотариус', kk: 'Нотариус', en: 'Notary', zh: '公证人' },
    hint: {
      ru: 'Сделка у нотариуса — в течение {{days}} дней после согласия продавца. Точное время назначит администратор.',
      kk: 'Мәміле нотариуста — сатушы келіскен соң {{days}} күн ішінде. Нақты уақытты әкімші белгілейді.',
      en: 'The deal is at the notary within {{days}} days after the seller agrees. An administrator will set the exact time.',
      zh: '交易在卖方同意后{{days}}天内于公证处办理，具体时间由管理员安排。',
    },
    phone: { ru: 'Телефон', kk: 'Телефон', en: 'Phone', zh: '电话' },
    hours: { ru: 'Часы приёма', kk: 'Қабылдау уақыты', en: 'Office hours', zh: '办公时间' },
    map: { ru: 'Открыть на карте', kk: 'Картадан ашу', en: 'Open the map', zh: '在地图上查看' },
    empty: {
      ru: 'Нотариуса назначит администратор.',
      kk: 'Нотариусты әкімші тағайындайды.',
      en: 'An administrator will appoint the notary.',
      zh: '公证人将由管理员指定。',
    },
  },
  about: {
    title: { ru: 'О компании', kk: 'Компания туралы', en: 'About the company', zh: '关于公司' },
    home: {
      ru: 'Кто мы и как связаться',
      kk: 'Біз кімбіз және қалай байланысуға болады',
      en: 'Who we are and how to reach us',
      zh: '我们是谁以及如何联系我们',
    },
    more: {
      ru: 'Подробнее о компании',
      kk: 'Компания туралы толығырақ',
      en: 'More about the company',
      zh: '了解更多',
    },
    contacts: { ru: 'Контакты', kk: 'Байланыс', en: 'Contacts', zh: '联系方式' },
    address: { ru: 'Адрес', kk: 'Мекенжай', en: 'Address', zh: '地址' },
    phone: { ru: 'Телефон', kk: 'Телефон', en: 'Phone', zh: '电话' },
    email: { ru: 'Email', kk: 'Email', en: 'Email', zh: '邮箱' },
    hours: { ru: 'Часы работы', kk: 'Жұмыс уақыты', en: 'Working hours', zh: '工作时间' },
    whatsapp: { ru: 'WhatsApp', kk: 'WhatsApp', en: 'WhatsApp', zh: 'WhatsApp' },
    telegram: { ru: 'Telegram', kk: 'Telegram', en: 'Telegram', zh: 'Telegram' },
    map: { ru: 'Открыть на карте', kk: 'Картадан ашу', en: 'Open the map', zh: '在地图上查看' },
    requisites: { ru: 'Реквизиты', kk: 'Деректемелер', en: 'Company details', zh: '公司信息' },
    legalName: { ru: 'Наименование', kk: 'Атауы', en: 'Legal name', zh: '法定名称' },
    empty: {
      ru: 'Сведения о компании скоро появятся.',
      kk: 'Компания туралы мәлімет жақында пайда болады.',
      en: 'Company details will appear soon.',
      zh: '公司信息即将公布。',
    },
  },
  rules: {
    step2Postpone: {
      ru: 'Спуск цены. Цена снижается от базовой до минимальной ({{pct}}% базовой) равными ступенями. Любой допущенный участник может зафиксировать текущую цену — первый становится лидером. В момент стопа заявок проверяется кворум: нужно не меньше {{quorum}} допущенных, иначе торги переносятся на {{days}} дней, спуск останавливается на достигнутой цене, допуски и авансы сохраняются.',
      kk: 'Бағаның төмендеуі. Баға базалықтан ең төменгіге дейін ({{pct}}% базалық) бірдей сатылармен төмендейді. Кез келген жіберілген қатысушы ағымдағы бағаны бекіте алады — бірінші бекіткен көшбасшы болады. Өтінімдер тоқтатылғанда кворум тексеріледі: кемінде {{quorum}} жіберілген қатысушы қажет, әйтпесе сауда {{days}} күнге ауыстырылады, төмендеу жеткен бағада тоқтайды, рұқсаттар мен аванстар сақталады.',
      en: 'Price descent. The price goes down from the base to the minimum ({{pct}}% of the base) in equal steps. Any admitted participant can fix the current price — the first one becomes the leader. At the stop of applications the quorum is checked: at least {{quorum}} admitted participants, otherwise the auction moves by {{days}} days, the descent stops at the price reached, admissions and advances stay.',
      zh: '降价阶段。价格按相等幅度从基准价降至最低价（基准价的{{pct}}%）。任何获准入的参与者均可锁定当前价格，最先锁定者成为领先者。报名截止时检查法定人数：至少{{quorum}}名获准入参与者，否则拍卖延期{{days}}天，降价停在已达到的价格，准入资格与预付款保留。',
    },
    advance: {
      ru: 'Аванс за участие — {{amounts}}, но не больше {{pct}}% стартовой цены. Засчитывается в цену, проигравшим возвращается.',
      kk: 'Қатысу авансы — {{amounts}}, бірақ бастапқы бағаның {{pct}}%-ынан аспайды. Бағаға есептеледі, жеңілгендерге қайтарылады.',
      en: 'The participation advance is {{amounts}}, but no more than {{pct}}% of the start price. It counts towards the price and is returned to those who lose.',
      zh: '参拍预付款为{{amounts}}，但不超过起拍价的{{pct}}%。中拍计入成交价，未中拍退还。',
    },
    postpone: {
      ru: 'Если к стопу заявок участников меньше {{quorum}}, торги переносятся на {{days}} дней (не больше {{max}} раз); потом отменяются, авансы возвращаются.',
      kk: 'Өтінім тоқтағанда қатысушылар {{quorum}}-нан аз болса, сауда {{days}} күнге ауыстырылады ({{max}} реттен аспай); кейін тоқтатылып, аванстар қайтарылады.',
      en: 'If fewer than {{quorum}} participants are admitted at the close of applications, the auction moves by {{days}} days (at most {{max}} times); after that it is cancelled and the advances are returned.',
      zh: '报名截止时参拍人数少于{{quorum}}人，拍卖延期{{days}}天（最多{{max}}次）；之后取消并退还预付款。',
    },
    cancel: {
      ru: 'Если к стопу заявок участников меньше {{quorum}}, торги отменяются, авансы возвращаются.',
      kk: 'Өтінім тоқтағанда қатысушылар {{quorum}}-нан аз болса, сауда тоқтатылып, аванстар қайтарылады.',
      en: 'If fewer than {{quorum}} participants are admitted at the close of applications, the auction is cancelled and the advances are returned.',
      zh: '报名截止时参拍人数少于{{quorum}}人，拍卖取消并退还预付款。',
    },
  },
  admin: {
    settings: {
      applies: {
        ru: 'Изменения действуют для новых публикаций.',
        kk: 'Өзгерістер жаңа жарияланымдарға қолданылады.',
        en: 'Changes apply to new publications.',
        zh: '修改仅适用于新发布的拍品。',
      },
      advance: { ru: 'Аванс покупателя', kk: 'Сатып алушы авансы', en: 'Buyer’s advance', zh: '买方预付款' },
      mode: { ru: 'Как считать', kk: 'Қалай есептеу', en: 'How it is set', zh: '计算方式' },
      FIXED: { ru: 'Фиксированная сумма', kk: 'Тіркелген сома', en: 'Fixed amount', zh: '固定金额' },
      PERCENT: {
        ru: 'Процент от стартовой цены',
        kk: 'Бастапқы бағадан пайыз',
        en: 'Percent of the start price',
        zh: '起拍价百分比',
      },
      fixed: { ru: 'Сумма, ₸', kk: 'Сома, ₸', en: 'Amount, ₸', zh: '金额，₸' },
      byCategory: {
        ru: 'Своя сумма для вида актива, ₸ (пусто — общая)',
        kk: 'Актив түріне арналған сома, ₸ (бос — жалпы)',
        en: 'Own amount for a kind of asset, ₸ (empty = the general one)',
        zh: '按资产类别的金额，₸（留空=通用金额）',
      },
      cap: {
        ru: 'Не больше, % стартовой цены',
        kk: 'Ең көбі, бастапқы бағаның %',
        en: 'At most, % of the start price',
        zh: '上限（起拍价%）',
      },
      percent: { ru: 'Процент, %', kk: 'Пайыз, %', en: 'Percent, %', zh: '百分比，%' },
      guarantee: { ru: 'Гарантийный взнос', kk: 'Кепілдік жарна', en: 'Guarantee deposit', zh: '卖方保证金' },
      keepOnWithdrawal: {
        ru: 'Удерживать при снятии лота по просьбе продавца',
        kk: 'Лот сатушының өтінішімен алынса, ұстап қалу',
        en: 'Keep it when the lot is withdrawn at the seller’s request',
        zh: '卖方申请撤拍时扣留',
      },
      forfeitOnRefusal: {
        ru: 'Удерживать при отказе продавца после торгов (часть — победителю)',
        kk: 'Сатушы саудадан кейін бас тартса, ұстап қалу (бөлігі — жеңімпазға)',
        en: 'Keep it when the seller refuses after the auction (a share goes to the winner)',
        zh: '卖方拍后拒售时扣留（部分给中拍者）',
      },
      commission: { ru: 'Комиссия', kk: 'Комиссия', en: 'Commission', zh: '佣金' },
      feeRate: { ru: 'Ставка, %', kk: 'Мөлшерлеме, %', en: 'Rate, %', zh: '费率，%' },
      selfAds: {
        ru: 'Разрешить продавцу выбор 2% (своя реклама)',
        kk: 'Сатушыға 2% таңдауға рұқсат беру (өз жарнамасы)',
        en: 'Let the seller choose 2% (own advertising)',
        zh: '允许卖方选择2%（自行推广）',
      },
      deadlines: { ru: 'Сроки', kk: 'Мерзімдер', en: 'Deadlines', zh: '期限' },
      notaryDays: {
        ru: 'Срок сделки, дней',
        kk: 'Мәміле мерзімі, күн',
        en: 'Deal term, days',
        zh: '交易期限（天）',
      },
      quorum: {
        ru: 'Кворум и перенос',
        kk: 'Кворум және ауыстыру',
        en: 'Quorum and postponement',
        zh: '法定人数与延期',
      },
      quorumMin: {
        ru: 'Кворум, участников',
        kk: 'Кворум, қатысушы',
        en: 'Quorum, participants',
        zh: '法定人数',
      },
      action: { ru: 'Если кворума нет', kk: 'Кворум болмаса', en: 'Without a quorum', zh: '未达法定人数时' },
      POSTPONE: { ru: 'Переносить', kk: 'Ауыстыру', en: 'Postpone', zh: '延期' },
      CANCEL: { ru: 'Отменять', kk: 'Тоқтату', en: 'Cancel', zh: '取消' },
      postponeDays: {
        ru: 'На сколько дней переносить',
        kk: 'Неше күнге ауыстыру',
        en: 'Postpone by, days',
        zh: '延期天数',
      },
      maxPostpones: {
        ru: 'Сколько раз переносить',
        kk: 'Неше рет ауыстыру',
        en: 'Postponements at most',
        zh: '最多延期次数',
      },
      saved: { ru: 'Сохранено', kk: 'Сақталды', en: 'Saved', zh: '已保存' },
    },
    company: {
      title: {
        ru: 'Компания (для сайта)',
        kk: 'Компания (сайт үшін)',
        en: 'Company (for the site)',
        zh: '公司（网站展示）',
      },
      name: { ru: 'Название', kk: 'Атауы', en: 'Name', zh: '名称' },
      mapUrl: {
        ru: 'Ссылка на карту (https://…)',
        kk: 'Картаға сілтеме (https://…)',
        en: 'Map link (https://…)',
        zh: '地图链接（https://…）',
      },
      about: { ru: 'О нас', kk: 'Біз туралы', en: 'About us', zh: '关于我们' },
      status: {
        ru: 'Пометка о статусе (например, «ТОО в процессе регистрации»)',
        kk: 'Мәртебе белгісі (мысалы, «ЖШС тіркелу үстінде»)',
        en: 'Status note (e.g. «LLP being registered»)',
        zh: '状态说明（如“公司注册中”）',
      },
    },
    notary: {
      title: { ru: 'Нотариус по умолчанию', kk: 'Әдепкі нотариус', en: 'Default notary', zh: '默认公证人' },
      name: { ru: 'ФИО нотариуса', kk: 'Нотариустың аты-жөні', en: 'Notary’s full name', zh: '公证人姓名' },
      note: { ru: 'Примечание', kk: 'Ескертпе', en: 'Note', zh: '备注' },
      hint: {
        ru: 'Победитель видит эти данные сразу после торгов и в SMS. Встречу в сделке можно назначить у другого нотариуса.',
        kk: 'Жеңімпаз бұл деректерді саудадан кейін бірден және SMS-те көреді. Мәмілеге басқа нотариус тағайындауға болады.',
        en: 'The winner sees this right after the auction and in the SMS. A deal’s meeting may be set with another notary.',
        zh: '中拍者在拍卖结束后及短信中即可看到这些信息。交易会面可安排其他公证人。',
      },
    },
    postpone: {
      button: { ru: 'Перенести торги', kk: 'Сауданы ауыстыру', en: 'Postpone the auction', zh: '拍卖延期' },
      title: { ru: 'Перенести торги', kk: 'Сауданы ауыстыру', en: 'Postpone the auction', zh: '拍卖延期' },
      byDays: { ru: 'На сколько дней', kk: 'Неше күнге', en: 'By how many days', zh: '延期天数' },
      toDate: {
        ru: 'Или новое начало торгов',
        kk: 'Немесе сауданың жаңа басталуы',
        en: 'Or a new start of the session',
        zh: '或新的开拍时间',
      },
      reason: { ru: 'Причина', kk: 'Себебі', en: 'Reason', zh: '原因' },
      hint: {
        ru: 'Даты стопа заявок и торгов сдвигаются вместе. Допуски и авансы сохраняются, участники и продавец получат SMS. Спуск цены не начнётся заново.',
        kk: 'Өтінім тоқтату мен сауда күндері бірге жылжиды. Рұқсаттар мен аванстар сақталады, қатысушылар мен сатушы SMS алады. Баға төмендеуі қайта басталмайды.',
        en: 'The close of applications and the session move together. Admissions and advances stay; participants and the seller get an SMS. The descent does not restart.',
        zh: '报名截止与开拍时间一同顺延。资格与预付款保留，参拍人和卖方将收到短信。降价不会重新开始。',
      },
      done: {
        ru: 'Торги перенесены',
        kk: 'Сауда ауыстырылды',
        en: 'The auction is postponed',
        zh: '拍卖已延期',
      },
      history: { ru: 'История переносов', kk: 'Ауыстыру тарихы', en: 'Postponements', zh: '延期记录' },
      count: {
        ru: 'Переносы без кворума: {{n}} из {{max}}',
        kk: 'Кворумсыз ауыстыру: {{max}} реттің {{n}}',
        en: 'Postponements for want of a quorum: {{n}} of {{max}}',
        zh: '因人数不足延期：{{n}}/{{max}}',
      },
      NO_QUORUM: { ru: 'нет кворума', kk: 'кворум жоқ', en: 'no quorum', zh: '人数不足' },
      ADMIN: { ru: 'администратор', kk: 'әкімші', en: 'administrator', zh: '管理员' },
      row: {
        ru: '№{{no}}: {{from}} → {{to}}, заявок {{admitted}} из {{quorum}} ({{reason}})',
        kk: '№{{no}}: {{from}} → {{to}}, {{quorum}} өтінімнің {{admitted}} ({{reason}})',
        en: '#{{no}}: {{from}} → {{to}}, {{admitted}} of {{quorum}} applications ({{reason}})',
        zh: '第{{no}}次：{{from}} → {{to}}，报名{{admitted}}/{{quorum}}（{{reason}}）',
      },
    },
  },
} satisfies MessageTree;

export const preTooErrors = {
  EXIT_NOT_ALLOWED: {
    ru: 'Выйти с возвратом аванса можно только из перенесённых торгов, пока идёт приём заявок.',
    kk: 'Авансты қайтарып шығу тек ауыстырылған саудадан, өтінім қабылданып жатқанда мүмкін.',
    en: 'You can leave with the advance back only from a postponed auction while applications are open.',
    zh: '仅可在已延期且仍在报名期内的拍卖中退出并取回预付款。',
  },
  DUTCH_FIX_BINDING: {
    ru: 'Вы зафиксировали цену на спуске — эта ставка обязывающая, выйти нельзя.',
    kk: 'Сіз төмендеуде бағаны бекіттіңіз — бұл міндетті ұсыныс, шығуға болмайды.',
    en: 'You fixed the price on the descent: that bid is binding, so you cannot leave.',
    zh: '您已在降价阶段锁定价格，该出价具有约束力，无法退出。',
  },
  AUCTION_NOT_POSTPONABLE: {
    ru: 'Перенести можно только торги, которые ещё не начались.',
    kk: 'Тек әлі басталмаған сауданы ауыстыруға болады.',
    en: 'Only an auction that has not started yet can be postponed.',
    zh: '只能延期尚未开始的拍卖。',
  },
} satisfies MessageTree;

export const preTooNotifications = {
  AUCTION_POSTPONED: {
    title: {
      ru: 'Торги перенесены',
      kk: 'Сауда ауыстырылды',
      en: 'The auction is postponed',
      zh: '拍卖已延期',
    },
    body: {
      ru: 'Лот «{{title}}»: заявок {{admitted}} из {{quorum}}, торги перенесены на {{when}} (перенос {{no}} из {{max}}), заявки до {{until}}. Ваш аванс и допуск сохранены. Если дата не подходит, можно выйти и вернуть аванс.',
      kk: '«{{title}}» лоты: {{quorum}} өтінімнің {{admitted}}, сауда {{when}} күніне ауыстырылды ({{max}} реттің {{no}}), өтінімдер {{until}} дейін. Авансыңыз бен рұқсатыңыз сақталды. Күн сәйкес келмесе, шығып, авансты қайтаруға болады.',
      en: 'Lot “{{title}}”: {{admitted}} of {{quorum}} applications, the auction is postponed to {{when}} (postponement {{no}} of {{max}}), applications until {{until}}. Your advance and admission stay. If the date does not suit you, you may leave and get the advance back.',
      zh: '拍品“{{title}}”：报名{{admitted}}/{{quorum}}，拍卖延期至{{when}}（第{{no}}次，最多{{max}}次），报名截止{{until}}。您的预付款与资格保留。如日期不合适，可退出并取回预付款。',
    },
  },
  AUCTION_POSTPONED_SELLER: {
    title: {
      ru: 'Торги перенесены',
      kk: 'Сауда ауыстырылды',
      en: 'The auction is postponed',
      zh: '拍卖已延期',
    },
    body: {
      ru: 'Лот «{{title}}»: заявок {{admitted}} из {{quorum}}, торги перенесены на {{when}} (перенос {{no}} из {{max}}). Гарантийный взнос остаётся в силе.',
      kk: '«{{title}}» лоты: {{quorum}} өтінімнің {{admitted}}, сауда {{when}} күніне ауыстырылды ({{max}} реттің {{no}}). Кепілдік жарна күшінде қалады.',
      en: 'Lot “{{title}}”: {{admitted}} of {{quorum}} applications, the auction is postponed to {{when}} (postponement {{no}} of {{max}}). The guarantee deposit stays in place.',
      zh: '拍品“{{title}}”：报名{{admitted}}/{{quorum}}，拍卖延期至{{when}}（第{{no}}次，最多{{max}}次）。卖方保证金继续有效。',
    },
  },
  AUCTION_MOVED: {
    title: {
      ru: 'Торги перенесены',
      kk: 'Сауда ауыстырылды',
      en: 'The auction is postponed',
      zh: '拍卖已延期',
    },
    body: {
      ru: 'Администратор перенёс торги по лоту «{{title}}» на {{when}}, заявки до {{until}}. Ваш аванс и допуск сохранены. Если дата не подходит, можно выйти и вернуть аванс.',
      kk: 'Әкімші «{{title}}» лоты бойынша сауданы {{when}} күніне ауыстырды, өтінімдер {{until}} дейін. Авансыңыз бен рұқсатыңыз сақталды. Күн сәйкес келмесе, шығып, авансты қайтаруға болады.',
      en: 'An administrator postponed the auction for “{{title}}” to {{when}}, applications until {{until}}. Your advance and admission stay. If the date does not suit you, you may leave and get the advance back.',
      zh: '管理员已将拍品“{{title}}”的拍卖延期至{{when}}，报名截止{{until}}。您的预付款与资格保留。如日期不合适，可退出并取回预付款。',
    },
  },
  AUCTION_MOVED_SELLER: {
    title: {
      ru: 'Торги перенесены',
      kk: 'Сауда ауыстырылды',
      en: 'The auction is postponed',
      zh: '拍卖已延期',
    },
    body: {
      ru: 'Администратор перенёс торги по лоту «{{title}}» на {{when}}.',
      kk: 'Әкімші «{{title}}» лоты бойынша сауданы {{when}} күніне ауыстырды.',
      en: 'An administrator postponed the auction for “{{title}}” to {{when}}.',
      zh: '管理员已将拍品“{{title}}”的拍卖延期至{{when}}。',
    },
  },
  AUCTION_WON_NOTARY: {
    title: {
      ru: 'Вы победили в торгах',
      kk: 'Сіз саудада жеңдіңіз',
      en: 'You won the auction',
      zh: '您已中拍',
    },
    body: {
      ru: 'Лот «{{title}}», цена {{price}}. Сделка у нотариуса {{notary}} ({{address}}) — в течение {{days}} дней после согласия продавца. Точное время назначит администратор. Продавец ответит в течение 24 часов.',
      kk: '«{{title}}» лоты, баға {{price}}. Мәміле {{notary}} нотариуста ({{address}}) — сатушы келіскен соң {{days}} күн ішінде. Нақты уақытты әкімші белгілейді. Сатушы 24 сағат ішінде жауап береді.',
      en: 'Lot “{{title}}”, price {{price}}. The deal is at the notary {{notary}} ({{address}}) within {{days}} days after the seller agrees. An administrator will set the exact time. The seller answers within 24 hours.',
      zh: '拍品“{{title}}”，价格{{price}}。交易在公证人{{notary}}处（{{address}}）于卖方同意后{{days}}天内办理，具体时间由管理员安排。卖方将在24小时内答复。',
    },
  },
} satisfies MessageTree;

export const preTooSms = {
  AUCTION_POSTPONED: {
    ru: 'JSO: торги по лоту «{{title}}» перенесены на {{when}} — заявок {{admitted}} из {{quorum}}. Аванс и допуск сохранены, выйти можно в кабинете.',
    kk: 'JSO: «{{title}}» лоты бойынша сауда {{when}} күніне ауыстырылды — {{quorum}} өтінімнің {{admitted}}. Аванс пен рұқсат сақталды, кабинетте шығуға болады.',
    en: 'JSO: the auction for “{{title}}” is postponed to {{when}}: {{admitted}} of {{quorum}} applications. Your advance and admission stay; you may leave in your account.',
    zh: 'JSO：拍品“{{title}}”拍卖延期至{{when}}（报名{{admitted}}/{{quorum}}）。预付款与资格保留，可在个人中心退出。',
  },
  AUCTION_POSTPONED_SELLER: {
    ru: 'JSO: торги по лоту «{{title}}» перенесены на {{when}} — заявок {{admitted}} из {{quorum}}.',
    kk: 'JSO: «{{title}}» лоты бойынша сауда {{when}} күніне ауыстырылды — {{quorum}} өтінімнің {{admitted}}.',
    en: 'JSO: the auction for “{{title}}” is postponed to {{when}}: {{admitted}} of {{quorum}} applications.',
    zh: 'JSO：拍品“{{title}}”拍卖延期至{{when}}（报名{{admitted}}/{{quorum}}）。',
  },
  AUCTION_MOVED: {
    ru: 'JSO: торги по лоту «{{title}}» перенесены на {{when}}. Аванс и допуск сохранены, выйти можно в кабинете.',
    kk: 'JSO: «{{title}}» лоты бойынша сауда {{when}} күніне ауыстырылды. Аванс пен рұқсат сақталды, кабинетте шығуға болады.',
    en: 'JSO: the auction for “{{title}}” is postponed to {{when}}. Your advance and admission stay; you may leave in your account.',
    zh: 'JSO：拍品“{{title}}”拍卖延期至{{when}}。预付款与资格保留，可在个人中心退出。',
  },
  AUCTION_MOVED_SELLER: {
    ru: 'JSO: торги по лоту «{{title}}» перенесены на {{when}}.',
    kk: 'JSO: «{{title}}» лоты бойынша сауда {{when}} күніне ауыстырылды.',
    en: 'JSO: the auction for “{{title}}” is postponed to {{when}}.',
    zh: 'JSO：拍品“{{title}}”拍卖延期至{{when}}。',
  },
  AUCTION_WON_NOTARY: {
    ru: 'JSO: вы победили, лот «{{title}}», цена {{price}}. Сделка у нотариуса {{notary}}, {{address}} — в течение {{days}} дн. после согласия продавца. Время назначит администратор.',
    kk: 'JSO: сіз жеңдіңіз, «{{title}}» лоты, баға {{price}}. Мәміле {{notary}} нотариуста, {{address}} — сатушы келіскен соң {{days}} күн ішінде. Уақытты әкімші белгілейді.',
    en: 'JSO: you won “{{title}}”, price {{price}}. The deal is at the notary {{notary}}, {{address}} within {{days}} days after the seller agrees. An administrator will set the time.',
    zh: 'JSO：您已中拍“{{title}}”，价格{{price}}。交易在公证人{{notary}}处（{{address}}），于卖方同意后{{days}}天内办理，时间由管理员安排。',
  },
  OTP_EXIT_AUCTION: {
    ru: 'ЖСО: код {{code}} для выхода из торгов по лоту «{{title}}» с возвратом аванса {{amount}}. Никому не сообщайте.',
    kk: 'ЖСО: «{{title}}» лоты бойынша саудадан {{amount}} авансты қайтарып шығу коды: {{code}}. Ешкімге айтпаңыз.',
    en: 'JSO: code {{code}} to leave the auction for “{{title}}” and get the {{amount}} advance back. Do not share it.',
    zh: 'JSO：验证码{{code}}，用于退出拍品“{{title}}”的拍卖并取回预付款{{amount}}。请勿泄露。',
  },
} satisfies MessageTree;
