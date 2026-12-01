import { DomainError } from '../common/errors/domain-error';

/** Error raised by external providers. Technical failures never ban a user (docs/01 §8). */
export class ProviderError extends DomainError {
  constructor(code: 'PROVIDER_TIMEOUT' | 'PROVIDER_UNAVAILABLE', public readonly provider: string, cause?: string) {
    super(code, 503, { provider, cause });
  }
}

/** Minimal circuit breaker: opens after `threshold` consecutive failures for `coolDownMs`. */
export class CircuitBreaker {
  private failures = 0;
  private openUntil = 0;
  constructor(
    private readonly name: string,
    private readonly threshold = 5,
    private readonly coolDownMs = 30_000,
  ) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (Date.now() < this.openUntil) throw new ProviderError('PROVIDER_UNAVAILABLE', this.name, 'circuit open');
    try {
      const r = await fn();
      this.failures = 0;
      return r;
    } catch (e) {
      if (++this.failures >= this.threshold) this.openUntil = Date.now() + this.coolDownMs;
      throw e;
    }
  }
}

/** fetch with timeout and exponential-backoff retries for idempotent provider calls. */
export async function fetchJson<T>(
  provider: string,
  url: string,
  init: RequestInit & { timeoutMs?: number; retries?: number } = {},
): Promise<T> {
  const retries = init.retries ?? 2;
  for (let attempt = 0; ; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 10_000);
    try {
      const res = await fetch(url, { ...init, signal: ctrl.signal });
      if (res.status >= 500) throw new ProviderError('PROVIDER_UNAVAILABLE', provider, `HTTP ${res.status}`);
      const body = (await res.json()) as T;
      if (!res.ok) throw new ProviderError('PROVIDER_UNAVAILABLE', provider, `HTTP ${res.status}`);
      return body;
    } catch (e) {
      const err =
        e instanceof ProviderError
          ? e
          : (e as Error).name === 'AbortError'
            ? new ProviderError('PROVIDER_TIMEOUT', provider)
            : new ProviderError('PROVIDER_UNAVAILABLE', provider, (e as Error).message);
      if (attempt >= retries) throw err;
      await new Promise((r) => setTimeout(r, 300 * 2 ** attempt));
    } finally {
      clearTimeout(timer);
    }
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
