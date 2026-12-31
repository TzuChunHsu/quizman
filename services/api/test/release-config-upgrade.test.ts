import { RANKED_MC_RULES, RANKED_TEXT_RULES } from '@ka/game-engine';
import { DEFAULT_CONFIG, publicConfig, validateConfig } from '@ka/shared';
import { describe, expect, it } from 'vitest';
import { readableReleaseConfig } from '../src/services/config-provider.js';
import { primeReleaseConfig, releaseConfig } from '../src/services/content.js';

type Loose = Record<string, any>;

/** The release that was live on 2026-12-22 lacked these keys, and the first deploy of that day rolled back on it. */
function olderRelease(): Loose {
  const c = structuredClone(DEFAULT_CONFIG) as Loose;
  delete c.rating.performance;
  delete c.xp.itemRewards;
  delete c.rewards.season;
  delete c.shop.clubPass.dailyCoins;
  delete c.flags.aiQuestionsRanked;
  delete c.cosmetics.budgets.tug_pet;
  c.rewards.rankedLoss = 21;
  c.shop.iap.provider = 'revenuecat';
  c.flags.dynamicHomeThemes = false;
  c.experience.wardrobe.slots.push('home_theme');
  return c;
}

describe('reading a release published by an earlier version', () => {
  it('is refused as it stands', () => {
    expect(() => validateConfig(olderRelease())).toThrow(/invalid configuration|retired/i);
  });

  it('takes defaults for keys it never had and keeps its own values', () => {
    const c = validateConfig(readableReleaseConfig(olderRelease()));
    expect(c.rewards.rankedLoss).toBe(21);
    expect(c.rating.performance).toEqual(DEFAULT_CONFIG.rating.performance);
    expect(c.flags.aiQuestionsRanked).toBe(DEFAULT_CONFIG.flags.aiQuestionsRanked);
    expect(c.experience.wardrobe.slots).not.toContain('home_theme');
  });

  it('offers opt-in ranked fallback for both tracks when absent and honors an explicit release shutdown', () => {
    const release = olderRelease();
    delete release.matchmaking.rivals;
    const view = () => publicConfig(validateConfig(readableReleaseConfig(release)), 'test');
    expect(view().rivals).toMatchObject({ MULTIPLE_CHOICE: true, TEXT_ENTRY: true, ranked: true });
    release.matchmaking.rivals = { enabled: false };
    expect(view().rivals).toBeUndefined();
  });

  it('reads the published club benefits without allowing the retired field in new releases', () => {
    const live = structuredClone(DEFAULT_CONFIG) as Loose;
    live.shop.clubPass.adFreeTicketsPerDay = 3;
    expect(() => validateConfig(live)).toThrow();
    const cfg = validateConfig(readableReleaseConfig(live));
    expect(publicConfig(cfg, 'test').clubPass).toEqual({ dailyGems: 30, dailyCoins: 100, sparksCapBonus: 5 });
    expect(live.shop.clubPass.adFreeTicketsPerDay).toBe(3);
  });

  it('defaults unversioned releases to launch scoring for public and room reads without rewriting them', async () => {
    const original = structuredClone(DEFAULT_CONFIG);
    original.pvp.mc = RANKED_MC_RULES as typeof original.pvp.mc;
    original.pvp.text = RANKED_TEXT_RULES as typeof original.pvp.text;
    delete original.room.finalBonusDefault;
    delete original.ranked.scoringVersion;
    const parsed = validateConfig(readableReleaseConfig(original));
    expect(parsed.pvp.mc).toEqual(DEFAULT_CONFIG.pvp.mc);
    expect(parsed.pvp.text).toEqual(DEFAULT_CONFIG.pvp.text);
    expect(parsed.ranked.scoringVersion).toBe('launch-v1');
    expect(parsed.room.finalBonusDefault).toBe(true);
    expect(publicConfig(parsed, 'test').ranked.mc).toEqual(parsed.pvp.mc);
    const sql = (async () => [{ config: original }]) as never;
    expect((await releaseConfig(sql, 'unversioned-room')).pvp).toEqual(parsed.pvp);
    expect(original.ranked.scoringVersion).toBeUndefined();
    expect(original.pvp.mc).toEqual(RANKED_MC_RULES);
    original.ranked.scoringVersion = 'fairness-v1';
    expect(validateConfig(readableReleaseConfig(original)).pvp.mc).toEqual(RANKED_MC_RULES);
  });

  it('gives the second free name to a release published before it, and keeps a later choice of one', () => {
    const before = structuredClone(DEFAULT_CONFIG) as Loose;
    before.user.freeNicknameChanges = 1;
    const later = structuredClone(before);
    delete before.rewards.tenExtraCoinsPerCorrect;
    expect(validateConfig(readableReleaseConfig(before)).user.freeNicknameChanges).toBe(2);
    expect(validateConfig(readableReleaseConfig(later)).user.freeNicknameChanges).toBe(1);
  });

  it('still refuses a wrong value', () => {
    const c = olderRelease();
    c.rewards.rankedLoss = 'many';
    expect(() => validateConfig(readableReleaseConfig(c))).toThrow(/rankedLoss/);
  });

  it('is read the same way by rooms and single-player runs, which pin their release', async () => {
    const sql = (async () => [{ config: olderRelease() }]) as never;
    expect((await releaseConfig(sql, 'older-room')).rewards.rankedLoss).toBe(21);
    expect(() => primeReleaseConfig('older-run', olderRelease())).not.toThrow();
  });
});

it('updates the original season policy on read and leaves future explicit settings intact', () => {
  const old = structuredClone(DEFAULT_CONFIG);
  delete old.ranked.scoringVersion;
  old.rating.softResetFactor = 0.4;
  old.tiers.legendMinGames = 20;
  Object.assign(old.rating.performance, {
    streak5: 4,
    streak8: 6,
    fastPoints: 3,
    accuratePoints: 3,
    closePoints: 3,
    dominantPoints: 2,
    breakerPoints: 3,
    maxBonus: 10,
  });
  const read = () => validateConfig(readableReleaseConfig(old));
  expect(read().rating).toEqual(DEFAULT_CONFIG.rating);
  expect(read().tiers.legendMinGames).toBe(30);
  old.ranked.scoringVersion = 'launch-v1';
  expect(read().rating).toEqual(old.rating);
  expect(read().tiers.legendMinGames).toBe(20);
});
