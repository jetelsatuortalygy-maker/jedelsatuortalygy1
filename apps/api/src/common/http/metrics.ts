import { Counter, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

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
