import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Navigate, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import { ApiError, Spinner, type MeView } from '@jso/ui';
import { api } from './api';

export function useAdminMe() {
  return useQuery({
    queryKey: ['admin-me'],
    queryFn: async () => {
      try {
        return await api.get<MeView>('/admin/auth/me');
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 30_000,
  });
}

export function useIsOwner(): boolean {
  return !!useAdminMe().data?.roles.includes('OWNER');
}

export function useResetAdmin() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries();
}

/** «Не авторизован → вход». */
export function RequireAdmin({ children }: { children: ReactNode }) {
  const me = useAdminMe();
  const loc = useLocation();
  if (me.isLoading) return <Spinner className="mx-auto mt-10 h-8 w-8" />;
  if (!me.data) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname)}`} replace />;
  return <>{children}</>;
}
