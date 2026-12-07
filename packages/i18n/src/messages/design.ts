import type { MessageTree } from '../types';

/** Texts introduced by the «Протокол» redesign (design handoff 02.12.2026): footer, home, cabinet and admin frames. */
export const ds = {
  almaty: { ru: 'по Алматы', kk: 'Алматы уақытымен', en: 'Almaty time', zh: '阿拉木图时间' },
  toHome: { ru: 'Жедел Сату, на главную', kk: 'Жедел Сату, басты бетке', en: 'Zhedel Satu, home', zh: 'Zhedel Satu，返回首页' },
  shortName: { ru: 'Жедел Сату', kk: 'Жедел Сату', en: 'Zhedel Satu', zh: 'Zhedel Satu' },
  openMenu: { ru: 'Открыть меню', kk: 'Мәзірді ашу', en: 'Open menu', zh: '打开菜单' },
  closeMenu: { ru: 'Закрыть меню', kk: 'Мәзірді жабу', en: 'Close menu', zh: '关闭菜单' },
  footer: {
    documents: { ru: 'Документы', kk: 'Құжаттар', en: 'Documents', zh: '文件' },
    help: { ru: 'Помощь', kk: 'Көмек', en: 'Help', zh: '帮助' },
    auctionRules: { ru: 'Правила торгов', kk: 'Сауда ережелері', en: 'Auction rules', zh: '拍卖规则' },
    support: { ru: 'Поддержка', kk: 'Қолдау', en: 'Support', zh: '客服' },
    operator: { ru: 'Оператор площадки', kk: 'Алаң операторы', en: 'Platform operator', zh: '平台运营方' },
    bin: { ru: 'БИН', kk: 'БСН', en: 'BIN', zh: 'BIN' },
    demoNote: {
      ru: 'Демо-версия, сделки ненастоящие.',
      kk: 'Демо-нұсқа, мәмілелер шынайы емес.',
      en: 'Demo version, deals are not real.',
      zh: '演示版本，交易并非真实。',
    },
    timeNote: {
      ru: 'Всё время на сайте указано по Алматы (UTC+5)',
      kk: 'Сайттағы барлық уақыт Алматы уақытымен (UTC+5) көрсетілген',
      en: 'All times on the site are Almaty time (UTC+5)',
      zh: '网站上的所有时间均为阿拉木图时间（UTC+5）',
    },
  },
  home: {
    lead: {
      ru: 'Стартовая цена равна 53% от базовой, ставки видят все участники, итог фиксирует протокол.',
      kk: 'Бастапқы баға базалық бағаның 53%-ына тең, ұсыныстарды барлық қатысушылар көреді, нәтижені хаттама бекітеді.',
      en: 'The start price is 53% of the base price, every participant sees the bids, and a protocol records the result.',
      zh: '起拍价为基准价的53%，所有参与者都能看到出价，结果由拍卖记录确认。',
    },
    kinds: {
      ru: 'Квартиры, коммерческая недвижимость, земля, авто, доли в компаниях, бизнес, ценные бумаги и долги',
      kk: 'Пәтерлер, коммерциялық жылжымайтын мүлік, жер, көліктер, компаниялардағы үлестер, бизнес, бағалы қағаздар және қарыздар',
      en: 'Flats, commercial property, land, vehicles, company shares, businesses, securities and debts',
      zh: '住宅、商业地产、土地、车辆、公司股权、企业、有价证券和债权',
    },
    howTitle: { ru: 'Как это работает', kk: 'Бұл қалай жұмыс істейді', en: 'How it works', zh: '流程说明' },
    s1t: { ru: 'Продавец выставляет актив', kk: 'Сатушы активті қояды', en: 'The seller lists an asset', zh: '卖方发布资产' },
    s1x: {
      ru: 'Выбирает вид актива, указывает базовую цену и загружает правоустанавливающие документы.',
      kk: 'Актив түрін таңдап, базалық бағаны көрсетеді және құқық белгілейтін құжаттарды жүктейді.',
      en: 'Chooses the asset type, sets the base price and uploads the title documents.',
      zh: '选择资产类型，填写基准价并上传权属文件。',
    },
    s2t: { ru: 'Модератор проверяет', kk: 'Модератор тексереді', en: 'A moderator checks it', zh: '审核员核查' },
    s2x: {
      ru: 'Сверяет документы и характеристики. Только после этого лот попадает в каталог.',
      kk: 'Құжаттар мен сипаттамаларды салыстырады. Тек содан кейін лот каталогқа түседі.',
      en: 'Checks the documents and details. Only then does the lot appear in the catalog.',
      zh: '核对文件和资产信息，通过后拍品才会进入目录。',
    },
    s3t: { ru: 'Спуск цены и торги на повышение', kk: 'Бағаның төмендеуі және көтеру саудасы', en: 'Price descent, then an ascending auction', zh: '先降价，再增价竞拍' },
    s3x: {
      ru: 'Сначала цена снижается, и её можно зафиксировать. Затем очная сессия: каждая ставка +3%, если 50 секунд никто не ставит — торги заканчиваются.',
      kk: 'Алдымен баға төмендейді, оны бекітуге болады. Содан кейін бетпе-бет сессия: әр ұсыныс +3%, 50 секунд ешкім ұсыныс жасамаса — сауда аяқталады.',
      en: 'First the price goes down and can be fixed. Then the live session: each bid is +3%; if nobody bids for 50 seconds, the auction ends.',
      zh: '先进入降价阶段，可随时锁定价格；随后现场竞价：每次加价3%，50秒内无人出价即结束。',
    },
    s4t: { ru: 'Оформление сделки', kk: 'Мәмілені ресімдеу', en: 'Closing the deal', zh: '办理交易' },
    s4x: {
      ru: 'Победитель и продавец подписывают договор у нотариуса, в спецЦОН или у регистратора. Задаток идёт в счёт цены.',
      kk: 'Жеңімпаз бен сатушы шартқа нотариуста, арнайы ХҚКО-да немесе тіркеушіде қол қояды. Кепілпұл баға есебіне өтеді.',
      en: 'The winner and the seller sign the contract at a notary, a vehicle service centre or the registrar. The deposit counts toward the price.',
      zh: '买受人与卖方在公证处、专门公共服务中心或登记机构签署合同，保证金抵作价款。',
    },
  },
  cab: {
    money: { ru: 'Ваши деньги', kk: 'Сіздің ақшаңыз', en: 'Your money', zh: '您的资金' },
    available: { ru: 'Доступно', kk: 'Қолжетімді', en: 'Available', zh: '可用' },
    frozen: { ru: 'Заморожено', kk: 'Бұғатталған', en: 'Frozen', zh: '冻结' },
    profile: { ru: 'Профиль', kk: 'Профиль', en: 'Profile', zh: '个人资料' },
  },
  notFound: {
    text: {
      ru: 'Возможно, ссылка устарела или лот снят с торгов. Остальные лоты — в каталоге.',
      kk: 'Сілтеме ескірген немесе лот саудадан алынған болуы мүмкін. Қалған лоттар каталогта.',
      en: 'The link may be outdated or the lot was withdrawn. Other lots are in the catalog.',
      zh: '链接可能已失效，或拍品已撤拍。其他拍品请查看目录。',
    },
    toCatalog: { ru: 'В каталог', kk: 'Каталогқа', en: 'To the catalog', zh: '返回目录' },
  },
  admin: {
    panel: { ru: 'Админка', kk: 'Әкімші панелі', en: 'Admin', zh: '管理后台' },
    groups: {
      work: { ru: 'Работа', kk: 'Жұмыс', en: 'Work', zh: '工作' },
      lots: { ru: 'Лоты и торги', kk: 'Лоттар мен сауда', en: 'Lots & auctions', zh: '拍品与拍卖' },
      money: { ru: 'Деньги', kk: 'Ақша', en: 'Money', zh: '资金' },
      people: { ru: 'Люди', kk: 'Адамдар', en: 'People', zh: '用户' },
      system: { ru: 'Система', kk: 'Жүйе', en: 'System', zh: '系统' },
    },
  },
} satisfies MessageTree;
