import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { DemoBanner, Icon, LanguageSwitcher, cx, useMeta, useTicker } from '@jso/ui';
import { api } from './lib/api';
import { useAdminMe } from './lib/auth';
import { GROUPS, MENU } from './menu';
import { KycCounter } from './pages/KycPages';
import { ReceiptsCounter, useManualQueues } from './pages/money/ReceiptsPage';

/** «ЖСО» mark on the seal colour. */
export function Mark({ size = 28 }: { size?: number }) {
  return (
    <span
      aria-hidden
      style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}
      className="flex shrink-0 items-center justify-center rounded-[5px] bg-seal font-bold tracking-[.05em] text-white"
    >
      ЖСО
    </span>
  );
}

/** Server time in Almaty, HH:MM (corrected by the /meta clock skew). */
function AlmatyClock() {
  const { t, i18n } = useTranslation();
  const meta = useMeta(api);
  const now = useTicker(15_000) + (meta.data?.skewMs ?? 0);
  const hhmm = new Intl.DateTimeFormat(i18n.language || 'ru', {
    timeZone: 'Asia/Almaty',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now);
  return (
    <span className="hidden items-center gap-1.5 text-sm text-ink-2 lg:inline-flex">
      <Icon name="clock" className="text-ink-3" />
      <span className="tnum font-medium text-ink">{hhmm}</span> {t('ds.almaty')}
    </span>
  );
}

/** Admin frame (design AdminTop + AdminNav): 56px top bar, 240px grouped menu on paper, dense content. */
export function AdminLayout() {
  const { t, i18n } = useTranslation();
  const meta = useMeta(api);
  const queues = useManualQueues();
  const [open, setOpen] = useState(false);
  const me = useAdminMe().data;
  const qc = useQueryClient();
  const navigate = useNavigate();
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  const current = MENU.filter((m) => (m.path === '/' ? loc.pathname === '/' : loc.pathname.startsWith(m.path))).pop();
  async function logout() {
    try {
      await api.post('/admin/auth/logout');
    } finally {
      qc.clear();
      navigate('/login');
    }
  }
  const nav = (mobile: boolean) => (
    <nav className={cx('space-y-5', mobile ? 'p-4' : 'px-3 py-4')} data-testid="admin-menu">
      {GROUPS.map((g) => (
        <div key={g}>
          <div className="j-eyebrow mb-1.5 px-3">{t(`ds.admin.groups.${g}`)}</div>
          <ul className="space-y-0.5">
            {MENU.filter((m) => m.group === g && (!m.manual || queues.receipts)).map((m) => (
              <li key={m.key}>
                <NavLink
                  to={m.path}
                  end={m.path === '/'}
                  onClick={() => setOpen(false)}
                  className={({ isActive }) =>
                    cx(
                      'flex items-center gap-2.5 rounded-md px-3 text-sm',
                      mobile ? 'min-h-11' : 'min-h-9',
                      isActive
                        ? 'bg-white font-semibold text-seal shadow-line'
                        : 'font-medium text-ink-2 hover:bg-well hover:text-ink',
                    )
                  }
                >
                  <Icon name={m.icon} size={16} className="shrink-0" />
                  <span className="min-w-0 flex-1">{t(`admin.menu.${m.key}`)}</span>
                  {m.key === 'verifications' && <KycCounter />}
                  {m.key === 'receipts' && <ReceiptsCounter />}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
  return (
    <div className="flex min-h-screen flex-col bg-paper text-sm">
      {meta.data?.mode === 'demo' && <DemoBanner text={t('common.demoBanner')} />}
      <header className="sticky top-0 z-30 flex h-14 items-center bg-white shadow-[inset_0_-1px_0_rgba(18,26,43,.12)]">
        <div className="hidden h-full w-sidebar-admin shrink-0 items-center gap-2.5 px-5 shadow-[inset_-1px_0_0_rgba(18,26,43,.12)] lg:flex">
          <Mark />
          <span className="text-[15px] font-semibold text-ink">{t('ds.admin.panel')}</span>
        </div>
        <button
          className="flex h-14 w-14 shrink-0 items-center justify-center text-ink lg:hidden"
          onClick={() => setOpen(true)}
          aria-label={t('common.menu')}
          aria-expanded={open}
        >
          <Icon name="menu" size={22} />
        </button>
        <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-ink lg:hidden">
          {current ? t(`admin.menu.${current.key}`) : t('ds.admin.panel')}
        </span>
        <div className="ml-auto flex items-center gap-3 pr-2 sm:gap-5 sm:pr-5">
          <AlmatyClock />
          <span className="hidden sm:block">
            <LanguageSwitcher
              value={i18n.language}
              onChange={(l) => void i18n.changeLanguage(l)}
              label={t('common.language')}
            />
          </span>
          <span className="hidden items-center gap-2 md:flex" data-testid="admin-name">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-seal-tint text-seal">
              <Icon name="user" size={16} />
            </span>
            <span className="max-w-[180px] truncate font-medium text-ink">{me?.fullName}</span>
          </span>
          <button
            className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2.5 text-ink-2 hover:bg-well hover:text-ink"
            onClick={() => void logout()}
            data-testid="admin-logout"
          >
            <Icon name="logout" />
            <span className="hidden sm:inline">{t('admin.login.logout')}</span>
          </button>
        </div>
      </header>
      <div className="flex flex-1">
        <aside className="hidden w-sidebar-admin shrink-0 bg-paper shadow-[inset_-1px_0_0_rgba(18,26,43,.12)] lg:block">
          <div className="sticky top-14 max-h-[calc(100vh-56px)] overflow-y-auto">{nav(false)}</div>
        </aside>
        {open && (
          <div className="fixed inset-0 z-40 flex animate-jso-fade flex-col bg-paper lg:hidden">
            <div className="flex h-14 shrink-0 items-center gap-2.5 bg-white px-4 shadow-[inset_0_-1px_0_rgba(18,26,43,.12)]">
              <Mark />
              <span className="flex-1 text-[15px] font-semibold">{t('ds.admin.panel')}</span>
              <button
                className="flex h-11 w-11 items-center justify-center rounded-md text-ink hover:bg-well"
                onClick={() => setOpen(false)}
                aria-label={t('common.close')}
              >
                <Icon name="x" size={22} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">
              <div className="px-4 pt-4 sm:hidden">
                <LanguageSwitcher
                  value={i18n.language}
                  onChange={(l) => void i18n.changeLanguage(l)}
                  label={t('common.language')}
                  wide
                />
              </div>
              {nav(true)}
            </div>
          </div>
        )}
        <main className="min-w-0 flex-1 px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
          <div className="mx-auto max-w-[1360px] [&_h1]:!text-h2">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
