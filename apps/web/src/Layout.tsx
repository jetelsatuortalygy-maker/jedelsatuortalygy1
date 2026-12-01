import { useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { DemoBanner, LanguageSwitcher, cx, useMeta } from '@jso/ui';
import { api } from './lib/api';

export function Layout() {
  const { t, i18n } = useTranslation();
  const meta = useMeta(api);
  const [open, setOpen] = useState(false);
  const links = [
    { to: '/', label: t('common.nav.catalog') },
    { to: '/rules', label: t('common.nav.rules') },
  ];
  return (
    <div className="flex min-h-screen flex-col">
      {meta.data?.mode === 'demo' && <DemoBanner text={t('common.demoBanner')} />}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4">
          <Link to="/" className="flex items-center gap-2 font-semibold text-brand-700">
            <img src="/favicon.svg" alt="" className="h-7 w-7" />
            <span className="hidden sm:inline">{t('common.appName')}</span>
            <span className="sm:hidden">ЖСО</span>
          </Link>
          <nav className="hidden items-center gap-1 md:flex">
            {links.map((l) => (
              <NavLink
                key={l.to}
                to={l.to}
                end
                className={({ isActive }) => cx('rounded-md px-3 py-2 text-sm', isActive ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:bg-slate-100')}
              >
                {l.label}
              </NavLink>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            <LanguageSwitcher value={i18n.language} onChange={(l) => void i18n.changeLanguage(l)} label={t('common.language')} />
            <button className="rounded-md p-2 text-slate-600 md:hidden" onClick={() => setOpen((v) => !v)} aria-label={t('common.menu')}>
              ☰
            </button>
          </div>
        </div>
        {open && (
          <nav className="border-t border-slate-100 bg-white px-4 py-2 md:hidden">
            {links.map((l) => (
              <NavLink key={l.to} to={l.to} end onClick={() => setOpen(false)} className="block rounded-md px-2 py-2 text-slate-700">
                {l.label}
              </NavLink>
            ))}
          </nav>
        )}
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        <Outlet />
      </main>
      <footer className="border-t border-slate-200 bg-white py-4 text-center text-xs text-slate-500">
        {t('common.appName')} · {t('common.buyerFeeZero')} · v{meta.data?.version}
      </footer>
    </div>
  );
}
