import { useSyncExternalStore } from 'react';
import { createApi } from '@jso/ui';

/** What the server said when it refused access because of a ban (docs/01 §6: the refusal screen). */
export interface Blocked {
  reason: string;
  subjectType: string;
  until: string | null;
}

let blocked: Blocked | null = null;
const listeners = new Set<() => void>();

function setBlocked(next: Blocked | null): void {
  blocked = next;
  listeners.forEach((l) => l());
}

export const clearBlocked = () => setBlocked(null);

export function useBlocked(): Blocked | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => blocked,
  );
}

export const api = createApi({
  csrfCookie: 'jso_csrf',
  onError: (e) => {
    if (e.code !== 'ACCOUNT_BANNED') return;
    const d = e.details ?? {};
    setBlocked({ reason: String(d.reason ?? ''), subjectType: String(d.subjectType ?? ''), until: typeof d.until === 'string' ? d.until : null });
  },
});
