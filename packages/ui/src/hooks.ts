import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Meta } from '@jso/shared';
import type { Api } from './api';

/** Server meta (mode, version, server time). Also estimates clock skew: serverNow = Date.now() + skewMs. */
export function useMeta(api: Api) {
  return useQuery({
    queryKey: ['meta'],
    queryFn: async () => {
      const sent = Date.now();
      const meta = await api.get<Meta>('/meta');
      const received = Date.now();
      const skewMs = Date.parse(meta.serverTime) - (sent + received) / 2;
      return { ...meta, skewMs };
    },
    staleTime: 60_000,
  });
}

/** Re-renders every `ms` milliseconds (countdowns). */
export function useTicker(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/** Live countdown to a server time, corrected by the clock skew from /meta. */
export function useCountdown(target: string | Date | null | undefined, skewMs = 0) {
  const now = useTicker(1000);
  if (!target) return null;
  const totalMs = Math.max(0, new Date(target).getTime() - (now + skewMs));
  const s = Math.floor(totalMs / 1000);
  return {
    totalMs,
    days: Math.floor(s / 86400),
    hours: Math.floor((s % 86400) / 3600),
    minutes: Math.floor((s % 3600) / 60),
    seconds: s % 60,
  };
}
