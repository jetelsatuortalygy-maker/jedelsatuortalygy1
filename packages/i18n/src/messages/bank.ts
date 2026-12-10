import type { MessageTree } from '../types';

/**
 * Stage 12 — banks (docs/08 §4, guide stage-12-banks §5). Terms: ru «банк», «залоговое имущество», «имущество на
 * балансе банка»; kk «банк», «кепіл мүлкі», «банк балансындағы мүлік»; en «bank», «pledged property», «bank-owned
 * property»; zh «银行», «抵押财产», «银行自有财产».
 */
export const bank = {
  term: { ru: 'Банк', kk: 'Банк', en: 'Bank', zh: '银行' },
  badge: { ru: 'Продаёт банк', kk: 'Банк сатады', en: 'Sold by a bank', zh: '银行出售' },
  soldBy: { ru: 'Продаёт банк: {{name}}', kk: 'Сатушы банк: {{name}}', en: 'Sold by a bank: {{name}}', zh: '出售银行：{{name}}' },
  pledged: { ru: 'Залоговое имущество', kk: 'Кепіл мүлкі', en: 'Pledged property', zh: '抵押财产' },
  bankOwned: { ru: 'Имущество на балансе банка', kk: 'Банк балансындағы мүлік', en: 'Bank-owned property', zh: '银行自有财产' },
  filter: { ru: 'Только от банков', kk: 'Тек банктерден', en: 'Banks only', zh: '仅看银行出售' },

  basis: {
    label: { ru: 'Основание продажи', kk: 'Сату негізі', en: 'Basis of sale', zh: '出售依据' },
    OWNER: {
      title: { ru: 'Обычная продажа', kk: 'Кәдімгі сату', en: 'Ordinary sale', zh: '普通出售' },
      hint: {
        ru: 'Имущество принадлежит продавцу и продаётся без участия залога.',
        kk: 'Мүлік сатушыға тиесілі және кепілсіз сатылады.',
        en: 'The property belongs to the seller and is sold with no pledge involved.',
        zh: '财产归卖方所有，出售不涉及抵押。',
      },
    },
    PLEDGE: {
      title: { ru: 'Залоговое имущество', kk: 'Кепіл мүлкі', en: 'Pledged property', zh: '抵押财产' },
      hint: {
        ru: 'Банк как залогодержатель продаёт имущество должника. Нужны договор залога, основание обращения взыскания и уведомление залогодателя.',
        kk: 'Банк кепіл ұстаушы ретінде борышкердің мүлкін сатады. Кепіл шарты, өндіріп алу негізі және кепіл берушіге хабарлама қажет.',
        en: 'The bank, as the pledgee, sells the debtor’s property. The pledge agreement, the basis for enforcement and the notice to the pledgor are needed.',
        zh: '银行作为质权人出售债务人的财产。需提供抵押合同、强制执行依据及出质人通知书。',
      },
    },
    BANK_OWNED: {
      title: { ru: 'Имущество на балансе банка', kk: 'Банк балансындағы мүлік', en: 'Bank-owned property', zh: '银行自有财产' },
      hint: {
        ru: 'Имущество уже принадлежит банку. Нужна справка о постановке на баланс.',
        kk: 'Мүлік банкке тиесілі. Балансқа қою туралы анықтама қажет.',
        en: 'The property already belongs to the bank. A certificate that it is on the balance sheet is needed.',
        zh: '财产已归银行所有。需提供入账证明。',
      },
    },
    onlyBanks: {
      ru: 'Залоговое имущество и имущество на балансе продают только аккредитованные банки.',
      kk: 'Кепіл мүлкін және балансындағы мүлікті тек аккредиттелген банктер сатады.',
      en: 'Only accredited banks sell pledged or bank-owned property.',
      zh: '仅经认证的银行可出售抵押财产或银行自有财产。',
    },
    extraDocs: {
      ru: 'Для этого основания нужны дополнительные документы — они добавлены в список ниже.',
      kk: 'Бұл негіз үшін қосымша құжаттар қажет — олар төмендегі тізімге қосылды.',
      en: 'This basis needs extra documents — they are added to the list below.',
      zh: '该出售依据需要补充文件，已添加到下方列表。',
    },
  },

  register: {
    title: { ru: 'Банк', kk: 'Банк', en: 'Bank', zh: '银行' },
    hint: {
      ru: 'Для сотрудников банков: залоговое имущество и имущество на балансе банка. Без гарантийного взноса.',
      kk: 'Банк қызметкерлеріне: кепіл мүлкі және банк балансындағы мүлік. Кепілдік жарнасыз.',
      en: 'For bank employees: pledged and bank-owned property. No guarantee deposit.',
      zh: '面向银行员工：抵押财产及银行自有财产。免卖方保证金。',
    },
    stepsTitle: { ru: 'Как банк начинает работу', kk: 'Банк жұмысты қалай бастайды', en: 'How a bank gets started', zh: '银行如何开始使用' },
    step1: {
      ru: 'Зарегистрируйтесь как сотрудник — по своему ИИН и телефону.',
      kk: 'Қызметкер ретінде тіркеліңіз — өз ЖСН және телефоныңыз бойынша.',
      en: 'Sign up as an employee — with your own IIN and phone.',
      zh: '以员工身份注册——使用本人的个人识别号和手机。',
    },
    step2: {
      ru: 'В кабинете добавьте банк по БИН и отметьте «Это банк».',
      kk: 'Кабинетте банкті БСН бойынша қосып, «Бұл банк» белгісін қойыңыз.',
      en: 'In your cabinet add the bank by its BIN and tick “This is a bank”.',
      zh: '在个人中心按企业识别号添加银行，并勾选“这是银行”。',
    },
    step3: {
      ru: 'Если вы не первый руководитель — загрузите доверенность.',
      kk: 'Егер сіз бірінші басшы болмасаңыз — сенімхатты жүктеңіз.',
      en: 'If you are not the head of the bank, upload a power of attorney.',
      zh: '如您不是银行负责人，请上传授权书。',
    },
    step4: {
      ru: 'После проверки лицензии платформа отметит организацию как банк.',
      kk: 'Лицензия тексерілгеннен кейін платформа ұйымды банк ретінде белгілейді.',
      en: 'Once the licence is checked, the platform marks the organization as a bank.',
      zh: '核实许可证后，平台会将该机构标记为银行。',
    },
    start: { ru: 'Зарегистрироваться как сотрудник банка', kk: 'Банк қызметкері ретінде тіркелу', en: 'Sign up as a bank employee', zh: '以银行员工身份注册' },
  },

  cabinet: {
    accredited: { ru: 'Банк (аккредитован)', kk: 'Банк (аккредиттелген)', en: 'Bank (accredited)', zh: '银行（已认证）' },
    pending: { ru: 'Ожидает аккредитации', kk: 'Аккредиттеуді күтуде', en: 'Awaiting accreditation', zh: '等待认证' },
    isBank: { ru: 'Это банк', kk: 'Бұл банк', en: 'This is a bank', zh: '这是银行' },
    isBankHint: {
      ru: 'Платформа проверит лицензию и отметит организацию как банк. Банки не платят гарантийный взнос и могут продавать залоговое имущество.',
      kk: 'Платформа лицензияны тексеріп, ұйымды банк ретінде белгілейді. Банктер кепілдік жарнаны төлемейді және кепіл мүлкін сата алады.',
      en: 'The platform will check the licence and mark the organization as a bank. Banks pay no guarantee deposit and may sell pledged property.',
      zh: '平台将核实许可证并将该机构标记为银行。银行无需支付卖方保证金，并可出售抵押财产。',
    },
  },

  portfolio: {
    title: { ru: 'Портфель', kk: 'Портфель', en: 'Portfolio', zh: '资产组合' },
    moderation: { ru: 'На модерации', kk: 'Модерацияда', en: 'In moderation', zh: '审核中' },
    published: { ru: 'Опубликовано', kk: 'Жарияланған', en: 'Published', zh: '已发布' },
    sold: { ru: 'Продано', kk: 'Сатылды', en: 'Sold', zh: '已售出' },
    drafts: { ru: 'Черновики', kk: 'Жобалар', en: 'Drafts', zh: '草稿' },
    baseTotal: { ru: 'Сумма базовых цен', kk: 'Бастапқы бағалар сомасы', en: 'Total base prices', zh: '起拍价合计' },
    soldTotal: { ru: 'Сумма продаж', kk: 'Сату сомасы', en: 'Total sales', zh: '成交总额' },
    dealsOpen: { ru: 'Сделки в работе', kk: 'Жүргізіліп жатқан мәмілелер', en: 'Deals in progress', zh: '进行中的交易' },
  },

  deal: {
    basis: { ru: 'Основание продажи', kk: 'Сату негізі', en: 'Basis of sale', zh: '出售依据' },
    sellerBank: { ru: 'Продавец — банк', kk: 'Сатушы — банк', en: 'The seller is a bank', zh: '卖方为银行' },
  },

  admin: {
    tabs: {
      poa: { ru: 'Доверенности', kk: 'Сенімхаттар', en: 'Powers of attorney', zh: '授权书' },
      all: { ru: 'Все организации', kk: 'Барлық ұйымдар', en: 'All organizations', zh: '全部机构' },
      banks: { ru: 'Банки', kk: 'Банктер', en: 'Banks', zh: '银行' },
    },
    kind: {
      COMPANY: { ru: 'Компания', kk: 'Компания', en: 'Company', zh: '公司' },
      BANK: { ru: 'Банк', kk: 'Банк', en: 'Bank', zh: '银行' },
    },
    /** `organizations.status` on the organization card. */
    orgStatus: {
      ACTIVE: { ru: 'Действует', kk: 'Жұмыс істейді', en: 'Active', zh: '有效' },
      INACTIVE: { ru: 'Не действует', kk: 'Жұмыс істемейді', en: 'Inactive', zh: '无效' },
    },
    requested: { ru: 'Просит статус банка', kk: 'Банк мәртебесін сұрайды', en: 'Asks for bank status', zh: '申请银行身份' },
    requestedOnly: { ru: 'Только ожидающие аккредитации', kk: 'Тек аккредиттеуді күтетіндер', en: 'Awaiting accreditation only', zh: '仅显示等待认证' },
    search: { ru: 'БИН или название', kk: 'БСН немесе атауы', en: 'BIN or name', zh: '企业识别号或名称' },
    empty: { ru: 'Организаций нет', kk: 'Ұйымдар жоқ', en: 'No organizations', zh: '暂无机构' },
    name: { ru: 'Организация', kk: 'Ұйым', en: 'Organization', zh: '机构' },
    director: { ru: 'Руководитель', kk: 'Басшы', en: 'Head', zh: '负责人' },
    members: { ru: 'Сотрудники: {{active}} (ожидают: {{pending}})', kk: 'Қызметкерлер: {{active}} (күтуде: {{pending}})', en: 'Employees: {{active}} (pending: {{pending}})', zh: '员工：{{active}}（待审：{{pending}}）' },
    openLots: { ru: 'Лотов в работе: {{n}}', kk: 'Жұмыстағы лоттар: {{n}}', en: 'Open lots: {{n}}', zh: '进行中的拍品：{{n}}' },
    openBankLots: {
      ru: 'Незавершённые лоты банка (залог, баланс): {{n}}',
      kk: 'Банктің аяқталмаған лоттары (кепіл, баланс): {{n}}',
      en: 'Unfinished bank lots (pledge, balance): {{n}}',
      zh: '银行未完成的拍品（抵押、自有）：{{n}}',
    },
    license: { ru: 'Лицензия № {{no}}', kk: 'Лицензия № {{no}}', en: 'Licence No. {{no}}', zh: '许可证号 {{no}}' },
    licenseNo: { ru: 'Номер лицензии', kk: 'Лицензия нөмірі', en: 'Licence number', zh: '许可证号' },
    accreditedAt: { ru: 'Аккредитован {{when}}', kk: 'Аккредиттелген {{when}}', en: 'Accredited on {{when}}', zh: '认证时间 {{when}}' },
    accredit: { ru: 'Аккредитовать как банк', kk: 'Банк ретінде аккредиттеу', en: 'Accredit as a bank', zh: '认证为银行' },
    accreditHint: {
      ru: 'Проверьте банковскую лицензию в реестре АРРФР. С этого момента лоты банка не платят взнос, ему доступны основания «залог» и «на балансе банка». Комиссия, сроки и санкции — как у всех.',
      kk: 'Банк лицензиясын ҚНРДА тізілімінен тексеріңіз. Осы сәттен бастап банк лоттары жарна төлемейді, оған «кепіл» және «банк балансында» негіздері қолжетімді. Комиссия, мерзімдер және санкциялар — барлығы сияқты.',
      en: 'Check the banking licence in the ARDFM register. From now on the bank’s lots pay no guarantee deposit and the “pledge” and “bank-owned” bases are open to it. Commission, deadlines and sanctions are the same as for everyone.',
      zh: '请在金融市场监管署登记册中核实银行许可证。此后该银行的拍品免保证金，并可使用“抵押”和“银行自有”依据。佣金、期限和处罚与其他人相同。',
    },
    revoke: { ru: 'Снять статус банка', kk: 'Банк мәртебесін алып тастау', en: 'Revoke bank status', zh: '取消银行身份' },
    revokeHint: {
      ru: 'Нельзя, пока у организации есть незавершённые лоты на основании «залог» или «на балансе банка». Уже отправленные лоты остаются без взноса.',
      kk: 'Ұйымда «кепіл» немесе «банк балансында» негізіндегі аяқталмаған лоттар болғанда мүмкін емес. Жіберілген лоттар жарнасыз қалады.',
      en: 'Not possible while the organization has unfinished lots on the “pledge” or “bank-owned” basis. Lots already sent stay free of the guarantee deposit.',
      zh: '机构存在“抵押”或“银行自有”依据的未完成拍品时无法取消。已提交的拍品仍免保证金。',
    },
    accredited: { ru: 'Организация отмечена как банк', kk: 'Ұйым банк ретінде белгіленді', en: 'The organization is marked as a bank', zh: '已将该机构标记为银行' },
    revoked: { ru: 'Статус банка снят', kk: 'Банк мәртебесі алынды', en: 'Bank status revoked', zh: '已取消银行身份' },
    history: { ru: 'История', kk: 'Тарих', en: 'History', zh: '历史记录' },
    employees: { ru: 'Сотрудники', kk: 'Қызметкерлер', en: 'Employees', zh: '员工' },
    lots: { ru: 'Лоты организации', kk: 'Ұйымның лоттары', en: 'Organization lots', zh: '机构拍品' },
    noLots: { ru: 'Лотов нет', kk: 'Лоттар жоқ', en: 'No lots', zh: '暂无拍品' },
    card: { ru: 'Карточка организации', kk: 'Ұйым карточкасы', en: 'Organization card', zh: '机构详情' },
    open: { ru: 'Открыть', kk: 'Ашу', en: 'Open', zh: '打开' },
    fromBanks: { ru: 'От банков', kk: 'Банктерден', en: 'From banks', zh: '来自银行' },
    basisBlock: { ru: 'Основание продажи', kk: 'Сату негізі', en: 'Basis of sale', zh: '出售依据' },
    basisChecklist: { ru: 'Проверка основания', kk: 'Негізді тексеру', en: 'Basis check', zh: '依据核查' },
    basisDocs: { ru: 'Документы основания', kk: 'Негіз құжаттары', en: 'Basis documents', zh: '依据文件' },
    changeBasis: { ru: 'Изменить основание', kk: 'Негізді өзгерту', en: 'Change the basis', zh: '更改依据' },
    changeBasisHint: {
      ru: 'Основание меняет только администратор, с причиной. У опубликованного лота вырастет версия карточки; пункты проверки старого основания сбросятся.',
      kk: 'Негізді тек әкімші себебімен өзгертеді. Жарияланған лоттың карточка нұсқасы өседі; ескі негізді тексеру тармақтары тасталады.',
      en: 'Only an administrator changes the basis, with a reason. A published lot gets a new card version; the check items of the old basis are cleared.',
      zh: '仅管理员可更改依据并须说明原因。已发布拍品的详情版本将升级；原依据的核查项将被清除。',
    },
    sellerBank: { ru: 'Продавец — банк {{name}}', kk: 'Сатушы — банк {{name}}', en: 'Seller: bank {{name}}', zh: '卖方：银行 {{name}}' },
  },
} satisfies MessageTree;
