import { describe, expect, it } from 'vitest';
import {
  EXPERIENCE_OFF,
  acceptGain,
  endsInText,
  feedbackMotion,
  nearCompletion,
  outfitChanges,
  parseExperience,
  rankProgressText,
  rotationShelves,
  settlementHighlights,
  shareText,
  shouldShowSupplyPopup,
  supplyPopupKey,
  tryOnOutfit,
  unownedTried,
  type AchievementView,
  type Wardrobe,
} from './experience';

const on = parseExperience({
  today: '2026-12-17',
  wardrobe: { enabled: true, slots: ['AVATAR', 'FRAME'], presetLimit: 3 },
  feedback: { intensity: 'STANDARD', durationMs: 900, sound: true },
  achievements: { nearCompletionLimit: 3, nearMinPct: 60, milestoneIds: [] },
  rankedProgress: true,
  shareCard: { fields: ['nickname', 'level', 'rank'], templates: ['classic'] },
  supplyPopup: { maxPerDay: 1, deferToAnnouncements: true },
});

describe('parseExperience', () => {
  it('turns everything off for an older API', () => {
    expect(parseExperience(undefined)).toEqual(EXPERIENCE_OFF);
    expect(parseExperience('x')).toEqual(EXPERIENCE_OFF);
  });
  it('clamps the feedback duration into 350–650 ms', () => {
    expect(on.feedback.durationMs).toBe(650);
    expect(parseExperience({ feedback: { durationMs: 10 } }).feedback.durationMs).toBe(350);
  });
});

describe('nearCompletion (§14)', () => {
  const a = (id: string, value: number, target: number, extra: Partial<AchievementView> = {}): AchievementView => ({
    id,
    title: id,
    hidden: false,
    state: 'IN_PROGRESS',
    progress: { value, target },
    ...extra,
  });
  it('offers at most three, closest first, never hidden, finished or untouched ones', () => {
    const list = [
      a('a', 9, 10),
      a('b', 7, 10),
      a('c', 8, 10),
      a('d', 6, 10),
      a('hidden', 99, 100, { hidden: true }),
      a('zero', 0, 10),
      a('low', 3, 10),
      a('done', 10, 10, { state: 'UNLOCKED' }),
    ];
    expect(nearCompletion(list, on.achievements).map((x) => x.id)).toEqual(['a', 'c', 'b']);
  });
});

describe('supply popup (§7)', () => {
  const base = {
    settings: on,
    supply: { claimedToday: false, nextDay: 3 },
    shownToday: 0,
    announcementOpen: false,
    isGuest: false,
  };
  it('shows once per day while today is unclaimed', () => {
    expect(shouldShowSupplyPopup(base)).toBe(true);
    expect(shouldShowSupplyPopup({ ...base, shownToday: 1 })).toBe(false);
    expect(shouldShowSupplyPopup({ ...base, supply: { claimedToday: true, nextDay: 3 } })).toBe(false);
  });
  it('waits for announcements, skips guests and older APIs', () => {
    expect(shouldShowSupplyPopup({ ...base, announcementOpen: true })).toBe(false);
    expect(shouldShowSupplyPopup({ ...base, isGuest: true })).toBe(false);
    expect(shouldShowSupplyPopup({ ...base, settings: EXPERIENCE_OFF })).toBe(false);
  });
  it('keys the count by player and server day', () => {
    expect(supplyPopupKey('u1', '2026-12-17')).not.toBe(supplyPopupKey('u2', '2026-12-17'));
  });
});

describe('HUD feedback (§13)', () => {
  const e = { txId: 't1', userId: 'u1', kind: 'coins' as const, amount: 50 };
  it('accepts a gain once for the signed-in player only', () => {
    expect(acceptGain(new Set(), 'u1', e)).toBe(true);
    expect(acceptGain(new Set(['u1:t1']), 'u1', e)).toBe(false);
    expect(acceptGain(new Set(), 'u2', e)).toBe(false);
    expect(acceptGain(new Set(), 'u1', { ...e, amount: 0 })).toBe(false);
  });
  it('respects reduced motion and the off switch', () => {
    expect(feedbackMotion(on.feedback, true)).toEqual({ show: true, animate: false, durationMs: 650 });
    expect(feedbackMotion(EXPERIENCE_OFF.feedback, false).show).toBe(false);
  });
});

