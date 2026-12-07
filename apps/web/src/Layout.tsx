import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { DemoBanner, DemoPanel, Icon, LanguageSwitcher, cx, useMeta } from '@jso/ui';
import { api, useBlocked } from './lib/api';
import { BlockedScreen } from './pages/BlockedScreen';
import { useMe, useSetMe } from './lib/auth';

/** Square «ЖСО» mark on the seal colour. */
export function Mark({ size = 32, inverse }: { size?: number; inverse?: boolean }) {
  return (
    <span
      aria-hidden
      style={{ width: size, height: size, fontSize: Math.round(size * 0.34) }}
      className={cx(
        'flex shrink-0 items-center justify-center rounded-[5px] font-bold tracking-[.05em]',
        inverse ? 'bg-white text-ink' : 'bg-seal text-white',
      )}
    >
      ЖСО
    </span>
  );
}

/** Site frame (design «Сайт»: SiteHeader, SiteFooter). */
export function Layout() {
  const { t, i18n } = useTranslation();
  const meta = useMeta(api);
  const [open, setOpen] = useState(false);
  const me = useMe().data;
  const setMe = useSetMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const loc = useLocation();
  const blocked = useBlocked();
  useEffect(() => setOpen(false), [loc.pathname]);
  const links = [
    { to: '/', label: t('common.nav.catalog'), end: true },
    { to: '/rules', label: t('common.nav.rules'), end: false },
  ];
  async function logout() {
    try {
      await api.post('/auth/logout');
    } finally {
      setMe(null);
      qc.clear();
      navigate('/');
    }
  }
  const lang = (
    <LanguageSwitcher value={i18n.language} onChange={(l) => void i18n.changeLanguage(l)} label={t('common.language')} />
  );
  return (
    <div className="flex min-h-screen flex-col bg-paper">
      {meta.data?.mode === 'demo' && (
        <DemoBanner
          text={t('common.demoBanner')}
          action={
            <DemoPanel
              api={api}
              kind="web"
              onLoggedIn={async () => {
                qc.removeQueries({ queryKey: ['me'] });
                await qc.invalidateQueries();
                navigate('/cabinet');
              }}
            />
          }
        />
      )}
      <header className="sticky top-0 z-30 bg-white shadow-[inset_0_-1px_0_rgba(18,26,43,.07)]">
        <div className="mx-auto flex h-14 max-w-content items-center gap-1 pl-4 pr-1 md:h-16 md:gap-10 md:px-8">
          <Link to="/" aria-label={t('ds.toHome')} className="flex items-center gap-2.5 text-ink">
            <Mark size={30} />
            <span className="text-[15px] font-semibold md:text-base">{t('ds.shortName')}</span>
          </Link>
          <nav aria-label={t('common.menu')} className="hidden h-full gap-1 md:flex">
            {links.map((l) => (
              <NavLink
                key={l.to}
                to={l.to}
                end={l.end}
                className={({ isActive }) =>
                  cx(
                    'flex items-center px-3 text-[15px] font-medium',
                    isActive ? 'text-ink shadow-[inset_0_-2px_0_#1E4A9C]' : 'text-ink-2 hover:text-ink',
                  )
                }
              >
                {l.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto hidden items-center gap-4 md:flex">
            {lang}
            {me ? (
              <>
                <NavLink
                  to="/cabinet"
                  className={({ isActive }) =>
                    cx('px-1 py-2 text-[15px] font-medium', isActive ? 'text-seal' : 'text-ink hover:text-seal')
                  }
                >
                  {t('common.nav.cabinet')}
                </NavLink>
                <button
                  className="px-1 py-2 text-[15px] text-ink-2 hover:text-ink"
                  onClick={() => void logout()}
                  data-testid="logout"
                >
                  {t('common.nav.logout')}
                </button>
              </>
            ) : (
              <>
                <NavLink to="/register" className="px-1 py-2 text-[15px] font-medium text-ink-2 hover:text-ink">
                  {t('common.nav.register')}
                </NavLink>
                <NavLink
                  to="/login"
                  className="inline-flex min-h-10 items-center rounded-md bg-seal px-[18px] text-[15px] font-medium text-white hover:bg-seal-hover"
                >
                  {t('common.nav.login')}
                </NavLink>
              </>
            )}
          </div>
          {!me && (
            <Link
              to="/login"
              className="ml-auto inline-flex min-h-9 items-center rounded-md px-3 text-sm font-medium text-seal md:hidden"
            >
              {t('common.nav.login')}
            </Link>
          )}
          <button
            className={cx('flex h-11 w-11 items-center justify-center text-ink md:hidden', me && 'ml-auto')}
            onClick={() => setOpen((v) => !v)}
            aria-label={t(open ? 'ds.closeMenu' : 'ds.openMenu')}
            data-testid="site-menu"
            aria-expanded={open}
          >
            <Icon name={open ? 'x' : 'menu'} size={22} />
          </button>
        </div>
        {open && (
          <nav className="flex flex-col bg-white px-4 pb-5 pt-2 shadow-float md:hidden">
            {[
              ...links,
              ...(me
                ? [{ to: '/cabinet', label: t('common.nav.cabinet'), end: false }]
                : [
                    { to: '/login', label: t('common.nav.login'), end: true },
                    { to: '/register', label: t('common.nav.register'), end: true },
                  ]),
            ].map((l) => (
              <NavLink
                key={l.to}
                to={l.to}
                end={l.end}
                className={({ isActive }) =>
                  cx(
                    'flex min-h-[52px] items-center text-[17px] shadow-[inset_0_-1px_0_rgba(18,26,43,.07)]',
                    isActive ? 'font-semibold text-seal' : 'font-medium text-ink',
                  )
                }
              >
                {l.label}
              </NavLink>
            ))}
            <div className="mt-4">
              <LanguageSwitcher
                value={i18n.language}
                onChange={(l) => void i18n.changeLanguage(l)}
                label={t('common.language')}
                wide
              />
            </div>
            {me && (
              <button
                className="mt-4 min-h-12 rounded-md text-[15px] font-medium text-ink shadow-btn-sec"
                onClick={() => void logout()}
              >
                {t('common.nav.logout')}
              </button>
            )}
          </nav>
        )}
      </header>
      <main className="mx-auto w-full max-w-content flex-1 px-4 py-6 sm:px-8 sm:py-8 xl:py-10">
        {blocked ? <BlockedScreen blocked={blocked} /> : <Outlet />}
      </main>
      <SiteFooter version={meta.data?.version} demo={meta.data?.mode === 'demo'} />
    </div>
  );
}

interface OperatorPublic {
  legalName?: string;
  bin?: string;
  address?: string;
  support?: { phone?: string; email?: string; hours?: string };
}

/** Dark footer: documents, help, support, operator requisites (placeholders until the ТОО is registered). */
function SiteFooter({ version, demo }: { version?: string; demo: boolean }) {
  const { t, i18n } = useTranslation();
  const docs = useQuery({
    queryKey: ['legal', i18n.language],
    queryFn: () => api.get<Array<{ type: string; version: number; title: string }>>(`/legal?lang=${i18n.language}`),
  });
  const op = useQuery({ queryKey: ['operator'], queryFn: () => api.get<OperatorPublic>('/operator') }).data;
  const head = 'text-[15px] font-semibold text-white';
  const link = 'text-sm leading-5 text-[#A9B1C0] hover:text-white';
  return (
    <footer className="bg-ink text-white">
      <div className="mx-auto max-w-content px-4 pb-7 pt-10 sm:px-8 xl:px-20 xl:pb-8 xl:pt-14">
        <div className="flex flex-col gap-5 pb-7 shadow-[inset_0_-1px_0_rgba(255,255,255,.12)] md:flex-row md:items-center md:justify-between md:pb-10">
          <div className="flex items-center gap-3.5">
            <Mark size={44} inverse />
            <div className="flex flex-col gap-0.5">
              <span className="text-2xl font-semibold leading-tight tracking-[-.015em] xl:text-[32px]">
                {t('common.appName')}
              </span>
              <span className="text-sm text-[#A9B1C0]">{t('common.tagline')}</span>
            </div>
          </div>
        </div>
        <div className="grid gap-7 py-7 md:grid-cols-2 xl:grid-cols-4 xl:gap-8 xl:py-10">
          <nav aria-label={t('ds.footer.documents')} className="flex flex-col gap-2.5">
            <span className={head}>{t('ds.footer.documents')}</span>
            {(docs.data ?? []).map((d) => (
              <Link key={d.type} to={`/rules/${d.type}`} className={link}>
                {d.title}
              </Link>
            ))}
          </nav>
          <nav aria-label={t('ds.footer.help')} className="flex flex-col gap-2.5">
            <span className={head}>{t('ds.footer.help')}</span>
            <Link to="/rules" className={link}>
              {t('ds.footer.auctionRules')}
            </Link>
            <Link to="/rules" className={link}>
              {t('common.nav.rules')}
            </Link>
          </nav>
          <div className="flex flex-col gap-2.5">
            <span className={head}>{t('ds.footer.support')}</span>
            {op?.support?.phone && <span className="tnum text-xl font-semibold leading-7">{op.support.phone}</span>}
            {op?.support?.email && <span className={link}>{op.support.email}</span>}
            {op?.support?.hours && <span className={link}>{op.support.hours}</span>}
          </div>
          <div className="flex flex-col gap-2.5">
            <span className={head}>{t('ds.footer.operator')}</span>
            {op?.legalName && <span className={link}>{op.legalName}</span>}
            {op?.bin && (
              <span className={cx(link, 'tnum')}>
                {t('ds.footer.bin')} {op.bin}
              </span>
            )}
            {op?.address && <span className={link}>{op.address}</span>}
          </div>
        </div>
        <div className="flex flex-col gap-2 pt-5 text-[13px] leading-[18px] text-[#A9B1C0] shadow-[inset_0_1px_0_rgba(255,255,255,.12)] md:flex-row md:justify-between">
          <span>
            © {new Date().getFullYear()} {t('common.appName')}. {demo ? t('ds.footer.demoNote') : t('common.buyerFeeZero')}
            {version ? ` · v${version}` : ''}
          </span>
          <span>{t('ds.footer.timeNote')}</span>
        </div>
      </div>
    </footer>
  );
}
