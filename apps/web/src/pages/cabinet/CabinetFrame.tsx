import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Icon, Money, cx, currentLang, type IconName } from '@jso/ui';
import { api } from '../../lib/api';
import { RequireAuth, useMe } from '../../lib/auth';
import type { WalletView } from '../../lib/types';

/**
 * Cabinet frame (design «Кабинет», CabNav): on 1440 a 248px sidebar (user, menu, «Ваши деньги»),
 * on phones a tab strip under the header and a two-cell money strip. «Where is the money» is visible on every page.
 */
export function CabinetFrame() {
  return (
    <RequireAuth>
      <Frame />
    </RequireAuth>
  );
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase();
}

function Frame() {
  const { t, i18n } = useTranslation();
  const me = useMe().data;
  const loc = useLocation();
  const navRef = useRef<HTMLElement>(null);
  // Phone tab strip: keep the current section in view.
  useEffect(() => {
    const el = navRef.current;
    const cur = el?.querySelector<HTMLElement>('[aria-current="page"]');
    if (el && cur && el.scrollWidth > el.clientWidth) el.scrollLeft = cur.offsetLeft - 16;
  }, [loc.pathname]);
  const w = useQuery({
    queryKey: ['wallet', i18n.language],
    queryFn: () => api.get<WalletView>(`/me/wallet?lang=${currentLang()}`),
    refetchInterval: 15_000,
  });
  const items: Array<{ to: string; label: string; id: string; icon: IconName }> = [
    { to: '/cabinet', label: t('ds.cab.profile'), id: 'cabinet', icon: 'user' },
    { to: '/cabinet/lots', label: t('common.nav.myLots'), id: 'lots', icon: 'home' },
    { to: '/cabinet/participations', label: t('common.nav.participations'), id: 'participations', icon: 'gavel' },
    { to: '/cabinet/wallet', label: t('common.nav.wallet'), id: 'wallet', icon: 'wallet' },
    { to: '/cabinet/deals', label: t('common.nav.deals'), id: 'deals', icon: 'handshake' },
  ];
  return (
    <div className="xl:grid xl:grid-cols-[248px_minmax(0,1fr)] xl:gap-10">
      <aside className="-mx-4 -mt-6 mb-6 bg-white sm:-mt-8 shadow-[inset_0_-1px_0_rgba(18,26,43,.12)] sm:-mx-8 xl:mx-0 xl:mt-0 xl:flex xl:flex-col xl:gap-5 xl:bg-transparent xl:shadow-none">
        {me && (
          <div className="hidden items-center gap-3 px-3 xl:flex">
            <span
              aria-hidden
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-seal-tint text-sm font-semibold text-seal"
            >
              {initials(me.fullName)}
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="text-[15px] font-semibold leading-5">{me.fullName}</span>
              {me.maskedIin && <span className="tnum text-[13px] leading-[18px] text-ink-3">{me.maskedIin}</span>}
            </span>
          </div>
        )}
        <nav ref={navRef} aria-label={t('common.nav.cabinet')} className="relative overflow-x-auto xl:overflow-visible" data-testid="cabinet-nav">
          <ul className="flex w-max gap-1 px-2 xl:w-auto xl:flex-col xl:gap-0.5 xl:px-0">
            {items.map((i) => (
              <li key={i.id}>
                <NavLink
                  to={i.to}
                  end={i.id === 'cabinet'}
                  data-testid={`cabinet-nav-${i.id}`}
                  className={({ isActive }) =>
                    cx(
                      'flex min-h-12 items-center gap-3 whitespace-nowrap px-2.5 text-[15px] xl:min-h-11 xl:whitespace-normal xl:rounded-md xl:px-3',
                      isActive
                        ? 'font-semibold text-ink shadow-[inset_0_-2px_0_#1E4A9C] xl:bg-white xl:text-seal xl:shadow-line'
                        : 'font-medium text-ink-2 hover:text-ink xl:hover:bg-well',
                    )
                  }
                >
                  <Icon name={i.icon} size={18} className="hidden shrink-0 xl:block" />
                  <span className="flex-1">{i.label}</span>
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <section
          aria-label={t('ds.cab.money')}
          className="grid grid-cols-2 shadow-[inset_0_1px_0_rgba(18,26,43,.07)] xl:block xl:rounded-xl xl:bg-white xl:p-4 xl:shadow-line"
        >
          <span className="hidden text-sm font-semibold xl:block">{t('ds.cab.money')}</span>
          <div className="contents xl:mt-2.5 xl:block xl:shadow-[inset_0_1px_0_#121A2B]">
            <Link
              to="/cabinet/wallet"
              className="flex flex-col px-4 py-2.5 shadow-[inset_-1px_0_0_rgba(18,26,43,.07)] xl:flex-row xl:items-baseline xl:justify-between xl:gap-2 xl:px-0 xl:shadow-[inset_0_-1px_0_rgba(18,26,43,.07)]"
            >
              <span className="text-xs text-ink-3 xl:text-[13px] xl:text-ink-2">{t('ds.cab.available')}</span>
              <span className="text-base font-semibold xl:text-[15px]">
                <Money tiyn={w.data?.availableTiyn ?? 0} />
              </span>
            </Link>
            <Link
              to="/cabinet/wallet"
              className="flex flex-col px-4 py-2.5 xl:flex-row xl:items-baseline xl:justify-between xl:gap-2 xl:px-0 xl:pb-0"
            >
              <span className="text-xs text-ink-3 xl:text-[13px] xl:text-ink-2">{t('ds.cab.frozen')}</span>
              <span className="text-base font-semibold xl:text-[15px]">
                <Money tiyn={w.data?.frozenTiyn ?? 0} />
              </span>
            </Link>
          </div>
        </section>
      </aside>
      <div className="min-w-0">
        <Outlet />
      </div>
    </div>
  );
}
