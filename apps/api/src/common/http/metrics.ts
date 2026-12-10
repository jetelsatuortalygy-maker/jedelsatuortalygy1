import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

export const metricsRegistry = new Registry();
collectDefaultMetrics({ register: metricsRegistry });

export const Metrics = {
  httpRequests: new Counter({
    name: 'jso_http_requests_total',
    help: 'HTTP requests',
    labelNames: ['method', 'route', 'status'] as const,
    registers: [metricsRegistry],
  }),
  httpDuration: new Histogram({
    name: 'jso_http_request_duration_seconds',
    help: 'HTTP request duration',
    labelNames: ['method', 'route'] as const,
    buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
    registers: [metricsRegistry],
  }),
  outboxProcessed: new Counter({
    name: 'jso_outbox_processed_total',
    help: 'Outbox events processed',
    labelNames: ['type', 'result'] as const,
    registers: [metricsRegistry],
  }),
  bids: new Counter({
    name: 'jso_bids_total',
    help: 'Bid attempts',
    labelNames: ['result'] as const,
    registers: [metricsRegistry],
  }),
};

/** Operational state read from the database and Redis at scrape time (docs/ops/monitoring.md). */
export interface OpsSnapshot {
  outboxPending: number;
  outboxDead: number;
  outboxOldestPendingSeconds: number;
  /** 1 = last reconciliation balanced, 0 = mismatch, -1 = never ran. */
  ledgerReconciliationOk: number;
  ledgerReconciliationAgeSeconds: number;
  /** Seconds since the background worker last reported; -1 = never. */
  workerHeartbeatAgeSeconds: number;
  /** «До ТОО» (docs/09 §2): receipts waiting for an administrator, and those past their review term. */
  receiptsOnReview: number;
  receiptsOverdue: number;
  /** Payouts approved by two administrators that wait to be sent from the bank by hand, and those past their term. */
  manualPayoutsTodo: number;
  manualPayoutsOverdue: number;
  /**
   * Seconds since the last bank statement balance check (docs/09 §2.8); before the first check — since the first
   * transfer confirmed by an administrator; -1 while no money came by transfer. `null` (no value) when payments are
   * not taken by requisites.
   */
  bankCheckAgeSeconds: number | null;
}

let opsSource: (() => Promise<OpsSnapshot>) | null = null;
let cached: { at: number; value: Promise<OpsSnapshot> } | null = null;

/** The API process plugs its database reader in here; gauges stay empty until it does. */
export function setOpsSource(source: (() => Promise<OpsSnapshot>) | null): void {
  opsSource = source;
  cached = null;
}

/** One read per scrape: every gauge below shares a snapshot that lives 5 seconds. */
function snapshot(): Promise<OpsSnapshot> | null {
  if (!opsSource) return null;
  const now = Date.now();
  if (!cached || now - cached.at > 5_000) cached = { at: now, value: opsSource() };
  return cached.value;
}

function opsGauge(name: string, help: string, pick: (s: OpsSnapshot) => number | null): Gauge {
  return new Gauge({
    name,
    help,
    registers: [metricsRegistry],
    async collect() {
      const s = snapshot();
      if (!s) return;
      try {
        const v = pick(await s);
        if (v === null) this.reset();
        else this.set(v);
      } catch {
        // A failed read must not break the whole /metrics page; the missing value fires «absent» alerts.
        this.reset();
      }
    },
  });
}

export const OpsMetrics = {
  outboxPending: opsGauge('jso_outbox_pending', 'Outbox events waiting for delivery', (s) => s.outboxPending),
  outboxDead: opsGauge('jso_outbox_dead', 'Outbox events that failed every attempt (dead letters)', (s) => s.outboxDead),
  outboxOldest: opsGauge('jso_outbox_oldest_pending_seconds', 'Age of the oldest due outbox event', (s) => s.outboxOldestPendingSeconds),
  ledgerOk: opsGauge('jso_ledger_reconciliation_ok', 'Last daily ledger reconciliation: 1 ok, 0 mismatch, -1 never', (s) => s.ledgerReconciliationOk),
  ledgerAge: opsGauge('jso_ledger_reconciliation_age_seconds', 'Seconds since the last daily ledger reconciliation', (s) => s.ledgerReconciliationAgeSeconds),
  workerAge: opsGauge('jso_worker_heartbeat_age_seconds', 'Seconds since the background worker last reported', (s) => s.workerHeartbeatAgeSeconds),
  receiptsOnReview: opsGauge('jso_receipts_on_review', 'Receipts of transfers waiting for an administrator', (s) => s.receiptsOnReview),
  receiptsOverdue: opsGauge('jso_receipts_overdue', 'Receipts on review past their review term', (s) => s.receiptsOverdue),
  manualPayoutsTodo: opsGauge('jso_manual_payouts_todo', 'Approved payouts waiting to be sent from the bank by hand', (s) => s.manualPayoutsTodo),
  manualPayoutsOverdue: opsGauge('jso_manual_payouts_overdue', 'Payouts to send by hand past their term', (s) => s.manualPayoutsOverdue),
  bankCheckAge: opsGauge(
    'jso_bank_balance_check_age_seconds',
    'Seconds since the last bank statement balance check (before the first one: since the first confirmed transfer; -1 no transfers yet)',
    (s) => s.bankCheckAgeSeconds,
  ),
  appInfo: new Gauge({ name: 'jso_app_info', help: 'Application version and mode', labelNames: ['version', 'mode'] as const, registers: [metricsRegistry] }),
};
