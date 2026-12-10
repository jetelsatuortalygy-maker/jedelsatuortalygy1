import type { MessageTree } from '../types';

/** Stage 14 («до ТОО», docs/09 §1): API error codes. */
export const kycErrors = {
  KYC_REQUIRED: {
    ru: 'Сначала заполните анкету в личном кабинете: ФИО, ИИН и фото удостоверения.',
    kk: 'Алдымен жеке кабинетте сауалнаманы толтырыңыз: аты-жөні, ЖСН және куәлік фотосы.',
    en: 'Please fill in your profile in your account first: full name, IIN and a photo of your ID.',
    zh: '请先在个人中心填写资料：姓名、IIN 和身份证件照片。',
  },
  KYC_PENDING: {
    ru: 'Анкета на проверке у администратора. Это действие откроется сразу после подтверждения.',
    kk: 'Сауалнама әкімшінің тексеруінде. Бұл әрекет расталғаннан кейін бірден ашылады.',
    en: 'Your profile is being checked by an administrator. This action opens as soon as it is approved.',
    zh: '您的资料正在由管理员审核。审核通过后即可进行此操作。',
  },
  KYC_ALREADY_VERIFIED: {
    ru: 'Анкета уже подтверждена. Исправить данные можно через поддержку.',
    kk: 'Сауалнама расталып қойған. Деректерді қолдау қызметі арқылы түзетуге болады.',
    en: 'Your profile is already verified. Contact support to correct your details.',
    zh: '您的资料已通过审核。如需更正信息，请联系客服。',
  },
  PASSPORT_ALREADY_REGISTERED: {
    ru: 'Этот паспорт уже указан в другом аккаунте. Войдите в него или обратитесь в поддержку.',
    kk: 'Бұл паспорт басқа аккаунтта көрсетілген. Соған кіріңіз немесе қолдау қызметіне жүгініңіз.',
    en: 'This passport is already used by another account. Sign in to it or contact support.',
    zh: '该护照已用于其他账户。请登录该账户或联系客服。',
  },
  REGISTRATION_BY_PHONE_ONLY: {
    ru: 'Регистрация сейчас — по номеру телефона. ИИН укажите в анкете после входа.',
    kk: 'Қазір тіркелу телефон нөмірі арқылы. ЖСН-ді кіргеннен кейін сауалнамада көрсетіңіз.',
    en: 'Sign-up is by phone number now. Enter your IIN in the profile after signing in.',
    zh: '目前通过手机号注册。登录后请在资料中填写 IIN。',
  },
  ORG_NOT_VERIFIED: {
    ru: 'Компания ещё на проверке у администратора. Действовать от её имени можно после подтверждения.',
    kk: 'Компания әлі әкімшінің тексеруінде. Оның атынан растаудан кейін әрекет етуге болады.',
    en: 'The company is still being checked by an administrator. You can act on its behalf after approval.',
    zh: '该公司仍在管理员审核中。审核通过后方可代表其操作。',
  },
  KYC_OWN_DECISION: {
    ru: 'Решение по своей анкете принимает другой администратор.',
    kk: 'Өз сауалнамаңыз бойынша шешімді басқа әкімші қабылдайды.',
    en: 'Another administrator must decide on your own profile.',
    zh: '您本人的资料须由其他管理员审核。',
  },
} satisfies MessageTree;

/** In-cabinet notifications (`notifications.<TYPE>`). */
export const kycNotifications = {
  KYC_VERIFIED: {
    title: {
      ru: 'Анкета подтверждена',
      kk: 'Сауалнама расталды',
      en: 'Profile verified',
      zh: '资料已通过审核',
    },
    body: {
      ru: 'Администратор проверил вашу анкету. Теперь можно участвовать в торгах, продавать и выводить деньги.',
      kk: 'Әкімші сауалнамаңызды тексерді. Енді саудаға қатысуға, сатуға және ақша шығаруға болады.',
      en: 'An administrator has checked your profile. You can now bid, sell and withdraw money.',
      zh: '管理员已审核您的资料。现在可以参与竞拍、出售和提现。',
    },
  },
  KYC_REJECTED: {
    title: {
      ru: 'Анкета отклонена',
      kk: 'Сауалнама қабылданбады',
      en: 'Profile rejected',
      zh: '资料未通过审核',
    },
    body: {
      ru: 'Анкету не удалось подтвердить. Причина и что исправить — в разделе «Анкета» личного кабинета.',
      kk: 'Сауалнаманы растау мүмкін болмады. Себебі мен не түзету керегі — жеке кабинеттің «Сауалнама» бөлімінде.',
      en: 'Your profile could not be verified. See the reason and what to fix under “Profile” in your account.',
      zh: '您的资料未能通过审核。原因及修改方法请见个人中心的“资料”栏目。',
    },
  },
} satisfies MessageTree;

