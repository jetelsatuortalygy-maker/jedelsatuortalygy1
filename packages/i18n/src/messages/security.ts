import type { MessageTree } from '../types';

/** Stage 7: error texts (merged into `errors`). */
export const securityErrors = {
  REQUISITES_INVALID: {
    ru: 'Номер карты или счёта указан неверно. Проверьте и введите ещё раз',
    kk: 'Карта немесе шот нөмірі дұрыс көрсетілмеген. Тексеріп, қайта енгізіңіз',
    en: 'The card or account number is incorrect. Please check it and enter it again',
    zh: '银行卡或账户号码有误，请检查后重新输入',
  },
  REQUISITES_REQUIRED: {
    ru: 'Сначала добавьте реквизиты для выплаты',
    kk: 'Алдымен төлем деректемелерін қосыңыз',
    en: 'Please add your payout details first',
    zh: '请先添加收款账户',
  },
  PAYOUT_COOLDOWN: {
    ru: 'Вывод временно закрыт для вашей безопасности: недавно менялись реквизиты, телефон или был вход с нового устройства. Попробуйте позже',
    kk: 'Қауіпсіздігіңіз үшін ақшаны шығару уақытша жабық: жуырда деректемелер, телефон өзгерген немесе жаңа құрылғыдан кіру болған. Кейінірек қайталап көріңіз',
    en: 'Withdrawals are temporarily blocked for your security: your payout details or phone were changed recently, or there was a sign-in from a new device. Please try again later',
    zh: '为了您的安全，提现暂时关闭：近期更改过收款账户或手机号，或有新设备登录。请稍后再试',
  },
  PAYOUT_INSUFFICIENT_FUNDS: {
    ru: 'Недостаточно доступных средств для вывода',
    kk: 'Шығару үшін қолжетімді қаражат жеткіліксіз',
    en: 'Not enough available funds to withdraw',
    zh: '可提现余额不足',
  },
  PAYOUT_NOT_FOUND: {
    ru: 'Заявка на вывод не найдена',
    kk: 'Ақшаны шығару өтінімі табылмады',
    en: 'Withdrawal request not found',
    zh: '未找到提现申请',
  },
  PAYOUT_WRONG_STATE: {
    ru: 'Заявка на вывод уже обработана, это действие недоступно',
    kk: 'Ақшаны шығару өтінімі өңделіп қойған, бұл әрекет қолжетімсіз',
    en: 'This withdrawal request has already been processed, so this action is not available',
    zh: '该提现申请已处理，无法执行此操作',
  },
  PAYOUTS_PAUSED: {
    ru: 'Выплаты временно приостановлены: идёт сверка с банком. Попробуйте позже',
    kk: 'Төлемдер уақытша тоқтатылды: банкпен салыстырып тексеру жүріп жатыр. Кейінірек қайталап көріңіз',
    en: 'Payouts are temporarily paused while we reconcile with the bank. Please try again later',
    zh: '付款暂时暂停：正在与银行对账。请稍后再试',
  },
  PHONE_CHANGE_NOT_STARTED: {
    ru: 'Смена телефона не начата или время вышло. Начните заново',
    kk: 'Телефонды ауыстыру басталмаған немесе уақыты өтіп кетті. Қайтадан бастаңыз',
    en: 'The phone change has not been started or has timed out. Please start again',
    zh: '更换手机号未开始或已超时，请重新开始',
  },
  DISPUTE_NOT_FOUND: {
    ru: 'Спор не найден',
    kk: 'Дау табылмады',
    en: 'Dispute not found',
    zh: '未找到争议',
  },
  DISPUTE_ALREADY_OPEN: {
    ru: 'По этой сделке уже открыт спор',
    kk: 'Бұл мәміле бойынша дау әлдеқашан ашылған',
    en: 'A dispute is already open for this deal',
    zh: '该交易已有争议在处理中',
  },
  DISPUTE_NOT_ALLOWED: {
    ru: 'На этом шаге сделки спор открыть нельзя',
    kk: 'Мәміленің бұл қадамында дау ашуға болмайды',
    en: 'A dispute cannot be opened at this step of the deal',
    zh: '交易当前阶段无法发起争议',
  },
  DISPUTE_OPEN: {
    ru: 'По сделке открыт спор. Сначала нужно вынести решение по спору',
    kk: 'Мәміле бойынша дау ашық. Алдымен дау бойынша шешім шығару керек',
    en: 'A dispute is open for this deal. The dispute must be resolved first',
    zh: '该交易有未解决的争议，需先对争议作出裁决',
  },
  DISPUTE_CLOSED: {
    ru: 'Спор уже закрыт',
    kk: 'Дау әлдеқашан жабылған',
    en: 'The dispute is already closed',
    zh: '争议已关闭',
  },
  BAN_NOT_FOUND: {
    ru: 'Ограничение не найдено или уже не действует',
    kk: 'Шектеу табылмады немесе қазір әрекет етпейді',
    en: 'Restriction not found or no longer active',
    zh: '未找到该限制，或限制已失效',
  },
  BAN_ALREADY_ACTIVE: {
    ru: 'Для этого субъекта уже действует ограничение',
    kk: 'Бұл субъектіге шектеу әлдеқашан қолданылып тұр',
    en: 'A restriction is already active for this account',
    zh: '该对象已被限制',
  },
  APPROVAL_NOT_FOUND: {
    ru: 'Запрос на согласование не найден',
    kk: 'Келісу сұрауы табылмады',
    en: 'Approval request not found',
    zh: '未找到审批请求',
  },
  REFUND_OVERRIDE_NOT_ALLOWED: {
    ru: 'Этот задаток нельзя вернуть вручную: от него зависит сделка или торги',
    kk: 'Бұл кепілақыны қолмен қайтаруға болмайды: оған мәміле немесе сауда тәуелді',
    en: 'This deposit cannot be refunded manually: a deal or an auction depends on it',
    zh: '该保证金无法手动退还：有交易或竞拍依赖于它',
  },
  ADJUSTMENT_INSUFFICIENT_FUNDS: {
    ru: 'Недостаточно средств для такой корректировки',
    kk: 'Мұндай түзету үшін қаражат жеткіліксіз',
    en: 'Not enough funds for this adjustment',
    zh: '余额不足，无法进行此调整',
  },
} satisfies MessageTree;

