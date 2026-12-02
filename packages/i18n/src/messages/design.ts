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
    howTitle: { ru: 'Как это работает', kk: 'Бұл қалай жұмыс істейді', en: 'How it works', zh: '流程说明' },
    s1t: { ru: 'Продавец выставляет квартиру', kk: 'Сатушы пәтерді қояды', en: 'The seller lists a flat', zh: '卖方发布房源' },
    s1x: {
      ru: 'Указывает базовую цену и загружает документы на право собственности.',
      kk: 'Базалық бағаны көрсетіп, меншік құқығы құжаттарын жүктейді.',
      en: 'Sets the base price and uploads the ownership documents.',
      zh: '填写基准价并上传产权文件。',
    },
    s2t: { ru: 'Модератор проверяет', kk: 'Модератор тексереді', en: 'A moderator checks it', zh: '审核员核查' },
    s2x: {
      ru: 'Сверяет документы и фото. Только после этого квартира попадает в каталог.',
      kk: 'Құжаттар мен фотоларды салыстырады. Тек содан кейін пәтер каталогқа түседі.',
      en: 'Compares the documents and photos. Only then does the flat appear in the catalog.',
      zh: '核对文件和照片，通过后房源才会进入目录。',
    },
    s3t: { ru: 'Открытые торги на повышение', kk: 'Бағаны көтеру бойынша ашық сауда', en: 'Open ascending auction', zh: '公开增价拍卖' },
    s3x: {
      ru: 'Каждая ставка +3%. Если 50 секунд никто не ставит, торги заканчиваются.',
      kk: 'Әр ұсыныс +3%. 50 секунд ешкім ұсыныс жасамаса, сауда аяқталады.',
      en: 'Each bid is +3%. If nobody bids for 50 seconds, the auction ends.',
      zh: '每次出价加价3%。若50秒内无人出价，拍卖结束。',
    },
    s4t: { ru: 'Сделка у нотариуса', kk: 'Нотариуста мәміле', en: 'Deal at the notary', zh: '公证处成交' },
    s4x: {
      ru: 'Победитель и продавец подписывают договор. Задаток идёт в счёт цены.',
      kk: 'Жеңімпаз бен сатушы шартқа қол қояды. Кепілпұл баға есебіне өтеді.',
      en: 'The winner and the seller sign the contract. The deposit counts toward the price.',
      zh: '买受人与卖方签署合同，保证金抵作房款。',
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
      ru: 'Возможно, ссылка устарела или квартира снята с торгов. Остальные квартиры — в каталоге.',
      kk: 'Сілтеме ескірген немесе пәтер саудадан алынған болуы мүмкін. Қалған пәтерлер каталогта.',
      en: 'The link may be outdated or the flat was withdrawn. Other flats are in the catalog.',
      zh: '链接可能已失效，或房源已撤拍。其他房源请查看目录。',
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