/** SMS texts (`sms.<TYPE>`). The sign-in code says that entering it accepts the offer (D22). */
export const kycSms = {
  OTP_PHONE_LOGIN: {
    ru: 'ЖСО: код {{code}}. Вводя код, вы принимаете оферту: {{site}}/rules. Никому не сообщайте.',
    kk: 'ЖСО: код {{code}}. Кодты енгізу арқылы офертаны қабылдайсыз: {{site}}/rules. Ешкімге айтпаңыз.',
    en: 'JSO: code {{code}}. By entering it you accept the offer: {{site}}/rules. Do not share it.',
    zh: 'JSO：验证码{{code}}。输入即表示您接受要约：{{site}}/rules。请勿泄露。',
  },
  KYC_VERIFIED: {
    ru: 'ЖСО: анкета подтверждена. Можно участвовать в торгах.',
    kk: 'ЖСО: сауалнама расталды. Саудаға қатысуға болады.',
    en: 'JSO: your profile is verified. You can take part in auctions.',
    zh: 'JSO：您的资料已通过审核，可以参与竞拍。',
  },
  KYC_REJECTED: {
    ru: 'ЖСО: анкета отклонена. Причина — в личном кабинете.',
    kk: 'ЖСО: сауалнама қабылданбады. Себебі — жеке кабинетте.',
    en: 'JSO: your profile was rejected. See the reason in your account.',
    zh: 'JSO：您的资料未通过审核，原因请见个人中心。',
  },
} satisfies MessageTree;

