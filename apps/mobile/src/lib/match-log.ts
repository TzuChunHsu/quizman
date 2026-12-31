/** Device-only 30-day log. The result is saved immediately and enriched when the receipt arrives. */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useSession } from '../state/session';
import { api, serverClock } from './api';
import type { HistoryPage } from './history.logic';
import { mergeMatchLog, readMatchLog, type LoggedMatch } from './match-log.logic';

const storageKey = (userId: string) => `quizman:match-log:${userId}`;
export const matchLogKey = (userId: string | undefined) => ['match-log', userId] as const;

let writing: Promise<unknown> = Promise.resolve();
/** Reads, merges and writes one after the other, so two syncs never drop each other's rows. */
function merge(userId: string, fresh: readonly LoggedMatch[]): Promise<LoggedMatch[]> {
  const run = writing.then(async () => {
    const key = storageKey(userId);
    const prefix = key + ':';
    const keys = (await AsyncStorage.getAllKeys()).filter((k) => k === key || k.startsWith(prefix));
    const values = new Map(await AsyncStorage.multiGet(keys));
    const kept = [...values.values()].flatMap((raw) => readMatchLog(raw));
    const rows = mergeMatchLog(kept, fresh, serverClock.now());
    // One small value per match avoids the Android per-row limit. Write before deleting legacy data.
    const updates: [string, string][] = [];
    const remaining = new Set(keys);
    for (const row of rows) {
      const k = prefix + row.match_id;
      remaining.delete(k);
      const value = JSON.stringify([row]);
      if (values.get(k) !== value) updates.push([k, value]);
    }
    if (updates.length) await AsyncStorage.multiSet(updates);
    if (remaining.size) await AsyncStorage.multiRemove([...remaining]);
    return rows;
  });
  writing = run.catch(() => undefined);
  return run;
}

export function useMatchLog(enabled = true) {
  const userId = useSession((s) => s.me?.userId);
  const qc = useQueryClient();
  const restore = useMutation({
    mutationFn: async () => {
      if (!userId) return;
      const page = (query: string) => api<HistoryPage>(`/v1/me/history?type=MATCH&limit=20${query}`);
      const pages = await Promise.all([page(''), page('&mode=CATEGORY_SURVIVAL')]);
      if (useSession.getState().me?.userId !== userId) return;
      const rows = await merge(
        userId,
        pages.flatMap((p) => p.matches),
      );
      if (useSession.getState().me?.userId === userId) qc.setQueryData(matchLogKey(userId), rows);
    },
  });
  const log = useQuery({
    queryKey: matchLogKey(userId),
    queryFn: () => merge(userId!, []),
    networkMode: 'always',
    enabled: !!userId && enabled,
    staleTime: 30_000,
  });
  return { ...log, restore };
}

export function logFinishedMatch(qc: QueryClient, userId: string, match: LoggedMatch) {
  if (useSession.getState().me?.userId !== userId) return;
  void merge(userId, [match]).then(
    (rows) => {
      if (useSession.getState().me?.userId === userId) qc.setQueryData(matchLogKey(userId), rows);
    },
    () => {
      if (useSession.getState().me?.userId === userId)
        qc.setQueryData<LoggedMatch[]>(matchLogKey(userId), (old) =>
          mergeMatchLog(old ?? [], [match], serverClock.now()),
        );
    },
  );
}
