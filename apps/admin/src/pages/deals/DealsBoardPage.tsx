import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Badge, Card, Money, PageTitle, Table, Td, currentLang, formatDateTime } from '@jso/ui';
import { api } from '../../lib/api';
import { DEAL_OPEN, dealStatusKey, dealTone, nextDeadline, type Board, type BoardDeal } from './types';

function DealTile({ d }: { d: BoardDeal }) {
  const { t } = useTranslation();
  const due = nextDeadline(d);
  return (
    <Link to={`/deals/${d.id}`} data-testid="board-deal" data-status={d.status} className="block rounded-lg border border-slate-200 bg-white p-3 text-sm hover:border-brand-400">
      <div className="font-medium text-slate-900">{d.lotTitle}</div>
      <div className="mt-1 font-semibold">
        <Money tenge={d.priceTenge} />
      </div>
      <div className="mt-1 text-xs text-slate-600">
        {t('deal.admin.seller')}: {d.seller}
      </div>
      <div className="text-xs text-slate-600">
        {t('deal.admin.buyer')}: {d.buyer}
      </div>
      {due && (
        <div className="mt-1 text-xs text-slate-500">
          {t('deal.admin.deadline')}: {formatDateTime(due)}
        </div>
      )}
      <div className="mt-1 flex flex-wrap gap-1">
        {d.attemptNo > 1 && <Badge tone="gray">№{d.attemptNo}</Badge>}
        {d.pendingApproval && <Badge tone="yellow">{t('deal.admin.pendingBadge')}</Badge>}
        {d.status === 'COMPLETION_PENDING' && d.sellerConfirmed && d.buyerConfirmed && <Badge tone="green">{t('deal.admin.finalTitle')}</Badge>}
      </div>
    </Link>
  );
}

/** «Сделки»: a column per open status, the admin's tasks on top, and what closed in the last 30 days. */
export function DealsBoardPage() {
  const { t, i18n } = useTranslation();
  const q = useQuery({ queryKey: ['admin', 'deals', i18n.language], queryFn: () => api.get<Board>(`/admin/deals?lang=${currentLang()}`), refetchInterval: 4000 });
  const deals = q.data?.deals ?? [];
  const tasks = q.data?.tasks ?? [];
  const closed = deals.filter((d) => d.closed);
  return (
    <div className="space-y-4">
      <PageTitle>{t('deal.admin.boardTitle')}</PageTitle>
      <Card>
        <h2 className="mb-2 font-semibold">{t('deal.admin.tasksTitle')}</h2>
        {tasks.length === 0 ? (
          <p className="text-sm text-slate-500">{t('deal.admin.noTasks')}</p>
        ) : (
          <ul className="divide-y divide-slate-100" data-testid="deal-tasks">
            {tasks.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" data-testid="deal-task" data-type={x.type}>
                <span>
                  {t(`deal.admin.task.${x.type}`, x.type)}
                  {x.lotTitle && <span className="text-slate-500"> · {x.lotTitle}</span>}
                </span>
                {x.dealId && (
                  <Link to={`/deals/${x.dealId}`} className="font-medium text-brand-700">
                    {t('admin.common.open')}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5" data-testid="deals-board">
        {DEAL_OPEN.map((s) => {
          const col = deals.filter((d) => d.status === s);
          return (
            <div key={s} className="min-w-0 rounded-xl bg-slate-100 p-2" data-testid={`board-col-${s}`}>
              <div className="mb-2 flex items-center justify-between gap-2 px-1 text-sm font-semibold">
                <span>{t(`deal.status.${s}`)}</span>
                <Badge tone={dealTone[s]}>{col.length}</Badge>
              </div>
              <div className="space-y-2">
                {col.map((d) => (
                  <DealTile key={d.id} d={d} />
                ))}
              </div>
            </div>
          );
        })}
      </div>
      {deals.length === 0 && q.data && <Card>{t('deal.admin.empty')}</Card>}
      {closed.length > 0 && (
        <>
          <h2 className="font-semibold">{t('deal.admin.closedTitle')}</h2>
          <Table head={[t('deal.admin.cardTitle'), t('deal.page.price'), t('deal.admin.seller'), t('deal.admin.buyer'), '', '']}>
            {closed.map((d) => (
              <tr key={d.id} data-testid="closed-deal" data-status={d.status}>
                <Td>
                  <Link to={`/deals/${d.id}`} className="font-medium text-brand-700">
                    {d.lotTitle}
                  </Link>
                </Td>
                <Td>
                  <Money tenge={d.priceTenge} />
                </Td>
                <Td>{d.seller}</Td>
                <Td>{d.buyer}</Td>
                <Td>
                  <Badge tone={dealTone[d.status]}>{t(dealStatusKey(d.status, d.category))}</Badge>
                  {d.offerExpiresAt && (
                    <div className="mt-1 text-xs text-slate-500">
                      {t('deal.admin.offer')}: {formatDateTime(d.offerExpiresAt)}
                    </div>
                  )}
                </Td>
                <Td>{formatDateTime(d.closedAt)}</Td>
              </tr>
            ))}
          </Table>
        </>
      )}
    </div>
  );
}
