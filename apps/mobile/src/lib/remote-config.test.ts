import { describe, expect, it } from 'vitest';
import {
  cueChannels,
  eventText,
  isFever,
  FALLBACK_DISPLAY,
  FALLBACK_QUIZ_DUEL,
  mergeQuizDuel,
  quizDuelRuleLines,
  rankedModeLabels,
  mergeAuth,
  mergeDisplayConfig,
  queueOpenNow,
  resourceErrorText,
  resourceLabel,
} from './remote-config.logic';
import { shouldShowEmote } from './emote.logic';
import { clampTextScale, scaleFont } from './text-scale.logic';

describe('display config (resources.displayNames / ui / presentation)', () => {
  it('honors explicit audio lists, including mute, while upgrading the historical placeholder', () => {
    const assets = (soundAssetIds: string[]) =>
      mergeDisplayConfig({ presentation: { soundAssetIds } }).presentation.soundAssetIds;
    expect(assets([])).toEqual([]);
    expect(assets(['correct', 'bgm_lobby'])).toEqual(['correct', 'bgm_lobby']);
    expect(assets(['../untrusted'])).toBeUndefined();
    expect(assets(['do', 're', 'mi', 'fa', 'sol', 'neutral', 'stamp', 'chalk'])).toBeUndefined();
  });
  it('falls back to the 2026Q4 names, never the retired ones', () => {
    const d = mergeDisplayConfig(undefined);
    expect(d.resources.displayNames).toEqual({ play_credit: '靈感', coins: '柯基幣', gems: '汪鑽' });
    expect(JSON.stringify(d)).not.toMatch(/入場券|金幣|鑽石|寶箱|愛的小手|好寶寶貼紙|滿分考卷/);
  });
  it('applies server values (config effect) and ignores malformed ones', () => {
    const d = mergeDisplayConfig({
      resources: { displayNames: { play_credit: '小手手', coins: '', gems: 42 }, iconIds: { coins: 'unknown-id' } },
      ui: { answerModeLabels: { TEXT_ENTRY: '打字' }, stickerGridPerRow: 8 },
      presentation: { feverTiers: [4, 6] },
    });
    expect(d.resources.displayNames).toEqual({ play_credit: '小手手', coins: '柯基幣', gems: '汪鑽' });
    expect(resourceLabel(d, 'coins')).toBe('🪙 柯基幣'); // unknown icon id → default glyph
    expect(d.ui.answerModeLabels.TEXT_ENTRY).toBe('打字');
    expect(d.presentation.feverTiers).toEqual([4, 6]);
    expect(resourceErrorText(d, 'INSUFFICIENT_PLAY_CREDIT')).toContain('小手手');
    expect(resourceErrorText(d, 'SOMETHING_ELSE')).toBeNull();
  });
  it('checkpoint banner shows the deterministic breakdown and the capped amount', () => {
    const e = {
      type: 'CHECKPOINT',
      checkpointIndex: 0,
      breakdown: { base: 60, noDamage: 30, combo: 30, fast: 0, raw: 120 },
      awarded: 60,
    };
    const t = eventText(FALLBACK_DISPLAY, e)!;
    expect(t).toContain('基本 60');
    expect(t).toContain('無失誤 +30');
    expect(t).toContain('60 柯基幣');
    expect(t).toContain('今日上限');
    expect(t).not.toMatch(/寶箱|隨機/);
    expect(eventText(FALLBACK_DISPLAY, { type: 'LIFE_LOST' })).toBeNull();
  });
});

describe('emote mute (local only)', () => {
  const muted = new Set(['b']);
  it('hides muted opponents, all others when muteEmotes / hideOthersEffects, never your own', () => {
    expect(shouldShowEmote({}, muted, 'b', 'a')).toBe(false);
    expect(shouldShowEmote({}, muted, 'c', 'a')).toBe(true);
    expect(shouldShowEmote({ muteEmotes: true }, muted, 'c', 'a')).toBe(false);
    expect(shouldShowEmote({ hideOthersEffects: true }, muted, 'c', 'a')).toBe(false);
    expect(shouldShowEmote({ muteEmotes: true }, muted, 'a', 'a')).toBe(true);
  });
});

describe('text size', () => {
  it('clamps to the server bounds and scales fonts', () => {
    expect(clampTextScale(undefined)).toBe(1);
    expect(clampTextScale(5)).toBe(2);
    expect(clampTextScale(0.1)).toBe(0.8);
    expect(scaleFont(16, 1.3)).toBe(21);
    expect(scaleFont(16, Number.NaN)).toBe(16);
  });
});

describe('presentation config', () => {
  it('fever threshold and audio/haptic defaults follow config; player choice wins', () => {
    const d = mergeDisplayConfig({ presentation: { feverTiers: [4, 6], audioDefault: false, hapticsDefault: false } });
    expect(isFever(d, 3)).toBe(false);
    expect(isFever(d, 4)).toBe(true);
    expect(cueChannels({}, d, 'correct')).toEqual({ sound: false, haptic: false });
    expect(cueChannels({ sfx: true, haptics: true }, d, 'correct')).toEqual({ sound: true, haptic: true });
    expect(cueChannels({ sfx: true, lockSfx: false }, d, 'lock').sound).toBe(false);
  });
});

