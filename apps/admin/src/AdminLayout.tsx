import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { DemoBanner, LanguageSwitcher, cx, useMeta } from '@jso/ui';
import { api } from './lib/api';
import { MENU } from './menu';

export function AdminLayout() {
  const { t, i18n } = useTranslation();
  const meta = useMeta(api);
  const [open, setOpen] = useState(false);
  const nav = (
    <nav className="space-y-0.5 p-3" data-testid="admin-menu">
      {MENU.map((m) => (
        <NavLink
          key={m.key}
          to={m.path}
          end={m.path === '/'}
          onClick={() => setOpen(false)}
          className={({ isActive }) =>
            cx('flex items-center gap-2 rounded-md px-3 py-2 text-sm', isActive ? 'bg-brand-600 text-white' : 'text-slate-300 hover:bg-slate-800')
          }
        >
          <span className="w-5 text-center">{m.icon}</span>
          {t(`admin.menu.${m.key}`)}
        </NavLink>
      ))}
    </nav>
  );
  return (
    <div className="flex min-h-screen flex-col">
      {meta.data?.mode === 'demo' && <DemoBanner text={t('common.demoBanner')} />}
      <div className="flex flex-1">
        <aside className="hidden w-64 shrink-0 bg-slate-900 lg:block">
          <div className="px-6 py-4 text-lg font-semibold text-white">{t('admin.title')}</div>
          {nav}
        </aside>
        {open && (
          <div className="fixed inset-0 z-40 bg-black/50 lg:hidden" onClick={() => setOpen(false)}>
            <aside className="h-full w-72 overflow-y-auto bg-slate-900" onClick={(e) => e.stopPropagation()}>
              <div className="px-6 py-4 text-lg font-semibold text-white">{t('admin.title')}</div>
              {nav}
            </aside>
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-14 items-center justify-between border-b border-slate-200 bg-white px-4">
            <button className="rounded-md p-2 text-slate-600 lg:hidden" onClick={() => setOpen(true)} aria-label={t('common.menu')}>
              ☰
            </button>
            <span className="font-medium text-slate-700 lg:hidden">{t('admin.title')}</span>
            <div className="ml-auto flex items-center gap-2">
              <LanguageSwitcher value={i18n.language} onChange={(l) => void i18n.changeLanguage(l)} label={t('common.language')} />
            </div>
          </header>
          <main className="min-w-0 flex-1 p-4 sm:p-6">
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}
