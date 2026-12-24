import { describe, expect, it } from 'vitest';
import {
  climaxTenthsAt,
  feverLevel,
  filterTopics,
  matchRulesLines,
  multiplierLabel,
  rematchLabel,
  resultStamp,
  stickerCardSummary,
  stickerGrid,
  STICKERS_PER_CELL,
  xpFraction,
} from './campus.logic';
import { FALLBACK_DISPLAY, mergeDisplayConfig, scheduleText } from './remote-config.logic';

describe('honour sticker card (ui.stickerGridPerRow, rewards.dailyChestCoins)', () => {
  it('fills only whole cells already earned, never more than the cap', () => {
    expect(stickerGrid(0, 100, 10)).toEqual({ rows: 1, perRow: 10, total: 10, filled: 0 });
    expect(stickerGrid(STICKERS_PER_CELL * 3 + 9, 100, 10).filled).toBe(3); // 39 stickers → 3 cells, no partial
    expect(stickerGrid(500, 100, 10).filled).toBe(10);
    expect(stickerGrid(-5, 100, 10).filled).toBe(0);
  });
  it('lays out rows from the configured cells per row', () => {
    expect(stickerGrid(0, 200, 5)).toEqual({ rows: 4, perRow: 5, total: 20, filled: 0 });
    // a tiny cap still shows one full row so the card never collapses
    expect(stickerGrid(0, 0, 8)).toEqual({ rows: 1, perRow: 8, total: 8, filled: 0 });
  });
});

describe('honour card summary', () => {
  it('clamps milestones past the daily cap and says when the cap is reached', () => {
    expect(stickerCardSummary(120, 300, 2, 3)).toBe('120/300 · 里程碑 2/3');
    expect(stickerCardSummary(300, 300, 4, 3)).toBe('300/300 · 今日已達上限');
    expect(stickerCardSummary(150, 300, 5, 3)).toBe('150/300 · 今日已達上限');
  });
});

describe('report card stamp', () => {
  it('uses real stars for topic runs', () => {
    expect(resultStamp({ isTopic: true, stars: 3 })).toBe('無懈可擊');
    expect(resultStamp({ isTopic: true, stars: 2 })).toBe('表現亮眼');
    expect(resultStamp({ isTopic: true, stars: 1 })).toBe('穩穩過關');
    expect(resultStamp({ isTopic: true, stars: 0 })).toBe('再接再厲');
    expect(resultStamp({ isTopic: true, stars: null })).toBe('再接再厲');
  });
  it('uses cleared levels for classic runs, never a made-up grade', () => {
    expect(resultStamp({ isTopic: false, levelsCleared: 4 })).toBe('過 4 關');
    expect(resultStamp({ isTopic: false, levelsCleared: 0 })).toBe('完賽');
    expect(resultStamp({ isTopic: false })).toBe('完賽');
  });
});

describe('fever and multiplier display', () => {
  it('maps the server streak onto presentation.feverTiers', () => {
    const tiers = FALLBACK_DISPLAY.presentation.feverTiers; // [3, 5]
    expect([0, 2, 3, 4, 5, 9].map((s) => feverLevel(s, tiers))).toEqual([0, 0, 1, 1, 2, 2]);
  });
  it('labels only real multipliers', () => {
    expect(multiplierLabel(10)).toBeNull();
    expect(multiplierLabel(null)).toBeNull();
    expect(multiplierLabel(15)).toBe('×1.5');
    expect(multiplierLabel(20)).toBe('×2');
  });
  it('reads the climax table from the end of the match', () => {
    const climax = [15, 20]; // second-to-last ×1.5, last ×2
    expect([0, 7, 8, 9].map((i) => climaxTenthsAt(climax, 10, i))).toEqual([10, 10, 15, 20]);
    expect(climaxTenthsAt([], 10, 9)).toBe(10);
  });
});

describe('play again (§19.5)', () => {
  it('always shows the real cost and the balance left', () => {
    expect(rematchLabel('靈感', 1, 4)).toBe('再來一局（靈感 ×1，現有 4）');
    expect(rematchLabel('靈感', 2, null)).toBe('再來一局（靈感 ×2）');
  });
});