describe('friend-room options from the published config', () => {
  it('falls back to the v1.5 defaults: 2–12 players, four counts, per-mode times', () => {
    const r = mergeDisplayConfig({}).room;
    expect(r.maxPlayers).toBe(12);
    expect(r.allowedQuestionCounts).toEqual([10, 15, 20, 30]);
    expect(r.defaultTimeMs).toEqual({ MULTIPLE_CHOICE: 15_000, TEXT_ENTRY: 25_000 });
  });

  it('takes well-formed values and ignores broken ones field by field', () => {
    const r = mergeDisplayConfig({
      room: {
        maxPlayers: 6,
        allowedQuestionCounts: [20, 10],
        allowedTimesMs: { MULTIPLE_CHOICE: [20_000], TEXT_ENTRY: 'x' },
        defaultTimeMs: { MULTIPLE_CHOICE: 15_000, TEXT_ENTRY: 30_000 },
      },
    }).room;
    expect(r.maxPlayers).toBe(6);
    expect(r.allowedQuestionCounts).toEqual([10, 20]);
    expect(r.allowedTimesMs.MULTIPLE_CHOICE).toEqual([20_000]);
    // the default must be one of the allowed times, otherwise the server would refuse the room
    expect(r.defaultTimeMs.MULTIPLE_CHOICE).toBe(20_000);
    expect(r.allowedTimesMs.TEXT_ENTRY).toEqual([20_000, 25_000, 30_000, 40_000]);
    expect(r.defaultTimeMs.TEXT_ENTRY).toBe(30_000);
    expect(mergeDisplayConfig({ room: { maxPlayers: 40, allowedQuestionCounts: [] } }).room.maxPlayers).toBe(12);
  });
});

describe('ranked opening hours hint', () => {
  // 2026-12-11 is a Friday; Taipei = UTC+8
  const at = (hhmm: string) => Date.parse(`2026-12-11T${hhmm}:00+08:00`);
  it('reads the window in Taipei time, end exclusive', () => {
    const q = { alwaysOpen: false, windows: [{ start: '20:00', end: '23:00' }] };
    expect(queueOpenNow(q, at('19:59'))).toBe(false);
    expect(queueOpenNow(q, at('20:00'))).toBe(true);
    expect(queueOpenNow(q, at('22:59'))).toBe(true);
    expect(queueOpenNow(q, at('23:00'))).toBe(false);
  });
  it('handles windows past midnight, always-open and paused queues', () => {
    const late = { alwaysOpen: false, windows: [{ start: '22:00', end: '01:00' }] };
    expect(queueOpenNow(late, at('23:30'))).toBe(true);
    expect(queueOpenNow(late, at('00:30'))).toBe(true);
    expect(queueOpenNow(late, at('01:30'))).toBe(false);
    expect(queueOpenNow({ alwaysOpen: true, windows: [] }, at('04:00'))).toBe(true);
    expect(queueOpenNow({ alwaysOpen: false, windows: [] }, at('12:00'))).toBe(false);
  });
});

describe('entry cost per mode (credits.entryCost)', () => {
  it('defaults to classic/topic 1 and room/ranked 0, and follows a valid publish', () => {
    expect(mergeDisplayConfig({}).entryCost).toEqual({ CLASSIC: 1, TOPIC: 1, ROOM: 0, RANKED: 0 });
    const c = mergeDisplayConfig({ credits: { entryCost: { ROOM: 1, RANKED: -1, CLASSIC: 2.5 } } }).entryCost;
    expect(c).toEqual({ CLASSIC: 1, TOPIC: 1, ROOM: 1, RANKED: 0 });
  });
  it('reads the club pass perks, and null when the pass is off', () => {
    expect(
      mergeDisplayConfig({ clubPass: { dailyGems: 10, sparksCapBonus: 4, adFreeTicketsPerDay: 2 } }).clubPass,
    ).toEqual({
      dailyGems: 10,
      dailyCoins: 0,
      sparksCapBonus: 4,
      adFreeTicketsPerDay: 2,
    });
    expect(mergeDisplayConfig({ clubPass: null }).clubPass).toBeNull();
    expect(mergeDisplayConfig({ clubPass: { dailyGems: -1 } }).clubPass?.dailyGems).toBe(30);
  });

  it('opens the redemption entry only when the release turns flags.customRedeem on', () => {
    expect(mergeDisplayConfig(undefined).redeemEnabled).toBe(false);
    expect(mergeDisplayConfig({ flags: { customRedeem: true } }).redeemEnabled).toBe(true);
    expect(mergeDisplayConfig({ flags: { customRedeem: 'true' } }).redeemEnabled).toBe(false);
    expect(mergeDisplayConfig(undefined).redeemIosEnabled).toBe(false);
    expect(mergeDisplayConfig({ flags: { customRedeem: true, customRedeemIos: true } }).redeemIosEnabled).toBe(true);
    expect(mergeDisplayConfig({ flags: { customRedeem: true, customRedeemIos: 'true' } }).redeemIosEnabled).toBe(false);
    expect(mergeDisplayConfig(undefined).friendsEnabled).toBe(false);
    expect(mergeDisplayConfig({ flags: { friends: true, referrals: true } })).toMatchObject({
      friendsEnabled: true,
      referralsEnabled: true,
    });
    expect(mergeDisplayConfig({ flags: { friends: 1, referrals: 'yes' } })).toMatchObject({
      friendsEnabled: false,
      referralsEnabled: false,
    });
  });
});

