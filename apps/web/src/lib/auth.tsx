import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Navigate, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import { ApiError, Spinner, type MeView } from '@jso/ui';
import { api } from './api';

/** Current user or null (401). */
export function useMe() {
  return useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        return await api.get<MeView>('/me');
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 30_000,
  });
}

export function useSetMe() {
  const qc = useQueryClient();
  return (me: MeView | null) => {
    qc.setQueryData(['me'], me);
    void qc.invalidateQueries({ queryKey: ['notifications'] });
  };
}

/** «Не авторизован → вход» with a return path. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const me = useMe();
  const loc = useLocation();
  if (me.isLoading) return <Spinner className="mx-auto mt-10 h-8 w-8" />;
  if (!me.data)
    return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  return <>{children}</>;
}

/** Only allow same-site relative return paths. */
export function safeNext(raw: string | null): string {
  return raw && raw.startsWith('/') && !raw.startsWith('//') ? raw : '/cabinet';
}
