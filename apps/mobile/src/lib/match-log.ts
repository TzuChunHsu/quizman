/**
 * 對戰紀錄 on the phone (Owner request 2026-12-30). The server keeps finished matches for a short time; the app copies the
 * newest ones here after every match and whenever the record is opened, and shows 30 days from the phone. Nothing here
 * is ever sent back: ratings, rewards and statistics stay with the server. Another phone starts with what the server
 * still has.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery, type QueryClient } from '@tanstack/react-query';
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
    const rows = mergeMatchLog(
      readMatchLog(await AsyncStorage.getItem(key).catch(() => null)),
      fresh,
      serverClock.now(),
    );
    await AsyncStorage.setItem(key, JSON.stringify(rows)).catch(() => undefined);
    return rows;
  });
  writing = run.catch(() => undefined);
  return run;
}

/** Copies what the server has now. Without a connection the phone's own rows are the answer. */
async function sync(userId: string, signal?: AbortSignal): Promise<LoggedMatch[]> {
  const page = (query: string) => api<HistoryPage>(`/v1/me/history?type=MATCH&limit=20${query}`, { signal });
  const pages = await Promise.allSettled([page(''), page('&mode=CATEGORY_SURVIVAL')]);
  if (useSession.getState().me?.userId !== userId) return [];
  return merge(
    userId,
    pages.flatMap((p) => (p.status === 'fulfilled' ? p.value.matches : [])),
  );
}

export function useMatchLog() {
  const userId = useSession((s) => s.me?.userId);
  return useQuery({
    queryKey: matchLogKey(userId),
    queryFn: ({ signal }) => sync(userId!, signal),
    enabled: !!userId,
    staleTime: 30_000,
  });
}

/** After a match: the settlement needs a moment on the server, and the player may have left the page by then. */
export function logFinishedMatch(qc: QueryClient) {
  const userId = useSession.getState().me?.userId;
  if (!userId) return;
  setTimeout(() => {
    if (useSession.getState().me?.userId !== userId) return;
    void sync(userId).then(
      (rows) => qc.setQueryData(matchLogKey(userId), rows),
      () => undefined,
    );
  }, 5000);
}
