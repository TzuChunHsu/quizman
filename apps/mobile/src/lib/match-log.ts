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
function serial<T>(action: () => Promise<T>): Promise<T> {
  const run = writing.then(action);
  writing = run.catch(() => undefined);
  return run;
}
const swept = 'quizman:last-match-log-sweep';
const prefix = 'quizman:match-log:';
const deleting = new Set<string>();

// Scan at most once a day, including accounts no longer signed in. Keep unrelated device data intact.
export function sweepMatchLogs() {
  return serial(async () => {
    const now = serverClock.now();
    const last = Number(await AsyncStorage.getItem(swept));
    if (last > 0 && now >= last && now - last < 86400000) return;
    const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(prefix));
    for (let i = 0; i < keys.length; i += 100) {
      const remove: string[] = [];
      const update: [string, string][] = [];
      for (const [key, value] of await AsyncStorage.multiGet(keys.slice(i, i + 100))) {
        const kept = mergeMatchLog(readMatchLog(value), [], now);
        if (!kept.length) remove.push(key);
        else if (JSON.stringify(kept) !== value) update.push([key, JSON.stringify(kept)]);
      }
      if (update.length) await AsyncStorage.multiSet(update);
      if (remove.length) await AsyncStorage.multiRemove(remove);
    }
    await AsyncStorage.setItem(swept, String(now));
  }).catch(() => undefined);
}

export function eraseMatchLogs(userId: string) {
  deleting.add(userId);
  return serial(async () => {
    const root = storageKey(userId);
    const keys = (await AsyncStorage.getAllKeys()).filter((k) => k === root || k.startsWith(root + ':'));
    if (keys.length) await AsyncStorage.multiRemove(keys);
  }).finally(() => deleting.delete(userId));
}

// Only an explicit history read or restore needs the whole log.
function merge(userId: string, fresh: readonly LoggedMatch[]) {
  return serial(async () => {
    if (deleting.has(userId) || useSession.getState().me?.userId !== userId) return [];
    const root = storageKey(userId);
    const keys = (await AsyncStorage.getAllKeys()).filter((k) => k === root || k.startsWith(root + ':'));
    const values = new Map(await AsyncStorage.multiGet(keys));
    const rows = mergeMatchLog([...values.values()].flatMap(readMatchLog), fresh, serverClock.now());
    const updates: [string, string][] = [];
    for (const row of rows) {
      const key = root + ':' + row.match_id;
      const value = JSON.stringify([row]);
      if (values.get(key) !== value) updates.push([key, value]);
      values.delete(key);
    }
    if (updates.length) await AsyncStorage.multiSet(updates);
    if (values.size) await AsyncStorage.multiRemove([...values.keys()]);
    return rows;
  });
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
  if (deleting.has(userId)) return;
  const key = matchLogKey(userId);
  const refresh = () => {
    if (useSession.getState().me?.userId === userId && !deleting.has(userId))
      qc.setQueryData<LoggedMatch[]>(key, (old) => (old ? mergeMatchLog(old, [match], serverClock.now()) : undefined));
  };
  void serial(async () => {
    if (deleting.has(userId)) return;
    const value = mergeMatchLog([], [match], serverClock.now());
    if (value.length) await AsyncStorage.setItem(storageKey(userId) + ':' + match.match_id, JSON.stringify(value));
  }).then(refresh, refresh);
}
