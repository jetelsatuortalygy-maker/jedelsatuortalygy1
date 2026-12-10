import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import type { OperatorPublic, PublicRules } from './types';

/** GET /rules: the platform's public numbers, shared by every screen under one cache key. */
export function useRules() {
  return useQuery({ queryKey: ['rules'], queryFn: () => api.get<PublicRules>('/rules'), staleTime: 60_000 });
}

/** GET /operator: the public operator keys (company, support, requisites placeholders, notary). */
export function useOperator() {
  return useQuery({
    queryKey: ['operator'],
    queryFn: () => api.get<OperatorPublic>('/operator'),
    staleTime: 60_000,
    retry: false,
  });
}

/** Stage 16 (docs/09 §3.1): the advance is a fixed amount by kind of asset; PERCENT keeps the MVP wording. */
export const advanceFixed = (r: PublicRules | undefined) => r?.pricing.depositMode === 'FIXED';
