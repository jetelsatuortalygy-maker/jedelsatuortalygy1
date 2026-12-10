import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Card, Money, PageTitle, Table, Td, cx, currentLang, formatDateTime, useErrorText } from '@jso/ui';
import { api } from '../../lib/api';
import type { AgreementRow, MyParticipation, WalletEntries, WalletView } from '../../lib/types';
import { PayoutSection, payoutTone } from './PayoutSection';
import { useManualPayments } from './ManualPay';
import { openAgreement } from './TransferPayPage';
import { ExitButton } from '../auction/Postponed';

interface OpenTransfer {
  paymentId: string;
  status: 'AWAITING_RECEIPT' | 'ON_REVIEW';
  refCode: string;
  amountTiyn: number;
  purpose: 'DEPOSIT' | 'LISTING_FEE';
  lotId: string;
  lotTitle: string;
  receiptDeadlineAt: string;
  reviewDueAt: string | null;
}

/** Stage 15 («до ТОО»): transfers waiting for the receipt or the check, and the deposit agreements (PDF). */
/**
 * Transfers and agreements of the «до ТОО» mode. After the switch to card payments (go-live §7) the block stays while
 * the user still has an open transfer or an agreement: they are finished and kept where they are (docs/09 §5).
 */
function ManualSections({ manual }: { manual: boolean }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const [err, setErr] = useState<string | null>(null);
  const open = useQuery({ queryKey: ['my-transfers'], queryFn: () => api.get<OpenTransfer[]>('/me/transfers'), refetchInterval: 10_000 });
  const agreements = useQuery({ queryKey: ['my-agreements'], queryFn: () => api.get<AgreementRow[]>('/me/agreements'), refetchInterval: 15_000 });
  return (
    <>
      {(open.data?.length ?? 0) > 0 && (
        <Card>
          <h2 className="mb-2 font-semibold">{t('pay.wallet.open')}</h2>
          <ul className="divide-y divide-slate-100" data-testid="wallet-transfers">
            {(open.data ?? []).map((x) => (
              <li key={x.paymentId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" data-testid="wallet-transfer" data-status={x.status}>
                <div className="min-w-0">
                  <div className="text-slate-500">
                    {t(`pay.kind.${x.purpose}`)} · {x.refCode}
                  </div>
                  <div className="font-medium">{x.lotTitle}</div>
                  <div className="text-xs text-slate-500">
                    {x.status === 'ON_REVIEW' && x.reviewDueAt
                      ? `${t('pay.page.reviewUntil')} ${formatDateTime(x.reviewDueAt)}`
                      : `${t('pay.page.deadline')} ${formatDateTime(x.receiptDeadlineAt)}`}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={x.status === 'ON_REVIEW' ? 'blue' : 'yellow'}>{t(`pay.status.${x.status}`)}</Badge>
                  <Money tiyn={x.amountTiyn} className="font-semibold" />
                  <Link to={`/pay/${x.paymentId}`} className="font-medium text-brand-700 underline" data-testid="wallet-transfer-open">
                    {t('pay.wallet.openTransfer')}
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {(manual || (agreements.data?.length ?? 0) > 0) && (
      <Card>
        <h2 className="mb-2 font-semibold">{t('pay.wallet.agreements')}</h2>
        {agreements.data?.length === 0 && <p className="text-sm text-slate-500">{t('pay.wallet.agreementsEmpty')}</p>}
        {err && <Alert tone="red">{err}</Alert>}
        <ul className="divide-y divide-slate-100" data-testid="wallet-agreements">
          {(agreements.data ?? []).map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" data-testid="wallet-agreement">
              <div className="min-w-0">
                <div className="font-medium">№ {a.number}</div>
                <div className="text-xs text-slate-500">
                  {formatDateTime(a.createdAt)} · {t(`pay.kind.${a.kind === 'SELLER_DEPOSIT' ? 'LISTING_FEE' : 'DEPOSIT'}`)} ·{' '}
                  <Link to={a.kind === 'SELLER_DEPOSIT' ? `/cabinet/lots/${a.lotId}` : `/lots/${a.lotId}`} className="text-brand-700">
                    {a.lotTitle}
                  </Link>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Money tiyn={a.amountTiyn} className="font-semibold" />
                {a.ready ? (
                  <Button variant="secondary" size="sm" onClick={() => void openAgreement(a.id).catch((x) => setErr(errText(x)))} data-testid="wallet-agreement-download">
                    {t('pay.wallet.download')}
                  </Button>
                ) : (
                  <Badge tone="gray">{t('pay.wallet.preparing')}</Badge>
                )}
              </div>
            </li>
          ))}
        </ul>
      </Card>
      )}
    </>
  );
}

export const partTone = (s: string) =>
  (({ PENDING_PAYMENT: 'yellow', ADMITTED: 'green', REJECTED: 'red', REFUNDED: 'gray', HELD_RUNNER_UP: 'blue', APPLIED_TO_DEAL: 'purple', FORFEITED: 'red' }) as const)[
    s as 'ADMITTED'
  ] ?? 'gray';
const refundTone = (s: string) => (({ PENDING: 'yellow', PROCESSING: 'blue', SUCCEEDED: 'green', FAILED: 'yellow' }) as const)[s as 'PENDING'] ?? 'gray';

/** «Кошелёк»: available / frozen (per lot) / history; every operation shows its basis and status (docs/06 §7). */
export function WalletPage() {
  const { t, i18n } = useTranslation();
  const [page, setPage] = useState(1);
  const w = useQuery({ queryKey: ['wallet', i18n.language], queryFn: () => api.get<WalletView>(`/me/wallet?lang=${currentLang()}`), refetchInterval: 5000 });
  const h = useQuery({
    queryKey: ['wallet-entries', page, i18n.language],
    queryFn: () => api.get<WalletEntries>(`/me/wallet/entries?page=${page}&lang=${currentLang()}`),
    refetchInterval: 5000,
  });
  const pages = h.data ? Math.max(1, Math.ceil(h.data.total / h.data.pageSize)) : 1;
  const manual = useManualPayments();
  return (
    <div className="space-y-4">
      <PageTitle>{t('wallet.page.title')}</PageTitle>
      <div className="grid gap-3 sm:grid-cols-2 [&>*]:min-w-0">
        <Card>
          <div className="text-sm text-slate-500">{t('wallet.page.available')}</div>
          <span data-testid="wallet-available">
            <Money tiyn={w.data?.availableTiyn ?? 0} className="text-2xl font-bold" />
          </span>
          <div className="text-xs text-slate-500">{t('wallet.page.availableHint')}</div>
        </Card>
        <Card>
          <div className="text-sm text-slate-500">{t('wallet.page.frozen')}</div>
          <span data-testid="wallet-frozen">
            <Money tiyn={w.data?.frozenTiyn ?? 0} className="text-2xl font-bold" />
          </span>
          <div className="text-xs text-slate-500">{t('wallet.page.frozenHint')}</div>
        </Card>
      </div>
      <ManualSections manual={manual} />
      <PayoutSection availableTiyn={w.data?.availableTiyn ?? 0} />
      <Card>
        <h2 className="mb-2 font-semibold">{t('wallet.page.holds')}</h2>
        {w.data?.holds.length === 0 && <p className="text-sm text-slate-500">{t('wallet.page.noHolds')}</p>}
        <ul className="divide-y divide-slate-100" data-testid="wallet-holds">
          {(w.data?.holds ?? []).map((x) => (
            <li key={x.holdRef} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <div className="min-w-0">
                <div className="text-slate-500">
                  {t(x.kind === 'DEAL' ? 'wallet.page.holdDeal' : x.kind === 'PAYOUT' ? 'security.payout.holdLabel' : x.kind === 'LISTING_FEE' ? 'fee.holdLabel' : 'wallet.page.holdParticipation')}
                </div>
                {x.lotId ? (
                  <Link to={x.kind === 'LISTING_FEE' ? `/cabinet/lots/${x.lotId}` : `/lots/${x.lotId}`} className="font-medium text-brand-700">
                    {x.lotTitle}
                  </Link>
                ) : (
                  x.lotTitle
                )}
              </div>
              <div className="flex items-center gap-2">
                {x.status &&
                  (x.kind === 'DEAL' ? (
                    <Badge tone="blue">{t(`deal.status.${x.status}`)}</Badge>
                  ) : x.kind === 'PAYOUT' ? (
                    <Badge tone={payoutTone(x.status)}>{t(`security.payoutStatus.${x.status}`)}</Badge>
                  ) : x.kind === 'LISTING_FEE' ? (
                    <Badge tone="green">{t(`fee.state.${x.status}`)}</Badge>
                  ) : (
                    <Badge tone={partTone(x.status)}>{t(`wallet.participationStatus.${x.status}`)}</Badge>
                  ))}
                <Money tiyn={x.amountTiyn} className="font-semibold" />
              </div>
            </li>
          ))}
        </ul>
      </Card>
      <div>
        <h2 className="mb-2 font-semibold">{t('wallet.page.history')}</h2>
        <Table
          head={[t('wallet.page.colDate'), t('wallet.page.colOperation'), t('wallet.page.colBasis'), t('wallet.page.colAmount'), t('wallet.page.colStatus')]}
          empty={h.data?.items.length === 0 ? <p className="p-3 text-sm text-slate-500">{t('wallet.page.noHistory')}</p> : undefined}
        >
          {(h.data?.items ?? []).map((e) => (
            <tr key={e.id} data-testid="wallet-entry">
              <Td className="whitespace-nowrap">{formatDateTime(e.at)}</Td>
              <Td>{e.type === 'LISTING_FEE_FORFEIT' && e.amountTiyn > 0 ? t('fee.compensationEntry') : t(`wallet.entryType.${e.type}`)}</Td>
              <Td>
                {e.lotId ? (
                  <Link to={e.kind === 'LISTING_FEE' && e.type !== 'LISTING_FEE_FORFEIT' ? `/cabinet/lots/${e.lotId}` : `/lots/${e.lotId}`} className="text-brand-700">
                    {e.lotTitle}
                  </Link>
                ) : (
                  '—'
                )}
              </Td>
              <Td className={cx('whitespace-nowrap font-medium', e.amountTiyn < 0 ? 'text-slate-700' : 'text-green-700')}>
                {e.amountTiyn > 0 ? '+' : ''}
                <Money tiyn={e.amountTiyn} />
                <div className="text-xs font-normal text-slate-500">{t(`wallet.accountKind.${e.account}`)}</div>
              </Td>
              <Td>
                {e.refundStatus && e.refundDestination === 'BALANCE' && e.refundStatus === 'SUCCEEDED' ? (
                  <Badge tone="green">{t('pay.wallet.toBalance')}</Badge>
                ) : e.refundStatus ? (
                  <Badge tone={refundTone(e.refundStatus)}>
                    {t('wallet.page.refundTo')}: {t(`wallet.refundStatus.${e.refundStatus}`)}
                  </Badge>
                ) : (
                  <Badge tone="green">{t('wallet.refundStatus.SUCCEEDED')}</Badge>
                )}
              </Td>
            </tr>
          ))}
        </Table>
        {pages > 1 && (
          <div className="mt-2 flex items-center justify-end gap-2 text-sm">
            <Button variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              ←
            </Button>
            {page} / {pages}
            <Button variant="secondary" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
              →
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

/** «Мои участия»: every auction the user applied to, with the admission status and the bidder name. */
export function ParticipationsPage() {
  const { t, i18n } = useTranslation();
  const q = useQuery({ queryKey: ['my-participations', i18n.language], queryFn: () => api.get<MyParticipation[]>(`/me/participations?lang=${currentLang()}`) });
  const qc = useQueryClient();
  return (
    <div className="space-y-4">
      <PageTitle>{t('wallet.parts.title')}</PageTitle>
      {q.data?.length === 0 && <Card>{t('wallet.parts.empty')}</Card>}
      <div className="grid gap-3 md:grid-cols-2" data-testid="my-participations">
        {(q.data ?? []).map((p) => (
          <div key={p.id} className="rounded-xl border border-slate-200 bg-white hover:border-brand-400" data-testid="my-participation">
            {/* An admitted buyer goes to the auction screen: on the descent that is where the price is fixed (stage 11). */}
            <Link to={p.pseudonymNo ? `/lots/${p.lotId}/auction` : `/lots/${p.lotId}/participate`} className="block p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 font-medium">{p.lotTitle}</div>
                <Badge tone={partTone(p.status)}>{t(`wallet.participationStatus.${p.status}`)}</Badge>
              </div>
              <div className="mt-1 text-sm text-slate-600">
                {t('wallet.parts.colAuction')}: {formatDateTime(p.startsAt)} · {t(`lots.auctionStatus.${p.auctionStatus}`)}
              </div>
              {(p.auctionStatus === 'SCHEDULED' || p.auctionStatus === 'DUTCH') && (
                <div className="mt-0.5 text-xs text-slate-500">{t('dutch.admissionUntil', { when: formatDateTime(p.admissionClosesAt) })}</div>
              )}
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  {t('wallet.parts.colDeposit')}: <Money tiyn={p.depositTiyn} className="font-semibold" />
                </span>
                {p.pseudonymNo && <span className="text-slate-600">{t('wallet.participate.pseudonym', { n: p.pseudonymNo })}</span>}
              </div>
              {p.refundStatus && (
                <div className="mt-1 text-xs text-slate-500">
                  {t('wallet.page.refundTo')}: {t(`wallet.refundStatus.${p.refundStatus}`)}
                </div>
              )}
              {/* Stage 16: the auction moved (docs/09 §3.6); a participant who left says so. */}
              {p.postponed && (p.auctionStatus === 'SCHEDULED' || p.auctionStatus === 'DUTCH') && (
                <div className="mt-1 text-xs font-medium text-amber-700" data-testid="my-participation-postponed">
                  {t('pt.postponed.bannerAdmin', { when: formatDateTime(p.startsAt) })} {t('pt.postponed.original', { when: formatDateTime(p.postponed.originalStartsAt) })}
                </div>
              )}
              {p.exitedAt && <div className="mt-1 text-xs text-slate-500">{t('pt.exit.exited')}</div>}
            </Link>
            {p.exit?.allowed && (
              <div className="border-t border-slate-100 px-4 py-3">
                <ExitButton
                  participationId={p.id}
                  amountTiyn={p.depositTiyn}
                  className="w-full sm:w-auto"
                  onDone={() => void qc.invalidateQueries({ queryKey: ['my-participations'] })}
                />
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