describe('wardrobe try-on (§10–§11)', () => {
  const w: Wardrobe = {
    slots: ['AVATAR', 'FRAME'],
    items: [
      {
        itemId: 'av1',
        type: 'AVATAR',
        name: '柯基',
        rarity: 'common',
        assetId: 'a',
        owned: true,
        isDefault: true,
        price: null,
        currency: null,
      },
      {
        itemId: 'av2',
        type: 'AVATAR',
        name: '貓',
        rarity: 'rare',
        assetId: 'b',
        owned: true,
        isDefault: false,
        price: 100,
        currency: 'coins',
      },
      {
        itemId: 'fr9',
        type: 'FRAME',
        name: '金框',
        rarity: 'epic',
        assetId: 'c',
        owned: false,
        isDefault: false,
        price: 50,
        currency: 'gems',
      },
    ],
    equipped: { AVATAR: 'av1' },
    collection: { byType: [], sets: [] },
    presets: [],
    presetLimit: 3,
  };
  it('previews without changing what is equipped', () => {
    const trying = { AVATAR: 'av2', FRAME: 'fr9' };
    expect(tryOnOutfit(w.equipped, trying)).toEqual({ AVATAR: 'av2', FRAME: 'fr9' });
    expect(w.equipped).toEqual({ AVATAR: 'av1' });
  });
  it('only sends owned changes, and lists what still has to be bought', () => {
    const trying = { AVATAR: 'av2', FRAME: 'fr9' };
    expect(outfitChanges(w, trying)).toEqual({ AVATAR: 'av2' });
    expect(unownedTried(w, trying).map((i) => i.itemId)).toEqual(['fr9']);
    expect(outfitChanges(w, { AVATAR: 'av1' })).toEqual({});
  });
});

describe('ranked progress (§15)', () => {
  it('describes the distance to the next tier', () => {
    expect(rankProgressText({ tier: 'GOLD', nextTier: 'PLATINUM', pointsToNext: 42, progressPct: 58 })).toBe(
      '金段位，再 42 分升白金',
    );
    expect(rankProgressText({ tier: 'LEGEND', nextTier: null, pointsToNext: null, progressPct: 100 })).toContain(
      '最高',
    );
  });
  it('leads with a promotion and keeps at most three lines', () => {
    const lines = settlementHighlights(
      { tier: 'SILVER', nextTier: null, pointsToNext: null, progressPct: 0 },
      { tier: 'GOLD', nextTier: 'PLATINUM', pointsToNext: 20, progressPct: 80 },
      4,
    );
    expect(lines).toEqual(['升上金段位！', '4 連勝中', '離白金只差 20 分']);
  });
});

describe('share text (§16)', () => {
  it('uses only fields the server allows and the player picked', () => {
    const text = shareText(on.shareCard, { nickname: '阿柯', level: 12, rank: '金', achievements: 5 }, [
      'nickname',
      'level',
      'achievements',
    ]);
    expect(text).toContain('阿柯');
    expect(text).toContain('等級 12');
    expect(text).not.toContain('成就');
    expect(text).not.toContain('排位');
    expect(shareText(null, { nickname: 'x', level: 1 }, ['nickname'])).toBe('');
  });
});

describe('rotating shop (§8)', () => {
  it('builds shelves from ids the catalog has and drops empty ones', () => {
    const shelves = rotationShelves(
      { enabled: true, featured: ['a'], weekly: ['missing'], daily: ['b'], dailyEndsAt: '2026-12-17T16:00:00Z' },
      [{ itemId: 'a' }, { itemId: 'b' }],
    );
    expect(shelves.map((s) => s.key)).toEqual(['featured', 'daily']);
    expect(rotationShelves({ enabled: false }, [{ itemId: 'a' }])).toEqual([]);
  });
  it('counts down from the real period end', () => {
    const now = Date.parse('2026-12-17T10:00:00Z');
    expect(endsInText('2026-12-17T16:00:00Z', now)).toBe('還有 6 小時');
    expect(endsInText('2026-12-17T09:00:00Z', now)).toBe('');
  });
});