/** Stage 7: in-cabinet notifications (merged into `notifications`): `<TYPE>.title/body`. */
export const securityNotifications = {
  REQUISITES_CHANGED: {
    title: {
      ru: 'Реквизиты для выплат изменены',
      kk: 'Төлем деректемелері өзгертілді',
      en: 'Payout details changed',
      zh: '收款账户已更改',
    },
    body: {
      ru: 'Новые реквизиты: {{masked}}. Для вашей безопасности вывод средств закрыт на {{hours}} ч. Если это были не вы — срочно обратитесь в поддержку.',
      kk: 'Жаңа деректемелер: {{masked}}. Қауіпсіздігіңіз үшін ақшаны шығару {{hours}} сағатқа жабылды. Егер бұл сіз болмасаңыз — шұғыл түрде қолдау қызметіне хабарласыңыз.',
      en: 'New payout details: {{masked}}. For your security, withdrawals are blocked for {{hours}} h. If this was not you, contact support immediately.',
      zh: '新的收款账户：{{masked}}。为了您的安全，提现已关闭 {{hours}} 小时。如非本人操作，请立即联系客服。',
    },
  },
  PAYOUT_TO_APPROVE: {
    title: {
      ru: 'Новая заявка на вывод',
      kk: 'Ақшаны шығаруға жаңа өтінім',
      en: 'New withdrawal request',
      zh: '新的提现申请',
    },
    body: {
      ru: 'Пользователь запросил вывод {{amount}}. Проверьте заявку в разделе «Выплаты».',
      kk: 'Пайдаланушы {{amount}} шығаруды сұрады. Өтінімді «Төлемдер» бөлімінде тексеріңіз.',
      en: 'A user requested a withdrawal of {{amount}}. Review the request in the “Payouts” section.',
      zh: '用户申请提现 {{amount}}。请在“付款”栏目中审核该申请。',
    },
  },
  PAYOUT_REJECTED: {
    title: {
      ru: 'В выводе отказано',
      kk: 'Ақшаны шығаруға бас тартылды',
      en: 'Withdrawal declined',
      zh: '提现被拒绝',
    },
    body: {
      ru: 'Заявка на вывод {{amount}} отклонена. Причина: {{reason}}. Деньги снова доступны на балансе.',
      kk: '{{amount}} шығару өтінімі қабылданбады. Себебі: {{reason}}. Ақша қайтадан балансыңызда қолжетімді.',
      en: 'Your withdrawal request for {{amount}} was declined. Reason: {{reason}}. The money is available on your balance again.',
      zh: '{{amount}} 的提现申请已被拒绝。原因：{{reason}}。资金已重新回到您的余额。',
    },
  },
  PAYOUT_SENT: {
    title: {
      ru: 'Деньги отправлены',
      kk: 'Ақша жіберілді',
      en: 'Money sent',
      zh: '款项已发出',
    },
    body: {
      ru: 'Вывод {{amount}} отправлен в банк. Обычно деньги приходят в течение 1–3 рабочих дней.',
      kk: '{{amount}} шығару банкке жіберілді. Әдетте ақша 1–3 жұмыс күні ішінде келеді.',
      en: 'Your withdrawal of {{amount}} has been sent to the bank. The money usually arrives within 1–3 business days.',
      zh: '{{amount}} 的提现已提交银行。款项通常在 1–3 个工作日内到账。',
    },
  },
  PAYOUT_FAILED: {
    title: {
      ru: 'Банк не принял выплату',
      kk: 'Банк төлемді қабылдамады',
      en: 'The bank did not accept the payout',
      zh: '银行未接受付款',
    },
    body: {
      ru: 'Банк отклонил вывод {{amount}}. Деньги снова доступны на балансе. Проверьте реквизиты и попробуйте ещё раз.',
      kk: 'Банк {{amount}} шығаруды қабылдамады. Ақша қайтадан балансыңызда қолжетімді. Деректемелерді тексеріп, қайта көріңіз.',
      en: 'The bank rejected your withdrawal of {{amount}}. The money is available on your balance again. Check your payout details and try again.',
      zh: '银行拒绝了 {{amount}} 的提现。资金已重新回到您的余额。请检查收款账户后重试。',
    },
  },
  PHONE_CHANGED: {
    title: {
      ru: 'Номер телефона изменён',
      kk: 'Телефон нөмірі өзгертілді',
      en: 'Phone number changed',
      zh: '手机号已更改',
    },
    body: {
      ru: 'Новый номер: {{phone}}. Для вашей безопасности вывод средств закрыт на {{hours}} ч.',
      kk: 'Жаңа нөмір: {{phone}}. Қауіпсіздігіңіз үшін ақшаны шығару {{hours}} сағатқа жабылды.',
      en: 'New number: {{phone}}. For your security, withdrawals are blocked for {{hours}} h.',
      zh: '新号码：{{phone}}。为了您的安全，提现已关闭 {{hours}} 小时。',
    },
  },
  DISPUTE_OPENED: {
    title: {
      ru: 'По сделке открыт спор',
      kk: 'Мәміле бойынша дау ашылды',
      en: 'A dispute was opened on your deal',
      zh: '交易已发起争议',
    },
    body: {
      ru: 'Другая сторона открыла спор по лоту «{{title}}». Сроки сделки остановлены до решения администратора. Вы можете написать свою позицию в карточке сделки.',
      kk: 'Екінші тарап «{{title}}» лоты бойынша дау ашты. Мәміле мерзімдері әкімшінің шешіміне дейін тоқтатылды. Өз ұстанымыңызды мәміле карточкасына жаза аласыз.',
      en: 'The other party opened a dispute on the lot “{{title}}”. Deal deadlines are paused until the administrator decides. You can write your side in the deal page.',
      zh: '对方就拍品“{{title}}”发起了争议。交易期限已暂停，直至管理员作出裁决。您可以在交易页面中说明您的立场。',
    },
  },
  DISPUTE_TO_REVIEW: {
    title: {
      ru: 'Новый спор по сделке',
      kk: 'Мәміле бойынша жаңа дау',
      en: 'New dispute on a deal',
      zh: '交易有新的争议',
    },
    body: {
      ru: 'Открыт спор по лоту «{{title}}». Нужно рассмотреть и вынести решение.',
      kk: '«{{title}}» лоты бойынша дау ашылды. Қарап, шешім шығару керек.',
      en: 'A dispute was opened on the lot “{{title}}”. It needs to be reviewed and decided.',
      zh: '拍品“{{title}}”已发起争议，需要审理并作出裁决。',
    },
  },
  DISPUTE_MESSAGE: {
    title: {
      ru: 'Новое сообщение в споре',
      kk: 'Дауда жаңа хабарлама',
      en: 'New message in a dispute',
      zh: '争议中有新消息',
    },
    body: {
      ru: 'В споре по лоту «{{title}}» появилось новое сообщение.',
      kk: '«{{title}}» лоты бойынша дауда жаңа хабарлама пайда болды.',
      en: 'There is a new message in the dispute on the lot “{{title}}”.',
      zh: '拍品“{{title}}”的争议中有一条新消息。',
    },
  },
  DISPUTE_RESOLVED: {
    title: {
      ru: 'Спор закрыт',
      kk: 'Дау жабылды',
      en: 'Dispute closed',
      zh: '争议已关闭',
    },
    body: {
      ru: 'Администратор вынес решение по спору (лот «{{title}}»). Сроки сделки снова идут. Решение — в карточке сделки.',
      kk: 'Әкімші дау бойынша шешім шығарды («{{title}}» лоты). Мәміле мерзімдері қайта жүріп жатыр. Шешім — мәміле карточкасында.',
      en: 'The administrator has decided the dispute (lot “{{title}}”). Deal deadlines are running again. The decision is in the deal page.',
      zh: '管理员已对争议（拍品“{{title}}”）作出裁决。交易期限已恢复计时。裁决内容见交易页面。',
    },
  },
  BALANCE_CREDITED: {
    title: {
      ru: 'Баланс пополнен оператором',
      kk: 'Баланс оператор арқылы толықтырылды',
      en: 'Balance topped up by the operator',
      zh: '运营方已为您的余额充值',
    },
    body: {
      ru: 'На ваш баланс зачислено {{amount}}. Основание: {{reason}}.',
      kk: 'Балансыңызға {{amount}} есептелді. Негіздеме: {{reason}}.',
      en: '{{amount}} has been credited to your balance. Reason: {{reason}}.',
      zh: '已向您的余额入账 {{amount}}。依据：{{reason}}。',
    },
  },
  BALANCE_DEBITED: {
    title: {
      ru: 'Списание с баланса оператором',
      kk: 'Баланстан оператор есептен шығарды',
      en: 'Balance debited by the operator',
      zh: '运营方已从您的余额扣款',
    },
    body: {
      ru: 'С вашего баланса списано {{amount}}. Основание: {{reason}}.',
      kk: 'Балансыңыздан {{amount}} есептен шығарылды. Негіздеме: {{reason}}.',
      en: '{{amount}} has been debited from your balance. Reason: {{reason}}.',
      zh: '已从您的余额扣除 {{amount}}。依据：{{reason}}。',
    },
  },
} satisfies MessageTree;

