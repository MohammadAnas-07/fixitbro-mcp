import { useQuery, useQueryClient } from '@tanstack/react-query';
import { withLive, type LiveState } from '../state/live';
import { useApi } from './context';

export const STATE_KEY = ['state'] as const;

/** Server state: loaded once from /api/state, then kept current by SSE (useLiveEvents). */
export function useDashboard() {
  const api = useApi();
  const client = useQueryClient();
  return useQuery({
    queryKey: STATE_KEY,
    queryFn: async (): Promise<LiveState> =>
      withLive(await api.state(), client.getQueryData<LiveState>(STATE_KEY)?.live),
    staleTime: Infinity,
  });
}

/** For components that render only after the first load (the app shell guarantees it). */
export function useLoadedDashboard(): LiveState {
  const { data } = useDashboard();
  if (data === undefined) throw new Error('dashboard state not loaded');
  return data;
}
