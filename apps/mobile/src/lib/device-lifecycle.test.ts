import { beforeEach, describe, it, expect, vi } from 'vitest';
const f = vi.hoisted(() => ({
  user: 'one',
  entries: new Map<string, string>(),
  api: vi.fn(),
  token: vi.fn(),
  getAllKeys: vi.fn(),
  clear: vi.fn(),
}));
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: { push: { android: true } } } } }));
vi.mock('expo-notifications', () => ({
  setNotificationHandler: vi.fn(),
  getPermissionsAsync: async () => ({ granted: true }),
  setNotificationChannelAsync: vi.fn(),
  AndroidImportance: { HIGH: 4 },
  getExpoPushTokenAsync: f.token,
  clearLastNotificationResponse: f.clear,
  getLastNotificationResponse: () => ({ notification: { request: { identifier: 'test', content: { data: {} } } } }),
  addNotificationResponseReceivedListener: () => ({ remove: vi.fn() }),
}));
vi.mock('../state/session', () => ({ useSession: { getState: () => ({ me: { userId: f.user } }) } }));
vi.mock('./api', () => ({ api: f.api, serverClock: { now: () => Date.now() } }));
vi.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => f.entries.get(k),
  setItemAsync: async (k: string, v: string) => f.entries.set(k, v),
  deleteItemAsync: async (k: string) => f.entries.delete(k),
}));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (k: string) => f.entries.get(k),
    setItem: async (k: string, v: string) => f.entries.set(k, v),
    getAllKeys: f.getAllKeys,
    multiGet: async (ks: string[]) => ks.map((k) => [k, f.entries.get(k)]),
    multiRemove: async (ks: string[]) => ks.forEach((k) => f.entries.delete(k)),
  },
}));
import { removeDevice, reportDevice, onPushTapped } from './push';
import { eraseMatchLogs, sweepMatchLogs, logFinishedMatch } from './match-log';
import { QueryClient } from '@tanstack/react-query';
import type { LoggedMatch } from './match-log.logic';
beforeEach(() => {
  f.user = 'one';
  f.entries.clear();
  vi.clearAllMocks();
  f.getAllKeys.mockImplementation(async () => [...f.entries.keys()]);
});
describe('device lifecycle', () => {
  it('does not send a late registration under another identity', async () => {
    f.token.mockImplementationOnce(async () => {
      f.user = 'two';
      return { data: 'gone' };
    });
    expect(await reportDevice()).toBe(false);
    expect(f.api).not.toHaveBeenCalled();
  });
  it('removes a saved registration after restart and retains it on transport failure', async () => {
    f.entries.set('quizman.push.binding', JSON.stringify({ owner: 'one', token: 'saved' }));
    f.api.mockRejectedValueOnce(new Error('offline'));
    await removeDevice();
    expect(f.entries.size).toBe(1);
    await removeDevice();
    expect(f.entries.size).toBe(0);
    expect(f.api).toHaveBeenCalledWith(
      '/v1/me/push/device/remove',
      expect.objectContaining({ body: { token: 'saved' } }),
    );
  });
  it('consumes the cold start response', () => {
    const take = vi.fn();
    onPushTapped(take)();
    expect(take).toHaveBeenCalledTimes(1);
    expect(f.clear).toHaveBeenCalledTimes(1);
  });
  it('writes one match without a scan and sweeps expired rows across accounts only once per day', async () => {
    const row = { match_id: 'a', ended_at: new Date().toISOString() } as LoggedMatch;
    f.entries.set('quizman:match-log:two:b', JSON.stringify([{ ...row, ended_at: '2020-01-01' }]));
    f.entries.set('quizman:match-log:other:c', JSON.stringify([row]));
    f.entries.set('other', 'preserve');
    logFinishedMatch(new QueryClient(), 'one', row);
    await sweepMatchLogs();
    await sweepMatchLogs();
    expect(f.getAllKeys).toHaveBeenCalledTimes(1);
    expect(f.entries.has('quizman:match-log:one:a')).toBe(true);
    expect(f.entries.has('quizman:match-log:two:b')).toBe(false);
    await eraseMatchLogs('one');
    expect(f.entries.has('quizman:match-log:one:a')).toBe(false);
    expect(f.entries.has('quizman:match-log:other:c')).toBe(true);
    expect(f.entries.get('other')).toBe('preserve');
  });
});
