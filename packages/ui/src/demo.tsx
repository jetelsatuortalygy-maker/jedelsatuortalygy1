import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Button } from './components';
import { Icon } from './icons';
import { formatDateTime, useErrorText } from './i18n';
import type { Api } from './api';
import { cx } from './cx';

interface DemoSms {
  id: string;
  phone: string;
  text: string;
  createdAt: string;
}
interface DemoAccountRow {
  key: string;
  userId: string;
  fullName: string;
  iin: string | null;
  cert: string | null;
  phone: string;
  roles: string[];
  label: { ru: string; kk: string; en: string; zh: string };
  status: string;
}

function labelFor(l: DemoAccountRow['label'], lang: string): string {
  if (lang === 'zh-Hans') return l.zh;
  return (l as unknown as Record<string, string>)[lang] ?? l.ru;
}

/**
 * Demo panel (APP_MODE=demo only, inside `DemoBanner`): SMS inbox with codes and one-click sign-in for seed accounts.
 * `kind="admin"` shows only admin accounts and opens admin sessions.
 */
export function DemoPanel({
  api,
  kind,
  onLoggedIn,
  onUseCode,
}: {
  api: Api;
  kind: 'web' | 'admin';
  onLoggedIn: () => void | Promise<void>;
  onUseCode?: (code: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const errText = useErrorText();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'sms' | 'accounts'>('sms');
  const [err, setErr] = useState<string | null>(null);
  const sms = useQuery({
    queryKey: ['demo', 'sms'],
    queryFn: () => api.get<DemoSms[]>('/demo/sms'),
    enabled: open,
    refetchInterval: open ? 2000 : false,
  });
  const accounts = useQuery({
    queryKey: ['demo', 'accounts'],
    queryFn: () => api.get<DemoAccountRow[]>('/demo/accounts'),
    enabled: open && tab === 'accounts',
  });
  const rows = (accounts.data ?? []).filter((a) =>
    kind === 'admin' ? a.roles.includes('ADMIN') || a.roles.includes('OWNER') : true,
  );

  async function quick(userId: string) {
    setErr(null);
    try {
      await api.post('/demo/login', { userId, admin: kind === 'admin' });
      setOpen(false);
      await onLoggedIn();
    } catch (e) {
      setErr(errText(e));
      // The site shows a full «access restricted» screen for a ban: get out of its way.
      if (kind === 'web' && (e as { code?: string }).code === 'ACCOUNT_BANNED') setOpen(false);
    }
  }

  // Rendered as the `action` of `DemoBanner`: on a phone the button sits in the yellow strip (nothing floats over
  // forms and pinned buttons), the panel opens under it; from `md` up it floats in the bottom right corner.
  return (
    <div className="relative z-40 shrink-0 md:fixed md:bottom-4 md:right-4 md:flex md:flex-col md:items-end" data-testid="demo-panel">
      {open && (
        <div className="absolute right-0 top-full mt-2 flex max-h-[70vh] w-[min(92vw,400px)] animate-jso-in flex-col overflow-hidden rounded-2xl bg-white text-left shadow-float md:static md:mb-3 md:mt-0">
          <div className="flex items-center justify-between bg-demo px-4 py-2.5 shadow-[inset_0_-1px_0_#E5C54B]">
            <span className="flex items-center gap-2 text-sm font-semibold text-demo-ink">
              <Icon name="flask" />
              {t('auth.demo.title')}
            </span>
            <button
              className="flex h-8 w-8 items-center justify-center rounded-md text-demo-ink hover:bg-black/5"
              onClick={() => setOpen(false)}
              aria-label={t('common.close')}
            >
              <Icon name="x" />
            </button>
          </div>
          <div className="m-3 mb-0 grid grid-cols-2 gap-0.5 rounded-lg bg-well p-[3px] text-sm">
            {(['sms', 'accounts'] as const).map((k) => (
              <button
                key={k}
                className={cx(
                  'min-h-[34px] rounded-[5px] px-3 font-medium',
                  tab === k ? 'bg-white text-ink shadow-[0_0_0_1px_rgba(18,26,43,.07)]' : 'text-ink-2',
                )}
                onClick={() => setTab(k)}
                data-testid={`demo-tab-${k}`}
              >
                {t(k === 'sms' ? 'auth.demo.sms' : 'auth.demo.accounts')}
              </button>
            ))}
          </div>
          <p className="px-4 py-2.5 text-xs leading-4 text-ink-3">{t('auth.demo.hint')}</p>
          {err && <p className="px-4 py-2 text-xs text-bad">{err}</p>}
          <div className="flex-1 overflow-y-auto">
            {tab === 'sms' &&
              ((sms.data ?? []).length === 0 ? (
                <p className="p-3 text-sm text-ink-3">{t('auth.demo.noSms')}</p>
              ) : (
                <ul className="divide-y divide-[rgba(18,26,43,.07)]" data-testid="demo-sms-list">
                  {(sms.data ?? []).map((m) => {
                    const code = m.text.match(/\b\d{6}\b/)?.[0];
                    return (
                      <li key={m.id} className="px-4 py-3 text-sm">
                        <div className="flex justify-between text-xs text-ink-3">
                          <span>{m.phone}</span>
                          <span>{formatDateTime(m.createdAt)}</span>
                        </div>
                        <div className="mt-1 text-ink">{m.text}</div>
                        {code && onUseCode && (
                          <button
                            className="mt-1.5 rounded-xs bg-seal-tint px-2 py-1 text-xs font-semibold text-seal"
                            onClick={() => onUseCode(code)}
                          >
                            {t('auth.demo.copy')} {code}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ))}
            {tab === 'accounts' && (
              <ul className="divide-y divide-[rgba(18,26,43,.07)]" data-testid="demo-accounts">
                {rows.map((a) => (
                  <li key={a.key} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                    <div className="min-w-0">
                      <div className="font-medium text-ink">{labelFor(a.label, i18n.language)}</div>
                      <div className="truncate text-xs text-ink-3">
                        {a.fullName} · {a.iin ?? a.cert} · {a.phone}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void quick(a.userId)}
                      data-testid={`demo-login-${a.key}`}
                    >
                      {t('auth.demo.quickLogin')}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
      <button
        className="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-white px-3 text-[13px] font-semibold text-demo-ink ring-1 ring-inset ring-demo-line transition-transform duration-press ease-out hover:brightness-95 active:scale-[.97] md:min-h-12 md:gap-2 md:bg-demo md:px-5 md:text-[15px] md:shadow-float"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        data-testid="demo-toggle"
      >
        <Icon name="flask" size={18} />
        {t('auth.demo.open')}
      </button>
    </div>
  );
}
