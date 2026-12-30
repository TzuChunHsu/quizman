import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  store: new Map<string, string>(),
  user: 'player-a',
  lp: false,
  api: vi.fn(),
  play: vi.fn(),
  authorize: vi.fn(),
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
  lpUnit: 'iosReward01',
  get lpApp() {
    return state.lp ? 'iosApp01' : undefined;
  },
  playRewarded: state.play,
  authorizeLevelPlay: state.authorize,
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
    state.authorize.mockReset();
    state.api.mockReset();
  });

  it('never creates sessions for declined views or a changed account', async () => {
    state.lp = true;
    state.authorize.mockRejectedValueOnce(new Error('未播放廣告')).mockImplementationOnce(() => {
      state.user = 'player-b';
    });
    await expect(startVerifiedAd('shopFreeCoins')).rejects.toThrow('未播放廣告');
    await expect(startVerifiedAd('shopFreeCoins')).rejects.toThrow('帳號已切換');
    expect(state.api).not.toHaveBeenCalled();
    expect(state.play).not.toHaveBeenCalled();
  });

  it('serializes native placements and releases the reservation after failure', async () => {
    state.lp = true;
    let decline!: () => void;
    state.authorize.mockImplementationOnce(
      () =>
        new Promise<void>((_, reject) => {
          decline = () => reject(new Error('declined'));
        }),
    );
    const first = startVerifiedAd('shopFreeCoins');
    await vi.waitFor(() => expect(decline).toBeDefined());
    await expect(startVerifiedAd('shopDailyGems')).rejects.toThrow('處理中');
    decline();
    await expect(first).rejects.toThrow('declined');
    expect(state.api).not.toHaveBeenCalled();
    state.authorize.mockRejectedValueOnce(new Error('retry'));
    await expect(startVerifiedAd('shopDailyGems')).rejects.toThrow('retry');
  });

  it('does not claim a preverified response on a new view', async () => {
    state.api.mockResolvedValueOnce({ sessionId: session, provider: 'ticket', status: 'VERIFIED' });
    await expect(startVerifiedAd('shopDailyGems')).rejects.toThrow('廣告狀態異常');
    expect(state.play).not.toHaveBeenCalled();
    expect(state.api).toHaveBeenCalledTimes(1);
    expect(state.api.mock.calls[0]?.[1].body).not.toHaveProperty('useTicket');
  });

  it('bounds delayed verification reads and recovers without a second opt-in or ad', async () => {
    state.lp = true;
    vi.useFakeTimers();
    try {
      state.api
        .mockResolvedValueOnce({
          sessionId: session,
          status: 'ISSUED',
          provider: 'levelplay',
          lpAlias: 'a'.repeat(32),
          allowedUnits: ['iosReward01'],
        })
        .mockResolvedValue({ status: 'ISSUED' });
      const pending = expect(startVerifiedAd('shopFreeCoins')).rejects.toThrow('還在驗證');
      await vi.runAllTimersAsync();
      await pending;
      expect(state.api).toHaveBeenCalledTimes(5);
      expect(state.store.get(key)).toBe(session);
      state.api.mockResolvedValueOnce({ status: 'VERIFIED' });
      await expect(startVerifiedAd('shopFreeCoins', { recoverOnly: true })).resolves.toBe(session);
      expect(state.authorize).toHaveBeenCalledOnce();
      expect(state.play).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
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
    expect(state.play).toHaveBeenCalledWith('shopFreeCoins', session, base.lpAlias, 'player-a');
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
