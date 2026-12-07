import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AssetKind, Badge, Button, CategorySelect, Card, Money, PageTitle } from '@jso/ui';
import { formatAlmaty, type AssetCategory } from '@jso/shared';
import { api } from '../../lib/api';

interface CalRow {
  auctionId: string;
  lotId: string;
  status: string;
  startsAt: string;
  firstBidDeadlineAt: string;
  admissionClosesAt: string;
  dutchStartsAt: string | null;
  quorumMin: number;
  startPriceTenge: number;
  title: string;
  category: AssetCategory;
  city: string;
}

const DAY = 86_400_000;

/** Auctions grouped by Almaty day, one week at a time. */
export function CalendarPage() {
  const { t } = useTranslation();
  const [from, setFrom] = useState(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  });
  const to = new Date(from.getTime() + 7 * DAY);
  const [category, setCategory] = useState<AssetCategory | ''>('');
  const q = useQuery({
    queryKey: ['admin', 'calendar', from.toISOString(), category],
    queryFn: () =>
      api.get<CalRow[]>(`/admin/calendar?from=${from.toISOString()}&to=${to.toISOString()}${category ? `&category=${category}` : ''}`),
  });
  const days = new Map<string, CalRow[]>();
  for (const r of q.data ?? []) {
    const day = formatAlmaty(r.startsAt).slice(0, 10);
    days.set(day, [...(days.get(day) ?? []), r]);
  }
  return (
    <div className="space-y-3">
      <PageTitle
        actions={
          <>
            <Button size="sm" variant="secondary" onClick={() => setFrom(new Date(from.getTime() - 7 * DAY))}>
              ‹
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setFrom(new Date(from.getTime() + 7 * DAY))}>
              ›
            </Button>
          </>
        }
      >
        {t('admin.menu.calendar')}
      </PageTitle>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-500">{t('lots.admin.week', { from: formatAlmaty(from).slice(0, 10) })}</p>
        <CategorySelect className="max-w-xs" value={category} onChange={setCategory} />
      </div>
      {days.size === 0 && <Card>{t('lots.admin.calendarEmpty')}</Card>}
      {[...days.entries()].map(([day, rows]) => (
        <Card key={day}>
          <h2 className="mb-2 font-semibold">{day}</h2>
          <ul className="divide-y divide-slate-100" data-testid="calendar-day">
            {rows.map((r) => (
              <li
                key={r.auctionId}
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
              >
                <span className="font-mono text-base">{formatAlmaty(r.startsAt).slice(11)}</span>
                <Link to={`/lots/${r.lotId}`} className="min-w-0 flex-1 truncate text-brand-700">
                  {r.title} · {r.city}
                </Link>
                <AssetKind category={r.category} className="text-xs text-slate-600" />
                <Money tenge={r.startPriceTenge} />
                <Badge>{t(`lots.auctionStatus.${r.status}`)}</Badge>
                <span className="w-full text-xs text-slate-500" data-testid="calendar-schedule">
                  {r.dutchStartsAt && <>{t('dutch.admin.dutchStart')}: {formatAlmaty(r.dutchStartsAt)} · </>}
                  {t('dutch.admin.stop')}: {formatAlmaty(r.admissionClosesAt)} · {t('dutch.admin.quorumOnly', { min: r.quorumMin })}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </div>
  );
}