describe('topic search', () => {
  const topics = [
    { name: '台灣地理', description: '縣市與山川', category: 'geography', tags: ['Taiwan'] },
    { name: '太空探索', description: '行星與火箭', category: 'science', tags: ['NASA'] },
    { name: '世界地理', category: 'geography' },
  ];
  it('matches name, description and tags case-insensitively', () => {
    expect(filterTopics(topics, '地理', null).map((t) => t.name)).toEqual(['台灣地理', '世界地理']);
    expect(filterTopics(topics, 'nasa', null).map((t) => t.name)).toEqual(['太空探索']);
    expect(filterTopics(topics, '火箭', null).map((t) => t.name)).toEqual(['太空探索']);
    expect(filterTopics(topics, '  ', null)).toHaveLength(3);
  });
  it('combines the category chip with the query', () => {
    expect(filterTopics(topics, '', 'science').map((t) => t.name)).toEqual(['太空探索']);
    expect(filterTopics(topics, '台灣', 'science')).toEqual([]);
  });
});

describe('xp bar', () => {
  it('is the server projection, clamped to 0–1', () => {
    expect(xpFraction(50, 200)).toBe(0.25);
    expect(xpFraction(250, 200)).toBe(1);
    expect(xpFraction(10, 0)).toBe(0);
    expect(xpFraction(0, null)).toBe(1); // max level
  });
});

describe('fixed match rules sheet', () => {
  it('states base score, time, speed bonus, climax and the tie rule', () => {
    const lines = matchRulesLines({
      questionCount: 10,
      baseScore: 100,
      answerTimeMs: 10_000,
      speedEnabled: true,
      speedThresholdsMs: [2_000, 4_000, 6_500],
      speedBonuses: [30, 20, 0],
      climax: [15, 20],
    });
    expect(lines[0]).toBe('共 10 題，每題 10 秒；答對 100 分，答錯或超時 0 分。');
    expect(lines[1]).toBe('速度加分（以伺服器收到答案的時間計）：2 秒內 +30、4 秒內 +20。');
    expect(lines[2]).toBe('決勝題倍率：第 9 題 ×1.5、第 10 題 ×2。');
    expect(lines.at(-1)).toBe('同分為和局，不以毫秒分勝負。');
  });
  it('says plainly when speed does not count', () => {
    const lines = matchRulesLines({
      questionCount: 5,
      baseScore: 100,
      answerTimeMs: 6_400,
      speedEnabled: false,
      climax: [],
    });
    expect(lines[0]).toContain('每題 6.4 秒');
    expect(lines).toContain('本局不計速度分。');
    expect(lines.join('')).not.toContain('倍率');
  });
});

describe('ranked opening hours (ranked.schedule)', () => {
  it('falls back to the v1.5 defaults', () => {
    const d = mergeDisplayConfig(undefined);
    expect(scheduleText(d.rankedSchedule.MULTIPLE_CHOICE)).toBe('全天開放');
    expect(scheduleText(d.rankedSchedule.TEXT_ENTRY)).toBe('每日 20:00–23:00（台灣時間）');
  });
  it('applies a well-formed published schedule and rejects a malformed one', () => {
    const d = mergeDisplayConfig({
      ranked: {
        schedule: {
          MULTIPLE_CHOICE: { alwaysOpen: false, windows: [] },
          TEXT_ENTRY: { alwaysOpen: false, windows: [{ start: '25:00', end: '23:00' }] },
        },
      },
    });
    expect(scheduleText(d.rankedSchedule.MULTIPLE_CHOICE)).toBe('暫停開放');
    expect(d.rankedSchedule.TEXT_ENTRY).toEqual(FALLBACK_DISPLAY.rankedSchedule.TEXT_ENTRY);
  });
  it('ignores an out-of-range sticker grid width', () => {
    expect(mergeDisplayConfig({ ui: { stickerGridPerRow: 4 } }).ui.stickerGridPerRow).toBe(10);
    expect(mergeDisplayConfig({ ui: { stickerGridPerRow: 12.5 } }).ui.stickerGridPerRow).toBe(10);
    expect(mergeDisplayConfig({ ui: { stickerGridPerRow: 12 } }).ui.stickerGridPerRow).toBe(12);
  });
});

it('honours both switches for friend rooms while retaining legacy support', () => {
  expect(mergeDisplayConfig({}).roomsEnabled).toBe(true);
  expect(mergeDisplayConfig({ flags: { rooms: false } }).roomsEnabled).toBe(false);
  expect(mergeDisplayConfig({ modeEnabled: { ROOM: false } }).roomsEnabled).toBe(false);
});
