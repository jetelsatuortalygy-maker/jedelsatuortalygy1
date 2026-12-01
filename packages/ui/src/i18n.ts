import i18next from 'i18next';
import { initReactI18next, useTranslation } from 'react-i18next';
import { resources } from '@jso/i18n';
import { LANGS, type Lang } from '@jso/shared';
import { ApiError } from './api';

const STORAGE_KEY = 'jso.lang';

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && (LANGS as readonly string[]).includes(saved)) return saved as Lang;
  } catch {
    /* storage unavailable */
  }
  const nav = typeof navigator !== 'undefined' ? navigator.language : 'ru';
  if (nav.startsWith('kk')) return 'kk';
  if (nav.startsWith('en')) return 'en';
  if (nav.startsWith('zh')) return 'zh-Hans';
  return 'ru';
}

export function initI18n(): typeof i18next {
  if (!i18next.isInitialized) {
    void i18next.use(initReactI18next).init({
      resources: Object.fromEntries(LANGS.map((l) => [l, { translation: resources[l] }])),
      lng: initialLang(),
      fallbackLng: 'ru',
      interpolation: { escapeValue: false },
      returnNull: false,
    });
    i18next.on('languageChanged', (lng) => {
      try {
        localStorage.setItem(STORAGE_KEY, lng);
      } catch {
        /* ignore */
      }
      document.documentElement.lang = lng;
    });
    document.documentElement.lang = i18next.language;
  }
  return i18next;
}

/** Translates an API error (by code) or any other error into the current language. */
export function useErrorText(): (err: unknown) => string {
  const { t } = useTranslation();
  return (err: unknown) => {
    if (err instanceof ApiError) {
      // zod issues carry error codes as messages (e.g. INVALID_IIN) — show the most specific one.
      const issues = (err.details as { issues?: Array<{ message?: string }> } | undefined)?.issues;
      const issueCode =
        err.code === 'VALIDATION_FAILED'
          ? issues?.find((i) => i.message && /^[A-Z_]+$/.test(i.message))?.message
          : undefined;
      if (issueCode) {
        const ik = `errors.${issueCode}`;
        const it = t(ik);
        if (it !== ik) return it;
      }
      const key = `errors.${err.code}`;
      const txt = t(key, (err.details ?? {}) as Record<string, string>);
      return txt === key ? t('errors.INTERNAL') : txt;
    }
    return t('errors.INTERNAL');
  };
}

export const currentLang = (): Lang => (i18next.language as Lang) ?? 'ru';

/** Date/time in Asia/Almaty, in the current UI language. */
export function formatDateTime(value: string | Date | null | undefined, withTime = true): string {
  if (!value) return '—';
  const d = typeof value === 'string' ? new Date(value) : value;
  const lang = i18next.language || 'ru';
  return new Intl.DateTimeFormat(lang, {
    timeZone: 'Asia/Almaty',
    dateStyle: 'short',
    ...(withTime ? { timeStyle: 'short' } : {}),
  }).format(d);
}
