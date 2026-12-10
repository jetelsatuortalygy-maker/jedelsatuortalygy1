import { Button } from '@jso/ui';

export interface Paged<T> {
  total: number;
  page: number;
  pageSize: number;
  items: T[];
}

interface Who {
  userId: string;
  fullName: string;
  maskedIin: string | null;
}

export interface AdminPaymentRow extends Who {
  /** DEPOSIT (a buyer's deposit) or LISTING_FEE (a seller's entry fee). */
  purpose: 'DEPOSIT' | 'LISTING_FEE';
  id: string;
  lotId: string;
  lotTitle: string;
  amountTiyn: number;
  paidTiyn: number | null;
  status: string;
  provider: string;
  providerPaymentId: string | null;
  createdAt: string;
  paidAt: string | null;
}

export interface AdminRefundRow extends Who {
  purpose: 'DEPOSIT' | 'LISTING_FEE';
  id: string;
  paymentId: string;
  lotId: string;
  lotTitle: string;
  amountTiyn: number;
  status: string;
  reason: string;
  attempts: number;
  lastError: string | null;
  providerRefundId: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface AdminAdmissionRow extends Who {
  id: string;
  status: string;
  pseudonym: string | null;
  admittedAt: string | null;
  /** Stage 16: left a postponed auction with the advance (docs/09 §3.7). */
  exitedAt?: string | null;
  reason: string | null;
  depositTiyn: number;
  actingOrgName: string | null;
  createdAt: string;
  payment: { id: string; status: string; amountTiyn: number; paidAt: string | null; provider: string } | null;
  rulesAcceptedVersion: number;
}

export interface FinanceView {
  balances: {
    platformRevenueTiyn: number;
    pspClearingTiyn: number;
    sellerFeeDebtTiyn: number;
    usersFrozenTiyn: number;
    usersAvailableTiyn: number;
    listingFeesFrozenTiyn: number;
    listingFeesKeptTiyn: number;
  };
  reconciliation: {
    ok: boolean;
    totalTiyn: number;
    cacheMismatches: Array<{ accountId: string; kind: string; cachedTiyn: number; postedTiyn: number }>;
    unbalancedEntries: number;
    clearingLedgerTiyn: number;
    clearingExpectedTiyn: number;
    refundsInFlightTiyn: number;
    listingFeesHeldTiyn: number;
    listingFeesExpectedTiyn: number;
  };
}

export interface JournalRow {
  id: string;
  at: string;
  type: string;
  refType: string;
  refId: string;
  memo: string | null;
  postings: Array<{ account: string; owner: string | null; amountTiyn: number; holdRef: string | null }>;
}

type Tone = 'gray' | 'green' | 'yellow' | 'red' | 'blue' | 'purple';
const pick = (map: Record<string, Tone>) => (s: string) => map[s] ?? 'gray';

export const paymentTone = pick({
  PENDING: 'yellow',
  PAID: 'green',
  FAILED: 'red',
  REFUNDED: 'gray',
  PARTIALLY_REFUNDED: 'blue',
});
export const refundTone = pick({ PENDING: 'yellow', PROCESSING: 'blue', SUCCEEDED: 'green', FAILED: 'red' });
export const admissionTone = pick({
  PENDING_PAYMENT: 'yellow',
  ADMITTED: 'green',
  REJECTED: 'red',
  REFUNDED: 'gray',
  HELD_RUNNER_UP: 'blue',
  APPLIED_TO_DEAL: 'purple',
  FORFEITED: 'red',
});

export function Pager({ data, onPage }: { data?: Paged<unknown>; onPage: (p: number) => void }) {
  if (!data || data.total <= data.pageSize) return null;
  const pages = Math.ceil(data.total / data.pageSize);
  return (
    <div className="flex items-center gap-2 text-sm text-slate-600">
      <Button size="sm" variant="secondary" disabled={data.page <= 1} onClick={() => onPage(data.page - 1)}>
        ←
      </Button>
      {data.page} / {pages}
      <Button size="sm" variant="secondary" disabled={data.page >= pages} onClick={() => onPage(data.page + 1)}>
        →
      </Button>
    </div>
  );
}
