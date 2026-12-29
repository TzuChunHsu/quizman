import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  store: new Map<string, string>(),
  user: 'player-a',
  lp: false,
  api: vi.fn(),
  play: vi.fn(),
}));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => state.store.get(key) ?? null,
    setItem: async (key: string, value: string) => state.store.set(key, value),
    removeItem: async (key: string) => state.store.delete(key),
  },
}));
vi.mock('./api', () => ({
  ApiError: class extends Error {},
  api: state.api,
  newKey: () => 'test-request',
}));
vi.mock('./rewarded', () => ({
  get lpApp() {
    return state.lp ? 'iosApp01' : undefined;
  },
  playRewarded: state.play,
  rewardUnit: () => (state.lp ? 'lp/iosReward01' : 'ca-app-pub-1234567890123456/1234567890'),
}));
vi.mock('../state/session', () => ({ useSession: { getState: () => ({ me: { userId: state.user } }) } }));

import { startVerifiedAd, watchAndClaim } from './liveops';

const key = 'quizman:pending-ad:player-a:shopFreeCoins:';
const session = '11111111-1111-4111-8111-111111111111';

describe('reward recovery', () => {
  beforeEach(() => {
    state.lp = false;
    state.user = 'player-a';
    state.store.clear();
    state.play.mockReset();
    state.api.mockReset();
  });

  it('binds the LevelPlay SDK to the server unit and only trusts server verification', async () => {
    state.lp = true;
    const base = { sessionId: session, status: 'ISSUED', provider: 'levelplay', lpAlias: 'a'.repeat(32) };
    state.api.mockResolvedValueOnce({ ...base, allowedUnits: ['wrongUnit'] });
    await expect(startVerifiedAd('shopFreeCoins')).rejects.toThrow('尚未開放');
    expect(state.play).not.toHaveBeenCalled();
    state.api
      .mockResolvedValueOnce({ ...base, allowedUnits: ['iosReward01'] })
      .mockResolvedValueOnce({ status: 'VERIFIED' });
    await expect(startVerifiedAd('shopFreeCoins')).resolves.toBe(session);
    expect(state.play).toHaveBeenCalledWith('shopFreeCoins', session, base.lpAlias);
    expect(state.api.mock.calls.at(-1)?.[0]).toBe('/v1/ads/sessions/' + session);
  });
  it('saves the session before playback and waits for a server-reported verification', async () => {
    state.api
      .mockResolvedValueOnce({ sessionId: session, status: 'ISSUED', provider: 'admob', allowedUnits: ['1234567890'] })
      .mockResolvedValueOnce({ status: 'VERIFIED' });
    state.play.mockImplementation(async () => expect(state.store.get(key)).toBe(session));
    await expect(startVerifiedAd('shopFreeCoins')).resolves.toBe(session);
    expect(state.api.mock.calls.map(([path]) => path)).toEqual(['/v1/ads/sessions', `/v1/ads/sessions/${session}`]);
  });

  it('retries a verified session with the same claim key without opening another ad', async () => {
    state.store.set(key, session);
    state.api.mockResolvedValueOnce({ status: 'VERIFIED' }).mockResolvedValueOnce({ reward: { coins: 40 } });
    await expect(watchAndClaim('shopFreeCoins', { recoverOnly: true })).resolves.toMatchObject({
      reward: { coins: 40 },
    });
    expect(state.api).toHaveBeenLastCalledWith(`/v1/ads/sessions/${session}/claim`, {
      method: 'POST',
      idempotencyKey: session,
    });
    expect(state.store.size).toBe(0);
    expect(state.play).not.toHaveBeenCalled();
  });

  it('waits for an issued session and never starts a new ad from the recovery-only action', async () => {
    state.store.set(key, session);
    state.api.mockResolvedValueOnce({ status: 'ISSUED' }).mockResolvedValueOnce({ status: 'EXPIRED' });
    await expect(watchAndClaim('shopFreeCoins', { recoverOnly: true })).rejects.toThrow('還在驗證');
    expect(state.store.get(key)).toBe(session);
    await expect(watchAndClaim('shopFreeCoins', { recoverOnly: true })).rejects.toThrow('已過期');
    expect(state.store.size).toBe(0);
    expect(state.api.mock.calls.map(([path]) => path)).toEqual(Array(2).fill(`/v1/ads/sessions/${session}`));
    expect(state.play).not.toHaveBeenCalled();
  });

  it('never recovers another account’s session', async () => {
    state.store.set(key, session);
    state.user = 'player-b';
    await expect(watchAndClaim('shopFreeCoins', { recoverOnly: true })).rejects.toThrow('已過期');
    expect(state.api).not.toHaveBeenCalled();
  });
});
