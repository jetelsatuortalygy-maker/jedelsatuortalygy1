import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Icon, PageTitle, cx, currentLang, useMeta, type IconName } from '@jso/ui';
import { formatAlmaty } from '@jso/shared';
import { api } from '../lib/api';
import { useManualCounters } from './money/ReceiptsPage';

/** Count from an existing list endpoint; null when the role has no access to it (the tile then shows «—»). */
function useCount<T>(key: string, path: string, pick: (data: T) => number) {
  return useQuery({
    queryKey: ['admin', 'dash', key],
    queryFn: async () => {
      try {
        return pick(await api.get<T>(path));
      } catch {
        return null;
      }
    },
    refetchInterval: 15_000,
  });
}

/**
 * A04 «Дашборд»: what needs a person now. Tiles link to their sections; the colour of the counter follows the
 * menu rule (seal = happening now, yellow = waits for an action, grey = just a number).
 */
export function DashboardPage() {
  const { t } = useTranslation();
  const meta = useMeta(api);
  const moderation = useCount<unknown[]>('moderation', '/admin/moderation', (r) => r.length);
  const live = useCount<{ items: Array<{ status: string }> }>('monitor', '/admin/auctions/monitor', (r) =>
    r.items.filter((x) => ['DUTCH', 'ACTIVE', 'WAIT_FIRST_BID', 'PAUSED'].includes(x.status)).length,
  );
  const deals = useCount<{ deals: unknown[] }>('deals', `/admin/deals?lang=${currentLang()}`, (r) => r.deals.length);
  const approvals = useCount<unknown[]>('approvals', '/admin/approvals?status=PENDING', (r) => r.length);
  const disputes = useCount<Array<{ status: string }>>('disputes', '/admin/disputes', (r) =>
    r.filter((d) => d.status !== 'RESOLVED').length,
  );
  // Stage 15 («до ТОО»): receipts to check against the statement and payouts to send by hand.
  const manual = meta.data?.payments === 'manual';
  const counters = useManualCounters(manual).data;
  const tiles: Array<{ key: string; to: string; icon: IconName; n: number | null | undefined; tone: 'seal' | 'warn' | 'neutral' }> = [
    { key: 'monitor', to: '/monitor', icon: 'activity', n: live.data, tone: 'seal' },
    { key: 'moderation', to: '/moderation', icon: 'shield', n: moderation.data, tone: 'warn' },
    { key: 'approvals', to: '/approvals', icon: 'checkCircle', n: approvals.data, tone: 'warn' },
    { key: 'disputes', to: '/disputes', icon: 'scale', n: disputes.data, tone: 'warn' },
    { key: 'deals', to: '/deals', icon: 'handshake', n: deals.data, tone: 'neutral' },
    ...(manual
      ? [
          { key: 'receipts', to: '/receipts', icon: 'receipt' as const, n: counters?.onReview, tone: 'warn' as const },
          { key: 'payouts', to: '/payouts', icon: 'send' as const, n: counters?.payoutsTodo, tone: 'warn' as const },
        ]
      : []),
  ];
  return (
    <div>
      <PageTitle
        eyebrow={meta.data ? `${formatAlmaty(meta.data.serverTime)} · ${t('ds.almaty')}` : undefined}
      >
        {t('admin.dashboard')}
      </PageTitle>
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5" data-testid="dashboard-tiles">
        {tiles.map((x) => {
          const active = typeof x.n === 'number' && x.n > 0;
          return (
            <li key={x.key}>
              <Link
                to={x.to}
                className={cx(
                  'flex h-full flex-col gap-3 rounded-xl bg-white p-5 shadow-line transition-shadow duration-pop hover:shadow-line-hover',
                  active && x.tone === 'warn' && 'shadow-[inset_3px_0_0_#E9C77A,inset_0_0_0_1px_rgba(18,26,43,.12)]',
                )}
              >
                <span className="flex items-center justify-between gap-2 text-sm font-medium text-ink-2">
                  <span className="min-w-0">{t(`admin.menu.${x.key}`)}</span>
                  <Icon name={x.icon} size={18} className="shrink-0 text-ink-3" />
                </span>
                <span
                  className={cx(
                    'tnum text-[32px] font-semibold leading-10',
                    !active ? 'text-ink' : x.tone === 'seal' ? 'text-seal' : x.tone === 'warn' ? 'text-warn' : 'text-ink',
                  )}
                >
                  {x.n ?? '—'}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      <section className="mt-6 rounded-xl bg-white p-5 shadow-line">
        <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-ink-3">Mode</dt>
            <dd className="mt-0.5 font-medium">{meta.data?.mode}</dd>
          </div>
          <div>
            <dt className="text-ink-3">Version</dt>
            <dd className="mt-0.5 font-medium">{meta.data?.version}</dd>
          </div>
          <div>
            <dt className="text-ink-3">{t('common.serverTime')}</dt>
            <dd className="tnum mt-0.5 font-medium">
              {meta.data ? `${formatAlmaty(meta.data.serverTime)} (${t('common.almatyTime')})` : '—'}
            </dd>
          </div>
        </dl>
      </section>
    </div>
  );
}
