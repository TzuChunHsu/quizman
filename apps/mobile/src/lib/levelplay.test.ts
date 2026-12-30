import { afterEach, expect, it, vi } from 'vitest';
import type { LevelPlayRewardedAdListener } from 'unity-levelplay-mediation';
import { showLevelPlay } from './levelplay';
const mock = vi.hoisted(() => ({ calls: [] as string[], noFill: false, show: vi.fn(), remove: vi.fn() }));
vi.mock('unity-levelplay-mediation', () => ({
  LevelPlayPrivacySettings: {
    setGDPRConsent: (v: boolean) => mock.calls.push('gdpr' + v),
    setCCPA: (v: boolean) => mock.calls.push('ccpa' + v),
  },
  LevelPlayInitRequest: { builder: () => ({ withUserId: (id: string) => ({ build: () => id }) }) },
  LevelPlay: {
    init: async (id: string, l: { onInitSuccess: () => void }) => {
      mock.calls.push('init' + id);
      l.onInitSuccess();
    },
    setDynamicUserId: async (id: string) => {
      mock.calls.push(id);
    },
  },
  LevelPlayRewardedAd: class {
    listener!: LevelPlayRewardedAdListener;
    setListener(l: LevelPlayRewardedAdListener) {
      this.listener = l;
    }
    async loadAd() {
      if (mock.noFill) this.listener.onAdLoadFailed({} as never);
      else this.listener.onAdLoaded({} as never);
    }
    async showAd(p: string) {
      mock.show(p);
      this.listener.onAdClosed?.({} as never);
      this.listener.onAdRewarded({} as never, {} as never);
    }
    async remove() {
      mock.remove();
    }
  },
}));
const network = { appKey: 'appkey', unit: 'rewardunit' };
const session = '11223344-5566-7788-9900-112233445566';
const alias = 'a'.repeat(32);
afterEach(() => {
  mock.noFill = false;
  vi.clearAllMocks();
});
it('sets privacy before init and uses one dynamic session per display even when close comes first', async () => {
  await showLevelPlay(network, 'shopDailyGems', session, alias);
  expect(mock.calls).toEqual(['gdprfalse', 'ccpatrue', 'init' + alias, session.replaceAll('-', '')]);
  expect(mock.show).toHaveBeenCalledWith('shopDailyGems');
  expect(mock.remove).toHaveBeenCalledOnce();
  await expect(showLevelPlay(network, 'shopDailyGems', session, 'b'.repeat(32))).rejects.toThrow('帳號已切換');
});
it('releases an unfilled ad and lets the caller clear the pending record', async () => {
  mock.noFill = true;
  await expect(showLevelPlay(network, 'reviveClassic', session, alias)).rejects.toMatchObject({
    name: 'RewardedAdIncomplete',
  });
  expect(mock.show).not.toHaveBeenCalled();
  expect(mock.remove).toHaveBeenCalledOnce();
});