/** Stage 7: SMS texts (merged into `sms`). */
export const securitySms = {
  OTP_CHANGE_REQUISITES: {
    ru: 'Код {{code}} для смены реквизитов выплат в ЖСО. Никому не сообщайте.',
    kk: 'ЖСО-да төлем деректемелерін ауыстыру коды: {{code}}. Ешкімге айтпаңыз.',
    en: 'Code {{code}} to change payout details on JSO. Do not share it with anyone.',
    zh: 'JSO 更改收款账户验证码：{{code}}。请勿告知任何人。',
  },
  OTP_PAYOUT: {
    ru: 'Код {{code}} для вывода {{amount}}. Никому не сообщайте.',
    kk: '{{amount}} шығару коды: {{code}}. Ешкімге айтпаңыз.',
    en: 'Code {{code}} to withdraw {{amount}}. Do not share it with anyone.',
    zh: '提现 {{amount}} 验证码：{{code}}。请勿告知任何人。',
  },
  OTP_CHANGE_PHONE: {
    ru: 'Код {{code}} для смены номера телефона в ЖСО. Никому не сообщайте.',
    kk: 'ЖСО-да телефон нөмірін ауыстыру коды: {{code}}. Ешкімге айтпаңыз.',
    en: 'Code {{code}} to change your phone number on JSO. Do not share it with anyone.',
    zh: 'JSO 更换手机号验证码：{{code}}。请勿告知任何人。',
  },
  PHONE_CHANGED_OLD: {
    ru: 'ЖСО: номер телефона вашего профиля изменён на {{phone}}. Если это не вы — срочно обратитесь в поддержку.',
    kk: 'ЖСО: профиліңіздің телефон нөмірі {{phone}} болып өзгертілді. Егер бұл сіз болмасаңыз — шұғыл түрде қолдау қызметіне хабарласыңыз.',
    en: 'JSO: the phone number on your profile was changed to {{phone}}. If this was not you, contact support immediately.',
    zh: 'JSO：您账户的手机号已更改为 {{phone}}。如非本人操作，请立即联系客服。',
  },
  REQUISITES_CHANGED: {
    ru: 'ЖСО: реквизиты выплат изменены на {{masked}}. Вывод закрыт на {{hours}} ч. Если это не вы — обратитесь в поддержку.',
    kk: 'ЖСО: төлем деректемелері {{masked}} болып өзгертілді. Шығару {{hours}} сағатқа жабылды. Егер бұл сіз болмасаңыз — қолдау қызметіне хабарласыңыз.',
    en: 'JSO: payout details changed to {{masked}}. Withdrawals are blocked for {{hours}} h. If this was not you, contact support.',
    zh: 'JSO：收款账户已更改为 {{masked}}。提现已关闭 {{hours}} 小时。如非本人操作，请联系客服。',
  },
  PAYOUT_REJECTED: {
    ru: 'ЖСО: в выводе {{amount}} отказано. Деньги снова на балансе.',
    kk: 'ЖСО: {{amount}} шығаруға бас тартылды. Ақша қайтадан балансыңызда.',
    en: 'JSO: your withdrawal of {{amount}} was declined. The money is back on your balance.',
    zh: 'JSO：{{amount}} 的提现被拒绝。资金已退回您的余额。',
  },
  PAYOUT_SENT: {
    ru: 'ЖСО: вывод {{amount}} отправлен в банк.',
    kk: 'ЖСО: {{amount}} шығару банкке жіберілді.',
    en: 'JSO: your withdrawal of {{amount}} was sent to the bank.',
    zh: 'JSO：{{amount}} 的提现已提交银行。',
  },
  PAYOUT_FAILED: {
    ru: 'ЖСО: банк отклонил вывод {{amount}}. Деньги снова на балансе.',
    kk: 'ЖСО: банк {{amount}} шығаруды қабылдамады. Ақша қайтадан балансыңызда.',
    en: 'JSO: the bank rejected your withdrawal of {{amount}}. The money is back on your balance.',
    zh: 'JSO：银行拒绝了 {{amount}} 的提现。资金已退回您的余额。',
  },
  DISPUTE_OPENED: {
    ru: 'ЖСО: по сделке «{{title}}» открыт спор. Сроки остановлены. Подробности в кабинете.',
    kk: 'ЖСО: «{{title}}» мәмілесі бойынша дау ашылды. Мерзімдер тоқтатылды. Толығырақ кабинетте.',
    en: 'JSO: a dispute was opened on the deal “{{title}}”. Deadlines are paused. Details in your account.',
    zh: 'JSO：交易“{{title}}”已发起争议。期限已暂停。详情请见您的账户。',
  },
  DISPUTE_RESOLVED: {
    ru: 'ЖСО: спор по сделке «{{title}}» закрыт. Решение в кабинете.',
    kk: 'ЖСО: «{{title}}» мәмілесі бойынша дау жабылды. Шешім кабинетте.',
    en: 'JSO: the dispute on the deal “{{title}}” is closed. The decision is in your account.',
    zh: 'JSO：交易“{{title}}”的争议已关闭。裁决见您的账户。',
  },
} satisfies MessageTree;
