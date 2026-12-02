import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Button } from './components';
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
 * Floating demo panel (APP_MODE=demo only): SMS inbox with codes and one-click sign-in for seed accounts.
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

  return (
    <div className="fixed bottom-4 right-4 z-40 flex flex-col items-end" data-testid="demo-panel">
      {open && (
        <div className="mb-2 flex max-h-[70vh] w-[min(92vw,380px)] flex-col overflow-hidden rounded-xl border border-amber-300 bg-white shadow-2xl">
          <div className="flex items-center justify-between bg-amber-100 px-3 py-2">
            <span className="text-sm font-semibold text-amber-950">{t('auth.demo.title')}</span>
            <button className="text-amber-900" onClick={() => setOpen(false)} aria-label={t('common.close')}>
              ✕
            </button>
          </div>
          <div className="flex border-b border-slate-200 text-sm">
            {(['sms', 'accounts'] as const).map((k) => (
              <button
                key={k}
                className={cx(
                  'flex-1 px-3 py-2',
                  tab === k ? 'border-b-2 border-amber-500 font-medium text-slate-900' : 'text-slate-500',
                )}
                onClick={() => setTab(k)}
                data-testid={`demo-tab-${k}`}
              >
                {t(k === 'sms' ? 'auth.demo.sms' : 'auth.demo.accounts')}
              </button>
            ))}
          </div>
          <p className="bg-slate-50 px-3 py-2 text-xs text-slate-600">{t('auth.demo.hint')}</p>
          {err && <p className="px-3 py-2 text-xs text-red-700">{err}</p>}
          <div className="flex-1 overflow-y-auto">
            {tab === 'sms' &&
              ((sms.data ?? []).length === 0 ? (
                <p className="p-3 text-sm text-slate-500">{t('auth.demo.noSms')}</p>
              ) : (
                <ul className="divide-y divide-slate-100" data-testid="demo-sms-list">
                  {(sms.data ?? []).map((m) => {
                    const code = m.text.match(/\b\d{6}\b/)?.[0];
                    return (
                      <li key={m.id} className="px-3 py-2 text-sm">
                        <div className="flex justify-between text-xs text-slate-500">
                          <span>{m.phone}</span>
                          <span>{formatDateTime(m.createdAt)}</span>
                        </div>
                        <div className="mt-0.5 text-slate-800">{m.text}</div>
                        {code && onUseCode && (
                          <button
                            className="mt-1 text-xs font-medium text-brand-700"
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
              <ul className="divide-y divide-slate-100" data-testid="demo-accounts">
                {rows.map((a) => (
                  <li key={a.key} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900">{labelFor(a.label, i18n.language)}</div>
                      <div className="truncate text-xs text-slate-500">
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
        className="rounded-full bg-amber-400 px-4 py-2 text-sm font-semibold text-amber-950 shadow-lg hover:bg-amber-300"
        onClick={() => setOpen((v) => !v)}
        data-testid="demo-toggle"
      >
        🧪 {t('auth.demo.open')}
      </button>
    </div>
  );
}
