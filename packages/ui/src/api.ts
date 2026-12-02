/** Fetch wrapper shared by web and admin: JSON, cookies, CSRF double-submit, idempotency keys, error codes. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(code);
  }
}

function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const m = document.cookie.match(
    new RegExp(`(?:^|; )${name.replace(/[.$?*|{}()[\]\\/+^]/g, '\\$&')}=([^;]*)`),
  );
  return m ? decodeURIComponent(m[1]) : undefined;
}

export function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  idempotencyKey?: string;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

export function createApi(opts: { base?: string; csrfCookie: string; onError?: (e: ApiError) => void }) {
  const base = opts.base ?? '/api/v1';
  async function request<T>(path: string, o: RequestOptions = {}): Promise<T> {
    const method = o.method ?? (o.body !== undefined ? 'POST' : 'GET');
    const headers: Record<string, string> = { Accept: 'application/json', ...o.headers };
    if (o.body !== undefined && !(o.body instanceof FormData) && !(o.body instanceof Blob))
      headers['Content-Type'] = 'application/json';
    if (method !== 'GET') {
      const csrf = readCookie(opts.csrfCookie);
      if (csrf) headers['X-CSRF-Token'] = csrf;
    }
    if (o.idempotencyKey) headers['Idempotency-Key'] = o.idempotencyKey;
    const res = await fetch(path.startsWith('http') ? path : `${base}${path}`, {
      method,
      headers,
      credentials: 'include',
      signal: o.signal,
      body:
        o.body === undefined
          ? undefined
          : o.body instanceof FormData || o.body instanceof Blob
            ? (o.body as BodyInit)
            : JSON.stringify(o.body),
    });
    const text = await res.text();
    const data = text ? (JSON.parse(text) as unknown) : undefined;
    if (!res.ok) {
      const body = (data ?? {}) as { code?: string; details?: Record<string, unknown> };
      const err = new ApiError(
        res.status,
        body.code ?? (res.status >= 500 ? 'INTERNAL' : 'VALIDATION_FAILED'),
        body.details,
      );
      opts.onError?.(err);
      throw err;
    }
    return data as T;
  }
  return {
    request,
    get: <T>(path: string, signal?: AbortSignal) => request<T>(path, { signal }),
    post: <T>(path: string, body?: unknown, idempotencyKey?: string) =>
      request<T>(path, { method: 'POST', body: body ?? {}, idempotencyKey }),
    put: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PUT', body: body ?? {} }),
    patch: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PATCH', body: body ?? {} }),
    del: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
  };
}

export type Api = ReturnType<typeof createApi>;
