import { useQuery } from '@tanstack/react-query';
import { getMeta } from '../api/meta';

export const META_QUERY_KEY = ['meta'] as const;

/** Server-side constants (points table, scoring settings). Fetched once per session. */
export function useMeta(enabled = true) {
  return useQuery({
    queryKey: META_QUERY_KEY,
    queryFn: getMeta,
    staleTime: Infinity,
    enabled,
  });
}
