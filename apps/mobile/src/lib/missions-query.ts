/** The missions board query (operations-ready §3), shared by the home entry and the missions screen. */
import { api } from './api';
import type { MissionsView } from './missions.logic';

export const missionsQuery = {
  queryKey: ['missions'] as const,
  queryFn: () => api<MissionsView>('/v1/me/missions'),
  staleTime: 30_000,
};