/** Screens of the site and the admin panel (`kyc.*`). */
export const kyc = {
  login: {
    title: { ru: 'Вход и регистрация', kk: 'Кіру және тіркелу', en: 'Sign in or sign up', zh: '登录或注册' },
    lead: {
      ru: 'Введите номер телефона. Придёт SMS с кодом. Если аккаунта ещё нет, он откроется по этому номеру.',
      kk: 'Телефон нөміріңізді енгізіңіз. Кодпен SMS келеді. Аккаунт әлі болмаса, осы нөмір бойынша ашылады.',
      en: 'Enter your phone number. We will send an SMS code. If you have no account yet, one opens for this number.',
      zh: '请输入手机号码，我们将发送短信验证码。如尚无账户，将以该号码开户。',
    },
    registerLead: {
      ru: 'Аккаунт открывается по номеру телефона. После входа заполните анкету, чтобы участвовать в торгах.',
      kk: 'Аккаунт телефон нөмірі бойынша ашылады. Кіргеннен кейін саудаға қатысу үшін сауалнаманы толтырыңыз.',
      en: 'Your account opens with your phone number. After signing in, fill in your profile to take part in auctions.',
      zh: '账户以手机号开通。登录后请填写资料以参与竞拍。',
    },
    registerAfter: {
      ru: 'Уже есть аккаунт? Тот же экран — просто введите свой номер.',
      kk: 'Аккаунтыңыз бар ма? Сол экран — нөміріңізді енгізіңіз.',
      en: 'Already have an account? Same screen — just enter your number.',
      zh: '已有账户？同一页面，输入您的号码即可。',
    },
    phone: { ru: 'Номер телефона', kk: 'Телефон нөмірі', en: 'Phone number', zh: '手机号码' },
    phoneHint: {
      ru: 'Номер Казахстана, например +7 701 234 56 78',
      kk: 'Қазақстан нөмірі, мысалы +7 701 234 56 78',
      en: 'A Kazakhstan number, e.g. +7 701 234 56 78',
      zh: '哈萨克斯坦号码，例如 +7 701 234 56 78',
    },
    consentLead: {
      ru: 'Вводя код, вы принимаете',
      kk: 'Кодты енгізу арқылы сіз мыналарды қабылдайсыз:',
      en: 'By entering the code you accept the',
      zh: '输入验证码即表示您接受',
    },
    and: { ru: 'и', kk: 'және', en: 'and', zh: '和' },
    confirm: {
      ru: 'Подтвердить и войти',
      kk: 'Растау және кіру',
      en: 'Confirm and sign in',
      zh: '确认并登录',
    },
    changePhone: { ru: 'Изменить номер', kk: 'Нөмірді өзгерту', en: 'Change number', zh: '更换号码' },
  },
  status: {
    NONE: { ru: 'Не заполнена', kk: 'Толтырылмаған', en: 'Not filled in', zh: '未填写' },
    PENDING: { ru: 'На проверке', kk: 'Тексеруде', en: 'Under review', zh: '审核中' },
    VERIFIED: { ru: 'Подтверждена', kk: 'Расталды', en: 'Verified', zh: '已通过' },
    REJECTED: { ru: 'Отклонена', kk: 'Қабылданбады', en: 'Rejected', zh: '未通过' },
  },
  card: {
    title: { ru: 'Анкета', kk: 'Сауалнама', en: 'Profile', zh: '资料' },
    welcomeTitle: { ru: 'Аккаунт создан', kk: 'Аккаунт ашылды', en: 'Account created', zh: '账户已创建' },
    welcome: {
      ru: 'Заполните анкету, чтобы участвовать в торгах. Каталог и кабинет уже доступны.',
      kk: 'Саудаға қатысу үшін сауалнаманы толтырыңыз. Каталог пен кабинет қазірдің өзінде қолжетімді.',
      en: 'Fill in your profile to take part in auctions. The catalogue and your account are open already.',
      zh: '请填写资料以参与竞拍。目录和个人中心已可使用。',
    },
    leadNone: {
      ru: 'Укажите ФИО, ИИН и загрузите фото удостоверения. Администратор сверит данные с фото. После отправки можно подать заявку и создать черновик лота, а торги, продажа и вывод денег откроются после проверки.',
      kk: 'Аты-жөніңізді, ЖСН-ді көрсетіп, куәлік фотосын жүктеңіз. Әкімші деректерді фотомен салыстырады. Жібергеннен кейін өтінім беріп, лоттың жобасын жасауға болады, ал сауда, сату және ақша шығару тексеруден кейін ашылады.',
      en: 'Enter your full name and IIN and upload a photo of your ID. An administrator compares them. Once sent, you can apply and draft a lot; bidding, selling and withdrawals open after the check.',
      zh: '请填写姓名、IIN 并上传身份证件照片，管理员将核对信息。提交后即可报名和创建拍品草稿；竞拍、出售和提现在审核通过后开放。',
    },
    pendingTitle: {
      ru: 'Анкета на проверке',
      kk: 'Сауалнама тексеруде',
      en: 'Profile under review',
      zh: '资料审核中',
    },
    pending: {
      ru: 'Администратор сверит данные с фото документа. Пока можно подать заявку на участие и создать черновик лота. О решении придёт SMS.',
      kk: 'Әкімші деректерді құжат фотосымен салыстырады. Әзірге қатысуға өтінім беріп, лоттың жобасын жасауға болады. Шешім туралы SMS келеді.',
      en: 'An administrator is comparing your details with the photo. Meanwhile you can apply for an auction and draft a lot. You will get an SMS with the decision.',
      zh: '管理员正在将您的信息与证件照片核对。期间可以报名参拍并创建拍品草稿。审核结果将以短信通知。',
    },
    rejectedTitle: {
      ru: 'Анкета отклонена — исправьте и отправьте снова',
      kk: 'Сауалнама қабылданбады — түзетіп, қайта жіберіңіз',
      en: 'Profile rejected — fix it and send again',
      zh: '资料未通过 — 请修改后重新提交',
    },
    submittedAt: { ru: 'Отправлена', kk: 'Жіберілді', en: 'Sent', zh: '提交时间' },
    verifiedAt: { ru: 'Подтверждена', kk: 'Расталды', en: 'Verified', zh: '通过时间' },
  },
  reason: {
    PHOTO_UNREADABLE: {
      ru: 'Фото нечёткое или документ виден не полностью',
      kk: 'Фото анық емес немесе құжат толық көрінбейді',
      en: 'The photo is blurry or the document is not fully visible',
      zh: '照片不清晰或证件未完整显示',
    },
    DATA_MISMATCH: {
      ru: 'ФИО или номер не совпадают с документом',
      kk: 'Аты-жөні немесе нөмір құжатқа сәйкес келмейді',
      en: 'The name or number does not match the document',
      zh: '姓名或号码与证件不符',
    },
    DOCUMENT_EXPIRED: {
      ru: 'Срок действия документа истёк',
      kk: 'Құжаттың мерзімі өткен',
      en: 'The document has expired',
      zh: '证件已过期',
    },
    NOT_A_DOCUMENT: {
      ru: 'Загружен не документ, удостоверяющий личность',
      kk: 'Жеке басты куәландыратын құжат жүктелмеген',
      en: 'The upload is not an identity document',
      zh: '上传的不是身份证件',
    },
    OTHER: { ru: 'Другая причина', kk: 'Басқа себеп', en: 'Other reason', zh: '其他原因' },
  },
  form: {
    nonResident: {
      ru: 'Я не резидент РК',
      kk: 'Мен ҚР резиденті емеспін',
      en: 'I am not a resident of Kazakhstan',
      zh: '我不是哈萨克斯坦居民',
    },
    nonResidentHint: {
      ru: 'Без ИИН: укажите страну и номер паспорта, загрузите фото паспорта.',
      kk: 'ЖСН-сіз: елді және паспорт нөмірін көрсетіп, паспорт фотосын жүктеңіз.',
      en: 'No IIN: enter your country and passport number and upload a photo of your passport.',
      zh: '无 IIN：请填写国家和护照号码，并上传护照照片。',
    },
    fullName: { ru: 'ФИО', kk: 'Аты-жөні', en: 'Full name', zh: '姓名' },
    fullNameHint: {
      ru: 'Как в удостоверении личности',
      kk: 'Жеке куәліктегідей',
      en: 'As in your ID card',
      zh: '与身份证一致',
    },
    fullNameLatinHint: {
      ru: 'Латиницей, как в паспорте',
      kk: 'Латынша, паспорттағыдай',
      en: 'In Latin letters, as in your passport',
      zh: '拉丁字母，与护照一致',
    },
    iinHint: {
      ru: '12 цифр, есть в удостоверении',
      kk: '12 сан, куәлікте бар',
      en: '12 digits, printed on your ID card',
      zh: '12 位数字，见身份证',
    },
    country: { ru: 'Страна паспорта', kk: 'Паспорт елі', en: 'Passport country', zh: '护照国家' },
    passportNo: { ru: 'Номер паспорта', kk: 'Паспорт нөмірі', en: 'Passport number', zh: '护照号码' },
    photoId: {
      ru: 'Фото удостоверения (1–2 файла)',
      kk: 'Куәлік фотосы (1–2 файл)',
      en: 'Photo of the ID card (1–2 files)',
      zh: '身份证照片（1–2 个文件）',
    },
    photoPassport: {
      ru: 'Фото паспорта (1–2 файла)',
      kk: 'Паспорт фотосы (1–2 файл)',
      en: 'Photo of the passport (1–2 files)',
      zh: '护照照片（1–2 个文件）',
    },
    photoHint: {
      ru: 'Обе стороны, текст читается, без бликов. JPG, PNG или PDF.',
      kk: 'Екі жағы да, мәтін оқылады, жарқылсыз. JPG, PNG немесе PDF.',
      en: 'Both sides, text readable, no glare. JPG, PNG or PDF.',
      zh: '正反两面，文字清晰，无反光。JPG、PNG 或 PDF。',
    },
    submit: { ru: 'Отправить на проверку', kk: 'Тексеруге жіберу', en: 'Send for review', zh: '提交审核' },
    privacy: {
      ru: 'Данные видит только администратор платформы, ИИН и паспорт хранятся в зашифрованном виде.',
      kk: 'Деректерді тек платформа әкімшісі көреді, ЖСН мен паспорт шифрланып сақталады.',
      en: 'Only the platform administrator sees these details; IIN and passport are stored encrypted.',
      zh: '仅平台管理员可查看这些信息；IIN 和护照均加密存储。',
    },
  },
  notice: {
    requiredTitle: { ru: 'Нужна анкета', kk: 'Сауалнама қажет', en: 'Profile needed', zh: '需要填写资料' },
    required: {
      ru: 'Для этого действия заполните анкету: ФИО, ИИН и фото удостоверения.',
      kk: 'Бұл әрекет үшін сауалнаманы толтырыңыз: аты-жөні, ЖСН және куәлік фотосы.',
      en: 'For this action, fill in your profile: full name, IIN and a photo of your ID.',
      zh: '进行此操作前，请填写资料：姓名、IIN 和身份证件照片。',
    },
    pendingTitle: {
      ru: 'Анкета на проверке',
      kk: 'Сауалнама тексеруде',
      en: 'Profile under review',
      zh: '资料审核中',
    },
    pending: {
      ru: 'Это действие откроется, когда администратор подтвердит анкету. О решении придёт SMS.',
      kk: 'Бұл әрекет әкімші сауалнаманы растағанда ашылады. Шешім туралы SMS келеді.',
      en: 'This action opens once an administrator approves your profile. You will get an SMS.',
      zh: '管理员审核通过您的资料后即可进行此操作，届时会有短信通知。',
    },
    open: { ru: 'Открыть анкету', kk: 'Сауалнаманы ашу', en: 'Open profile', zh: '打开资料' },
  },
  company: {
    needKyc: {
      ru: 'Добавить компанию можно после подтверждения анкеты.',
      kk: 'Компанияны сауалнама расталғаннан кейін қосуға болады.',
      en: 'You can add a company once your profile is verified.',
      zh: '资料审核通过后即可添加公司。',
    },
    lead: {
      ru: 'Без Smart Bridge компанию подтверждает администратор по документу. До решения действовать от её имени нельзя.',
      kk: 'Smart Bridge-сіз компанияны әкімші құжат бойынша растайды. Шешімге дейін оның атынан әрекет етуге болмайды.',
      en: 'Without Smart Bridge an administrator confirms the company from its document. Until then you cannot act on its behalf.',
      zh: '在没有 Smart Bridge 的情况下，由管理员根据文件确认公司。确认前不能代表公司操作。',
    },
    name: { ru: 'Название компании', kk: 'Компания атауы', en: 'Company name', zh: '公司名称' },
    role: { ru: 'Ваша роль', kk: 'Сіздің рөліңіз', en: 'Your role', zh: '您的身份' },
    doc: { ru: 'Документ', kk: 'Құжат', en: 'Document', zh: '文件' },
    docDirector: {
      ru: 'Справка о государственной регистрации и приказ о назначении руководителя (PDF или фото).',
      kk: 'Мемлекеттік тіркеу туралы анықтама және басшыны тағайындау туралы бұйрық (PDF немесе фото).',
      en: 'Registration certificate and the order appointing the director (PDF or photo).',
      zh: '国家注册证明及任命负责人的命令（PDF 或照片）。',
    },
    docRepresentative: {
      ru: 'Справка о государственной регистрации и доверенность на ваше имя (PDF или фото).',
      kk: 'Мемлекеттік тіркеу туралы анықтама және сіздің атыңызға сенімхат (PDF немесе фото).',
      en: 'Registration certificate and a power of attorney in your name (PDF or photo).',
      zh: '国家注册证明及以您名义出具的授权书（PDF 或照片）。',
    },
    submit: { ru: 'Отправить на проверку', kk: 'Тексеруге жіберу', en: 'Send for review', zh: '提交审核' },
    adminPending: {
      ru: 'Новая компания — ручная проверка',
      kk: 'Жаңа компания — қолмен тексеру',
      en: 'New company — manual check',
      zh: '新公司 — 人工审核',
    },
  },
  admin: {
    tabKyc: { ru: 'Анкеты', kk: 'Сауалнамалар', en: 'Profiles', zh: '资料' },
    tabJournal: { ru: 'Журнал проверок', kk: 'Тексерулер журналы', en: 'Checks log', zh: '审核日志' },
    submitted: { ru: 'Отправлена', kk: 'Жіберілді', en: 'Sent', zh: '提交时间' },
    decided: { ru: 'Решение', kk: 'Шешім', en: 'Decided', zh: '决定时间' },
    document: { ru: 'ИИН / паспорт', kk: 'ЖСН / паспорт', en: 'IIN / passport', zh: 'IIN / 护照' },
    phone: { ru: 'Телефон', kk: 'Телефон', en: 'Phone', zh: '电话' },
    nonResident: {
      ru: 'Нерезидент, {{country}}',
      kk: 'Бейрезидент, {{country}}',
      en: 'Non-resident, {{country}}',
      zh: '非居民，{{country}}',
    },
    check: { ru: 'Проверить', kk: 'Тексеру', en: 'Check', zh: '审核' },
    open: { ru: 'Открыть', kk: 'Ашу', en: 'Open', zh: '打开' },
    empty: { ru: 'Анкет нет.', kk: 'Сауалнама жоқ.', en: 'No profiles.', zh: '暂无资料。' },
    back: { ru: 'К анкетам', kk: 'Сауалнамаларға', en: 'Back to profiles', zh: '返回资料列表' },
    cardTitle: {
      ru: 'Анкета пользователя',
      kk: 'Пайдаланушы сауалнамасы',
      en: 'User profile',
      zh: '用户资料',
    },
    banned: {
      ru: 'Пользователь в реестре ограничений',
      kk: 'Пайдаланушы шектеулер тізілімінде',
      en: 'The user is in the ban registry',
      zh: '该用户在限制名单中',
    },
    documentPhoto: { ru: 'Фото документа', kk: 'Құжат фотосы', en: 'Document photo', zh: '证件照片' },
    data: { ru: 'Данные анкеты', kk: 'Сауалнама деректері', en: 'Profile details', zh: '资料信息' },
    birthDate: {
      ru: 'Дата рождения (из ИИН)',
      kk: 'Туған күні (ЖСН-нен)',
      en: 'Date of birth (from IIN)',
      zh: '出生日期（据 IIN）',
    },
    reason: { ru: 'Причина', kk: 'Себеп', en: 'Reason', zh: '原因' },
    history: {
      ru: 'Прошлые анкеты ({{n}})',
      kk: 'Бұрынғы сауалнамалар ({{n}})',
      en: 'Earlier submissions ({{n}})',
      zh: '以往提交（{{n}}）',
    },
    compareHint: {
      ru: 'Сверьте ФИО, номер и дату рождения с фото. Открытие карточки записано в журнал.',
      kk: 'Аты-жөнін, нөмірін және туған күнін фотомен салыстырыңыз. Карточканы ашу журналға жазылды.',
      en: 'Compare the name, number and date of birth with the photo. Opening this card is logged.',
      zh: '请将姓名、号码和出生日期与照片核对。打开此卡片已记录在日志中。',
    },
    approve: { ru: 'Подтвердить анкету', kk: 'Сауалнаманы растау', en: 'Approve profile', zh: '通过资料' },
    reject: { ru: 'Отклонить', kk: 'Қабылдамау', en: 'Reject', zh: '拒绝' },
    rejectConfirm: {
      ru: 'Отклонить анкету',
      kk: 'Сауалнаманы қабылдамау',
      en: 'Reject profile',
      zh: '拒绝资料',
    },
    comment: { ru: 'Что исправить', kk: 'Нені түзету керек', en: 'What to fix', zh: '需修改的内容' },
    commentHint: {
      ru: 'Пользователь увидит этот текст в кабинете.',
      kk: 'Пайдаланушы бұл мәтінді кабинетте көреді.',
      en: 'The user will see this text in their account.',
      zh: '用户将在个人中心看到此文字。',
    },
    anyKyc: { ru: 'Анкета: все', kk: 'Сауалнама: барлығы', en: 'Profile: all', zh: '资料：全部' },
    bySmsCode: {
      ru: 'принято кодом из SMS',
      kk: 'SMS кодымен қабылданды',
      en: 'accepted by SMS code',
      zh: '通过短信验证码接受',
    },
  },
} satisfies MessageTree;
