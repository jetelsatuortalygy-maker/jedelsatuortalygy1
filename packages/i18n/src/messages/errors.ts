import type { MessageTree } from '../types';

/** Translations for API error codes (`errors.<CODE>`). Every code in @jso/shared ERROR_CODES must be here. */
export const errors = {
  INTERNAL: {
    ru: 'Внутренняя ошибка. Попробуйте ещё раз позже.',
    kk: 'Ішкі қате. Кейінірек қайталап көріңіз.',
    en: 'Internal error. Please try again later.',
    zh: '内部错误，请稍后重试。',
  },
  VALIDATION_FAILED: {
    ru: 'Проверьте правильность заполнения полей.',
    kk: 'Өрістердің дұрыс толтырылғанын тексеріңіз.',
    en: 'Please check the fields.',
    zh: '请检查填写的内容。',
  },
  NOT_FOUND: { ru: 'Не найдено.', kk: 'Табылмады.', en: 'Not found.', zh: '未找到。' },
  UNAUTHENTICATED: { ru: 'Войдите в аккаунт.', kk: 'Аккаунтқа кіріңіз.', en: 'Please sign in.', zh: '请先登录。' },
  ACCESS_DENIED: {
    ru: 'Доступ запрещён. Если вы считаете это ошибкой, обратитесь в поддержку.',
    kk: 'Кіруге тыйым салынған. Қате деп ойласаңыз, қолдау қызметіне жүгініңіз.',
    en: 'Access denied. If you believe this is a mistake, contact support.',
    zh: '访问被拒绝。如认为有误，请联系客服。',
  },
  CSRF_INVALID: {
    ru: 'Сессия устарела. Обновите страницу.',
    kk: 'Сессия ескірді. Бетті жаңартыңыз.',
    en: 'Session expired. Please reload the page.',
    zh: '会话已过期，请刷新页面。',
  },
  RATE_LIMITED: {
    ru: 'Слишком много попыток. Подождите и попробуйте снова.',
    kk: 'Әрекеттер тым көп. Күте тұрып, қайталаңыз.',
    en: 'Too many attempts. Please wait and try again.',
    zh: '尝试次数过多，请稍后再试。',
  },
  IDEMPOTENCY_KEY_REQUIRED: {
    ru: 'Не передан ключ идемпотентности.',
    kk: 'Идемпотенттілік кілті берілмеген.',
    en: 'Idempotency key is required.',
    zh: '缺少幂等键。',
  },
  IDEMPOTENCY_KEY_REUSED: {
    ru: 'Ключ запроса уже использован для другого действия.',
    kk: 'Сұрау кілті басқа әрекет үшін қолданылған.',
    en: 'This request key was already used for a different action.',
    zh: '该请求键已用于其他操作。',
  },
  IDEMPOTENCY_IN_PROGRESS: {
    ru: 'Запрос уже обрабатывается.',
    kk: 'Сұрау өңделуде.',
    en: 'The request is already being processed.',
    zh: '请求正在处理中。',
  },
  INVALID_STATE_TRANSITION: {
    ru: 'Действие недоступно в текущем статусе.',
    kk: 'Ағымдағы мәртебеде әрекет қолжетімсіз.',
    en: 'This action is not available in the current status.',
    zh: '当前状态下无法执行此操作。',
  },
  DEMO_ONLY: {
    ru: 'Доступно только в демо-режиме.',
    kk: 'Тек демо-режимде қолжетімді.',
    en: 'Available in demo mode only.',
    zh: '仅在演示模式下可用。',
  },
} satisfies MessageTree;
