import type { MessageTree } from '../types';

export const web = {
  rules: {
    title: { ru: 'Правила и помощь', kk: 'Ережелер мен көмек', en: 'Rules & help', zh: '规则与帮助' },
    keyNumbers: {
      ru: 'Главное о торгах',
      kk: 'Сауда туралы негізгі',
      en: 'Auction essentials',
      zh: '拍卖要点',
    },
    startPrice: {
      ru: 'Стартовая цена — {{pct}}% от базовой цены. Это минимальная цена продавца.',
      kk: 'Бастапқы баға — базалық бағаның {{pct}}%. Бұл сатушының ең төменгі бағасы.',
      en: 'Start price is {{pct}}% of the base price. This is the seller’s minimum.',
      zh: '起拍价为基准价的{{pct}}%，即卖方最低价。',
    },
    step: {
      ru: 'Каждая следующая ставка — +{{pct}}% к текущей цене (округление вверх до тенге).',
      kk: 'Әр келесі ұсыныс — ағымдағы бағаға +{{pct}}% (теңгеге дейін жоғары дөңгелектеу).',
      en: 'Each next bid is +{{pct}}% of the current price (rounded up to a whole tenge).',
      zh: '每次加价为当前价格的+{{pct}}%（向上取整至坚戈）。',
    },
    timer: {
      ru: 'После каждой ставки — {{sec}} секунд. Нет новой ставки — торги завершены.',
      kk: 'Әр ұсыныстан кейін — {{sec}} секунд. Жаңа ұсыныс болмаса — сауда аяқталады.',
      en: '{{sec}} seconds after every bid. No new bid — the auction ends.',
      zh: '每次出价后计时{{sec}}秒，无新出价则拍卖结束。',
    },
    deposit: {
      ru: 'Задаток — {{pct}}% от стартовой (минимальной) цены, оплачивается картой до стопа заявок. Проигравшим возвращается.',
      kk: 'Кепілақы — бастапқы (ең төменгі) бағаның {{pct}}%, өтінім қабылдау тоқтатылғанға дейін картамен төленеді. Ұтылғандарға қайтарылады.',
      en: 'Deposit is {{pct}}% of the start (minimum) price, paid by card before applications close. Refunded to non-winners.',
      zh: '保证金为起拍价（最低价）的{{pct}}%，须在报名截止前用银行卡支付，未中标者退还。',
    },
    fee: {
      ru: 'Комиссия платформы — {{pct}}% от цены продажи (или {{selfPct}}%, если продавец рекламирует сам). Платит продавец.',
      kk: 'Платформа комиссиясы — сату бағасының {{pct}}% (немесе сатушы өзі жарнамаласа {{selfPct}}%). Сатушы төлейді.',
      en: 'Platform fee is {{pct}}% of the sale price ({{selfPct}}% if the seller advertises themselves). Paid by the seller.',
      zh: '平台佣金为成交价的{{pct}}%（卖方自行宣传则为{{selfPct}}%），由卖方支付。',
    },
    sellerDeadline: {
      ru: 'Продавец отвечает в течение {{hours}} ч после торгов. Отказ или молчание {{banHours}} ч — бессрочный бан и карантин актива на {{months}} мес.',
      kk: 'Сатушы саудадан кейін {{hours}} сағат ішінде жауап береді. Бас тарту немесе {{banHours}} сағат үнсіздік — мерзімсіз бұғаттау және активке {{months}} ай карантин.',
      en: 'The seller answers within {{hours}} h after the auction. Refusal or {{banHours}} h of silence means a permanent ban and a {{months}}-month quarantine of the asset.',
      zh: '卖方须在拍卖后{{hours}}小时内答复。拒绝或沉默{{banHours}}小时将被永久封禁，资产隔离{{months}}个月。',
    },
    notary: {
      ru: 'Остаток цены покупатель платит у нотариуса лично в течение {{days}} дней, в присутствии представителя платформы.',
      kk: 'Бағаның қалған бөлігін сатып алушы {{days}} күн ішінде нотариуста платформа өкілінің қатысуымен өзі төлейді.',
      en: 'The buyer pays the rest of the price at the notary in person within {{days}} days, with a platform representative present.',
      zh: '买方须在{{days}}天内于公证处当面支付余款，平台代表在场。',
    },
    documents: { ru: 'Документы', kk: 'Құжаттар', en: 'Documents', zh: '文件' },
    version: { ru: 'Версия {{v}}', kk: '{{v}} нұсқа', en: 'Version {{v}}', zh: '第{{v}}版' },
    operator: {
      ru: 'Оператор платформы',
      kk: 'Платформа операторы',
      en: 'Platform operator',
      zh: '平台运营方',
    },
  },
} satisfies MessageTree;
