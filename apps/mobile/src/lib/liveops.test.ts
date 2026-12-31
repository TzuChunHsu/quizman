import { describe, expect, it } from 'vitest';
import {
  clubReady,
  nextRewardRefresh,
  unitFor,
  adButton,
  canPlayAd,
  nextPlaysTier,
  withClaimedTier,
  type LiveOps,
  rewardText,
  supplyDayText,
  type PlacementStatus,
} from './liveops.logic';

const names = { coins: '柯基幣', gems: '汪鑽', credits: '靈感' };
const base: PlacementStatus = {
  placement: 'sparksRecharge',
  available: true,
  reason: 'OK',
  usedToday: 1,
  perDay: 5,
  nextAvailableAt: null,
  reward: { credits: 2 },
};
const now = Date.parse('2026-12-12T12:00:00Z');

describe('rewarded ads on the client', () => {
  it('never plays an ad without a provider, and plays mock only in a dev build', () => {
    expect(canPlayAd('none', true)).toBe(false);
    expect(canPlayAd('mock', false)).toBe(false);
    expect(canPlayAd('mock', true)).toBe(true);
    expect(canPlayAd('admob', true)).toBe(false);
  });

  it('labels the reward with the new names', () => {
    expect(rewardText(base, names)).toBe('+2 靈感');
    expect(rewardText({ ...base, reward: { coinsMultiplier: 2, maxBonus: 150 } }, names)).toBe(
      '柯基幣 ×2（最多 +150）',
    );
  });

  it('shows the ad button only when the build can play it', () => {
    expect(adButton(base, names, { canPlay: true, now }).kind).toBe('ad');
    expect(adButton(base, names, { canPlay: false, now })).toMatchObject({ kind: 'none' });
    expect(adButton({ ...base, reason: 'NO_PROVIDER', available: false }, names, { canPlay: true, now }).kind).toBe(
      'none',
    );
  });

  it('ignores obsolete availability data and explains closed states', () => {
    const old = { ...base, ticketAvailable: true };
    expect(adButton(old, names, { canPlay: false, now }).kind).toBe('none');
    expect(adButton(old, names, { canPlay: true, now }).kind).toBe('ad');
    expect(adButton({ ...base, reason: 'DAILY_LIMIT' }, names, { canPlay: true, now }).caption).toContain('用完');
    expect(
      adButton({ ...base, reason: 'COOLDOWN', nextAvailableAt: '2026-12-12T12:30:00Z' }, names, { canPlay: true, now })
        .caption,
    ).toBe('30 分鐘後可以再領');
    expect(adButton({ ...base, reason: 'GUEST' }, names, { canPlay: true, now }).caption).toContain('綁定');
    expect(adButton(undefined, names, { canPlay: true, now }).kind).toBe('none');
  });

  it('describes supply days and the next daily-plays tier', () => {
    expect(supplyDayText({ coins: 30, credits: 2 }, names)).toBe('30 柯基幣 + 2 靈感');
    const tiers = [
      { plays: 1, coins: 20, reached: true, claimed: true },
      { plays: 3, coins: 40, reached: true, claimed: false },
      { plays: 5, credits: 3, reached: false, claimed: false },
    ];
    expect(nextPlaysTier({ plays: 3, tiers })?.plays).toBe(3);
    expect(nextPlaysTier({ plays: 3, tiers: tiers.map((t) => ({ ...t, claimed: t.reached })) })?.plays).toBe(5);
    expect(nextPlaysTier(null)).toBeNull();
  });
});

it('requires a unique placement on the configured publisher', () => {
  const pub = 'ca-app-pub-1234567890123456';
  const unit = pub + '/1234567890';
  const raw = JSON.stringify({ shopFreeCoins: unit });
  expect(unitFor(pub, raw, 'shopFreeCoins')).toBe(unit);
  expect(unitFor(pub, raw, 'shopDailyGems')).toBeNull();
  expect(unitFor(pub, 'bad', 'shopFreeCoins')).toBeNull();
  expect(unitFor(null, raw, 'shopFreeCoins')).toBeNull();
  expect(unitFor(pub, JSON.stringify({ shopFreeCoins: unit, shopDailyGems: unit }), 'shopFreeCoins')).toBeNull();
  expect(canPlayAd('admob', false, unit)).toBe(true);
  expect(canPlayAd('none', false, unit)).toBe(false);
});

it('shows unclaimed club benefits independent of missions and store availability', () => {
  const pass = {
    active: true as const,
    dailyGems: 30,
    dailyCoins: 100,
    dailyClaimed: false,
    endsAt: '2027-01-01T00:00:00Z',
    daysLeft: 10,
    sparksCapBonus: 5,
    badge: true,
  };
  expect(clubReady(pass)).toBe(true);
  expect(clubReady({ ...pass, dailyGems: 0 })).toBe(true);
  expect(clubReady({ ...pass, dailyGems: 0, dailyCoins: 0 })).toBe(false);
  expect(clubReady({ ...pass, dailyClaimed: true })).toBe(false);
  expect(clubReady({ active: false })).toBe(false);
  expect(clubReady(null)).toBe(false);
});
it('refreshes at Taipei midnight or the earlier pass boundary', () => {
  const reset = Date.parse('2026-12-26T16:00:00Z');
  expect(nextRewardRefresh(reset - 1000)).toBe(reset);
  expect(nextRewardRefresh(reset)).toBe(reset + 86400000);
  expect(nextRewardRefresh(reset - 1000, new Date(reset - 500).toISOString())).toBe(reset - 500);
});

it('an opened 今日寶箱 gives way to the next one at once', () => {
  const live = {
    dailyPlays: {
      plays: 3,
      tiers: [
        { plays: 1, coins: 20, reached: true, claimed: true },
        { plays: 3, credits: 1, reached: true, claimed: false },
        { plays: 5, coins: 60, reached: false, claimed: false },
      ],
    },
  } as unknown as LiveOps;
  expect(nextPlaysTier(withClaimedTier(live, 3).dailyPlays)?.plays).toBe(5);
  expect(nextPlaysTier(live.dailyPlays)?.plays).toBe(3);
});