describe('sign-in presentation (config auth, flags.accountCenter)', () => {
  it('keeps every button and the every-launch reminder when the config predates it', () => {
    const d = mergeDisplayConfig({});
    expect(d.auth).toEqual({
      providers: { apple: true, google: true, facebook: true, guest: true },
      linkReminder: { enabled: true, minHoursBetween: 0 },
    });
    expect(d.accountCenterEnabled).toBe(false);
  });

  it('reads the published buttons, reminder and Account Center flag', () => {
    const d = mergeDisplayConfig({
      flags: { accountCenter: true },
      auth: {
        providers: { apple: true, google: true, facebook: false, guest: true },
        linkReminder: { enabled: true, minHoursBetween: 24 },
      },
    });
    expect(d.auth.providers.facebook).toBe(false);
    expect(d.auth.linkReminder.minHoursBetween).toBe(24);
    expect(d.accountCenterEnabled).toBe(true);
  });

  it('never hides every way in and ignores malformed reminder values', () => {
    const a = mergeAuth({ providers: { apple: false, google: false, facebook: false, guest: false } });
    expect(a.providers).toEqual({ apple: true, google: true, facebook: true, guest: true });
    expect(mergeAuth({ linkReminder: { minHoursBetween: -3 } }).linkReminder.minHoursBetween).toBe(0);
    expect(mergeAuth({ linkReminder: { minHoursBetween: 1.5 } }).linkReminder.minHoursBetween).toBe(0);
  });
});

describe('極限攻防 display (flags.quizDuel)', () => {
  it('stays hidden when the release does not turn the flag on', () => {
    expect(mergeQuizDuel({ flags: {} })).toEqual(FALLBACK_QUIZ_DUEL);
    expect(mergeQuizDuel({ flags: { quizDuel: 'yes' }, quizDuel: { friendRooms: true } }).ranked).toBe(false);
    expect(mergeDisplayConfig({}).quizDuel.friendRooms).toBe(false);
    expect(rankedModeLabels({ MULTIPLE_CHOICE: '選擇題', TEXT_ENTRY: '打字快答' }, FALLBACK_QUIZ_DUEL).TEXT_ENTRY).toBe(
      '打字快答',
    );
  });
  it('takes the published values and renames typing ranked', () => {
    const q = mergeQuizDuel({
      flags: { quizDuel: true },
      quizDuel: { friendRooms: true, initialSeconds: 90, wrongPenaltySeconds: 3, skipPenaltySeconds: 999, legs: 2 },
    });
    expect(q).toMatchObject({ ranked: true, friendRooms: true, initialSeconds: 90, wrongPenaltySeconds: 3 });
    expect(q.skipPenaltySeconds).toBe(FALLBACK_QUIZ_DUEL.skipPenaltySeconds); // out of range: keep the default
    expect(rankedModeLabels({ MULTIPLE_CHOICE: '選擇題', TEXT_ENTRY: '打字快答' }, q).TEXT_ENTRY).toBe('極限攻防');
    expect(quizDuelRuleLines(q)[0]).toContain('看圖作答');
    expect(quizDuelRuleLines(q)[1]).toContain('90 秒');
  });
  it('says that text questions are drawn too only when the release turns them on', () => {
    const on = mergeQuizDuel({ flags: { quizDuel: true }, quizDuel: { textQuestions: true } });
    expect(quizDuelRuleLines(on)[0]).toContain('看圖或看文字');
    const odd = mergeQuizDuel({ flags: { quizDuel: true }, quizDuel: { textQuestions: 'yes' } });
    expect(odd.textQuestions).toBe(false);
  });
  it('explains image questions and the ranked topic pick', () => {
    const q = mergeQuizDuel({
      flags: { quizDuel: true },
      quizDuel: { rankedTopicPick: true, topicPickSeconds: 20, legs: 3 },
    });
    const ranked = quizDuelRuleLines(q, true);
    expect(ranked[0]).toContain('看圖作答');
    expect(ranked[1]).toContain('第三局隨機抽主題');
    // friend rooms keep the host's topics: no pick line there
    expect(quizDuelRuleLines(q).some((l) => l.includes('選一個主題'))).toBe(false);
  });
});
