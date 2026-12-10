import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Card, Money, PageTitle, Select, Table, Td, formatDateTime } from '@jso/ui';
import { ENTRY_TYPES } from '@jso/shared';
import { api } from '../../lib/api';
import { Pager, type FinanceView, type JournalRow, type Paged } from './types';
import { BankBalanceCard } from './ManualMoney';
import { useManualQueues } from './ReceiptsPage';

/** «Финансы»: platform accounts, the reconciliation result and the read-only journal of ledger entries. */
export function FinancePage() {
  const { t } = useTranslation();
  const [type, setType] = useState('');
  const [page, setPage] = useState(1);
  // The statement check matters while money still moves by transfer, also after the switch to cards (go-live §7).
  const queues = useManualQueues();
  const manual = queues.receipts || queues.payouts;
  const fin = useQuery({ queryKey: ['admin', 'finance'], queryFn: () => api.get<FinanceView>('/admin/finance') });
  const qs = new URLSearchParams({ page: String(page), ...(type ? { type } : {}) });
  const journal = useQuery({
    queryKey: ['admin', 'journal', qs.toString()],
    queryFn: () => api.get<Paged<JournalRow>>(`/admin/finance/journal?${qs}`),
  });
  const b = fin.data?.balances;
  const r = fin.data?.reconciliation;
  const tiles: Array<[string, string, number | undefined]> = [
    ['revenue', 'wallet.admin.finance.revenue', b?.platformRevenueTiyn],
    ['usersFrozen', 'wallet.admin.finance.usersFrozen', b?.usersFrozenTiyn],
    ['usersAvailable', 'wallet.admin.finance.usersAvailable', b?.usersAvailableTiyn],
    ['clearing', 'wallet.admin.finance.clearing', r?.clearingLedgerTiyn],
    ['feeDebt', 'wallet.admin.finance.feeDebt', b?.sellerFeeDebtTiyn],
    // Stage 10: the sellers' entry fees frozen now (part of «usersFrozen») and the revenue from kept fees.
    ['listingFeesFrozen', 'fee.admin.financeFrozen', b?.listingFeesFrozenTiyn],
    ['listingFeesKept', 'fee.admin.financeKept', b?.listingFeesKeptTiyn],
  ];
  return (
    <div className="space-y-4">
      <PageTitle>{t('wallet.admin.finance.title')}</PageTitle>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {tiles.map(([k, label, v]) => (
          <Card key={k}>
            <div className="text-sm text-slate-500">{t(label)}</div>
            <span data-testid={`fin-${k}`}>
              <Money tiyn={v ?? 0} className="text-xl font-bold" />
            </span>
          </Card>
        ))}
      </div>
      <Card>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{t('wallet.admin.finance.reconcile')}</h2>
          <Button size="sm" variant="secondary" loading={fin.isFetching} onClick={() => void fin.refetch()}>
            {t('wallet.admin.finance.runNow')}
          </Button>
        </div>
        {r && (
          <div data-testid="reconcile" data-ok={r.ok}>
            <Alert tone={r.ok ? 'green' : 'red'}>
              {t(r.ok ? 'wallet.admin.finance.reconcileOk' : 'wallet.admin.finance.reconcileBad')}
            </Alert>
            <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-sm md:grid-cols-3">
              <dt className="text-slate-500">{t('wallet.admin.finance.totalZero')}</dt>
              <dd className="md:col-span-2">
                <Money tiyn={r.totalTiyn} />
              </dd>
              <dt className="text-slate-500">{t('wallet.admin.finance.cacheMismatch')}</dt>
              <dd className="md:col-span-2">{r.cacheMismatches.length}</dd>
              <dt className="text-slate-500">{t('wallet.admin.finance.unbalanced')}</dt>
              <dd className="md:col-span-2">{r.unbalancedEntries}</dd>
              <dt className="text-slate-500">
                {t('wallet.admin.finance.clearing')}: {t('wallet.admin.finance.clearingLedger')}
              </dt>
              <dd className="md:col-span-2">
                <Money tiyn={r.clearingLedgerTiyn} />
              </dd>
              <dt className="text-slate-500">
                {t('wallet.admin.finance.clearing')}: {t('wallet.admin.finance.clearingExpected')}
              </dt>
              <dd className="md:col-span-2">
                <Money tiyn={r.clearingExpectedTiyn} />
              </dd>
              <dt className="text-slate-500">{t('wallet.admin.finance.refundsInFlight')}</dt>
              <dd className="md:col-span-2">
                <Money tiyn={r.refundsInFlightTiyn} />
              </dd>
              <dt className="text-slate-500">{t('fee.admin.feeHolds')}</dt>
              <dd className="md:col-span-2" data-testid="reconcile-fees">
                <Money tiyn={r.listingFeesHeldTiyn} /> / <Money tiyn={r.listingFeesExpectedTiyn} />
              </dd>
            </dl>
          </div>
        )}
      </Card>
      {/* Stage 15: the end-of-day statement balance against the books. */}
      {manual && <BankBalanceCard />}
      <div className="space-y-2">
        <h2 className="font-semibold">{t('wallet.admin.finance.journal')}</h2>
        <Select
          className="max-w-xs"
          value={type}
          onChange={(e) => {
            setType(e.target.value);
            setPage(1);
          }}
        >
          <option value="">{t('wallet.admin.finance.allTypes')}</option>
          {ENTRY_TYPES.map((s) => (
            <option key={s} value={s}>
              {t(`wallet.entryType.${s}`)}
            </option>
          ))}
        </Select>
        <Table
          head={[
            t('wallet.admin.finance.colEntry'),
            t('wallet.admin.finance.colType'),
            t('wallet.admin.finance.colRef'),
            t('wallet.admin.finance.colPostings'),
          ]}
          empty={
            journal.data?.items.length === 0 ? (
              <p className="p-3 text-sm text-slate-500">{t('wallet.admin.finance.empty')}</p>
            ) : undefined
          }
        >
          {(journal.data?.items ?? []).map((e) => (
            <tr key={e.id} data-testid="journal-row">
              <Td className="whitespace-nowrap">
                {formatDateTime(e.at)}
                <div className="font-mono text-xs text-slate-400">{e.id.slice(0, 8)}</div>
              </Td>
              <Td>
                <Badge tone="blue">{t(`wallet.entryType.${e.type}`)}</Badge>
              </Td>
              <Td className="text-xs">
                {e.refType}
                <div className="font-mono text-slate-400">{e.refId.slice(0, 8)}</div>
                {e.memo && <div>{e.memo}</div>}
              </Td>
              <Td>
                <ul className="space-y-0.5 text-xs">
                  {e.postings.map((p, i) => (
                    <li key={i} className="flex justify-between gap-3">
                      <span>
                        {t(`wallet.accountKind.${p.account}`)}
                        {p.owner && <span className="text-slate-500"> · {p.owner}</span>}
                      </span>
                      <span className={p.amountTiyn < 0 ? 'text-red-700' : 'text-green-700'}>
                        {p.amountTiyn > 0 ? '+' : ''}
                        <Money tiyn={p.amountTiyn} />
                      </span>
                    </li>
                  ))}
                </ul>
              </Td>
            </tr>
          ))}
        </Table>
        <Pager data={journal.data} onPage={setPage} />
      </div>
    </div>
  );
}
