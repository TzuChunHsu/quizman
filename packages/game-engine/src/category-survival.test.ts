import { describe, expect, it } from 'vitest';
import { buildCategoryIndex, type CategoryBank } from './category-bank';
import {
  cancelCs,
  createCsState,
  currentPlayerId,
  leaveCs,
  passCs,
  publicCsView,
  startCs,
  submitCs,
  tickCs,
  validateCsSettings,
  type CsSettings,
  type CsState,
} from './category-survival';
import { seededRng } from './rng';

const names = [
  '蘋果',
  '香蕉',
  '芭樂',
  '芒果',
  '鳳梨',
  '西瓜',
  '葡萄',
  '草莓',
  '柳橙',
  '木瓜',
  '荔枝',
  '龍眼',
  '蓮霧',
  '楊桃',
  '火龍果',
  '奇異果',
  '桃子',
  '梨子',
  '柿子',
  '柚子',
];
const bank: CategoryBank = {
  schemaVersion: 1,
  id: 'fruits',
  nameZhTW: '水果',
  nameEn: 'Fruits',
  boundaryZhTW: 'test',
  difficulty: 'EASY',
  ageRating: 'ALL',
  coverAssetId: null,
  iconAssetId: null,
  profile: 'default-v1',
  closedSet: null,
  volatile: false,
  sources: [{ text: 'test' }],
  license: 'test',
  origin: 'HUMAN',
  isTestData: true,
  review: { status: 'APPROVED', reviewer: 'tester', reviewedAt: '2026-12-12' },
  publishStatus: 'DRAFT',
  enabled: false,
  version: 3,
  answers: names.map((n, i) => ({
    id: `fruits.${String(i).padStart(4, '0')}`,
    canonical: n,
    aliases: i === 4 ? ['菠蘿'] : [],
  })),
  confusables: [],
  banned: [],
};
const index = buildCategoryIndex(bank);
const settings = (o: Partial<CsSettings> = {}): CsSettings => ({
  categoryId: 'fruits',
  outcome: 'LAST_SURVIVOR',
  maxPlayers: 4,
  turnSeconds: 15,
  allowSpectators: true,
  ...o,
});

function started(players = ['a', 'b', 'c'], o: Partial<CsSettings> = {}): CsState {
  const s = startCs(createCsState(settings(o)), players, index, 0, seededRng('order')).state;
  return tickCs(s, 3000).state;
}

describe('settings', () => {
  it('accepts valid settings and rejects bad ones', () => {
    expect(validateCsSettings(settings())).toEqual([]);
    expect(validateCsSettings(settings({ turnSeconds: 12 as never, maxPlayers: 9, categoryId: 'Bad!' }))).toHaveLength(
      3,
    );
  });
});

describe('category survival flow', () => {
  it('reveals the category, then gives the first player a full timer', () => {
    const s0 = startCs(createCsState(settings()), ['a', 'b', 'c'], index, 0, seededRng('order'));
    expect(s0.events[0]).toMatchObject({ type: 'category_reveal', categoryId: 'fruits' });
    expect(tickCs(s0.state, 2999).events).toEqual([]);
    const s1 = tickCs(s0.state, 3000);
    expect(s1.state.phase).toBe('TURN');
    expect(s1.state.turnDeadline).toBe(18000);
    expect(currentPlayerId(s1.state)).toBe(s0.state.order[0]);
  });

  it('a valid answer passes the turn with a fresh timer; an invalid one keeps the timer running', () => {
    let s = started();
    const [p1, p2] = s.order;
    const bad = submitCs(s, p1!, '番茄', index, 5000);
    expect(bad.events[0]).toMatchObject({ type: 'rejected', result: 'INVALID' });
    expect(bad.state.turnDeadline).toBe(18000);
    s = submitCs(bad.state, p1!, '蘋果', index, 6000).state;
    expect(currentPlayerId(s)).toBe(p2);
    expect(s.turnDeadline).toBe(21000);
  });

  it('synonyms of a used answer are duplicates, and only the current player may answer', () => {
    let s = started();
    const [p1, p2] = s.order;
    s = submitCs(s, p1!, '鳳梨', index, 4000).state;
    expect(submitCs(s, p1!, '香蕉', index, 4500).refused).toBe('NOT_YOUR_TURN');
    const dup = submitCs(s, p2!, '菠蘿', index, 5000);
    expect(dup.events[0]).toMatchObject({ type: 'rejected', result: 'DUPLICATE', canonical: '鳳梨' });
  });

  it('rate-limits rapid and repeated wrong submissions without eliminating', () => {
    let s = started();
    const p1 = s.order[0]!;
    s = submitCs(s, p1, 'x', index, 4000).state;
    expect(submitCs(s, p1, 'y', index, 4100).refused).toBe('TOO_FAST');
    for (let i = 1; i < 12; i++) s = submitCs(s, p1, `x${i}`, index, 4000 + i * 300).state;
    expect(submitCs(s, p1, '蘋果', index, 9000).refused).toBe('TOO_MANY_ATTEMPTS');
    expect(s.players.every((p) => p.alive)).toBe(true);
  });

  it('timeout eliminates; the next turn starts from the deadline even if the tick is late', () => {
    let s = started();
    const [p1, p2] = s.order;
    const step = tickCs(s, 19500);
    expect(step.events[0]).toEqual({ type: 'eliminated', playerId: p1, reason: 'TIMEOUT' });
    s = step.state;
    expect(currentPlayerId(s)).toBe(p2);
    expect(s.turnDeadline).toBe(18000 + 15000);
    // A submission after the deadline is treated as a timeout, not judged.
    const late = submitCs(s, p2!, '蘋果', index, 33000);
    expect(late.events[0]).toMatchObject({ type: 'eliminated', playerId: p2, reason: 'TIMEOUT' });
  });

  it('LAST_SURVIVOR enters a final duel at two players and settles with placements', () => {
    let s = started(['a', 'b', 'c']);
    const [p1, p2, p3] = s.order;
    const pass = passCs(s, p1!, 4000);
    expect(pass.events.map((e) => e.type)).toEqual(['eliminated', 'final_duel', 'turn']);
    s = pass.state;
    expect(s.finalDuel).toBe(true);
    s = submitCs(s, p2!, '蘋果', index, 5000).state;
    const end = passCs(s, p3!, 6000);
    const settled = end.events.find((e) => e.type === 'settled');
    expect(settled).toMatchObject({
      reason: 'LAST_SURVIVOR',
      placements: [
        { playerId: p2, rank: 1, won: true, accepted: 1 },
        { playerId: p3, rank: 2, won: false },
        { playerId: p1, rank: 3, won: false },
      ],
    });
  });

  it('FIRST_OUT ends at the first elimination and everyone else wins', () => {
    const s = started(['a', 'b', 'c'], { outcome: 'FIRST_OUT' });
    const end = tickCs(s, 18000);
    expect(end.state.phase).toBe('SETTLED');
    const placements = publicCsView(end.state).placements!;
    expect(placements.filter((p) => p.won)).toHaveLength(2);
    expect(placements.find((p) => p.playerId === s.order[0])).toMatchObject({ rank: 2, won: false });
  });

  it('starts two-player survival with one duel event and preserves it through a snapshot', () => {
    const start = startCs(createCsState(settings()), ['a', 'b'], index, 0, seededRng('duel'));
    const first = tickCs(start.state, 3000);
    expect(first.events.map((e) => e.type)).toEqual(['final_duel', 'turn']);
    expect(publicCsView(JSON.parse(JSON.stringify(first.state))).finalDuel).toBe(true);
    expect(tickCs(first.state, 3001).events).toEqual([]);
    expect(started(['a', 'b'], { outcome: 'FIRST_OUT' }).finalDuel).toBe(false);
  });
  it('honors the deadline when a different player leaves before the alarm runs', () => {
    const s = started(['a', 'b', 'c'], { outcome: 'FIRST_OUT' });
    const step = leaveCs(s, s.order[1]!, s.turnDeadline);
    expect(step.events[0]).toMatchObject({ type: 'eliminated', playerId: s.order[0], reason: 'TIMEOUT' });
    expect(publicCsView(step.state).placements?.find((p) => p.playerId === s.order[1])?.won).toBe(true);
    expect(leaveCs(step.state, s.order[1]!, s.turnDeadline + 1).events).toEqual([]);
  });
  it('refuses duplicate seats and invalid settings at the authoritative start', () => {
    expect(() => started(['a', 'a', 'b'])).toThrow(/player IDs/);
    expect(() => started(['a', 'b'], { turnSeconds: 0 as never })).toThrow(/turnSeconds/);
    expect(() => started(['a', 'b'], { categoryId: 'wrong' })).toThrow(/index/);
  });
  it('leaving on your turn eliminates you and passes the turn', () => {
    let s = started(['a', 'b', 'c', 'd']);
    const [p1, p2] = s.order;
    s = leaveCs(s, p1!, 5000).state;
    expect(s.players.find((p) => p.id === p1)!.eliminatedReason).toBe('LEFT');
    expect(currentPlayerId(s)).toBe(p2);
    expect(s.turnDeadline).toBe(20000);
  });

  it('leaving during the reveal moves the first turn to the next player', () => {
    const s0 = startCs(createCsState(settings()), ['a', 'b', 'c'], index, 0, seededRng('order')).state;
    const s1 = leaveCs(s0, s0.order[0]!, 1000).state;
    const s2 = tickCs(s1, 3000).state;
    expect(currentPlayerId(s2)).not.toBe(s0.order[0]);
  });

  it('ends as a shared win when the bank runs out', () => {
    let s = started(['a', 'b']);
    let t = 4000;
    for (const n of names) {
      s = submitCs(s, currentPlayerId(s)!, n, index, (t += 500)).state;
    }
    expect(s.phase).toBe('SETTLED');
    expect(s.settledReason).toBe('BANK_EXHAUSTED');
  });

  it('rejects a bank version different from the pinned one', () => {
    const s = started();
    const other = buildCategoryIndex({ ...bank, version: 4 });
    expect(() => submitCs(s, s.order[0]!, '蘋果', other, 4000)).toThrow(/version/);
  });

  it('cancel works before settling, is idempotent after', () => {
    const s = createCsState(settings());
    const c = cancelCs(s);
    expect(c.state.phase).toBe('CANCELLED');
    expect(cancelCs(c.state).events).toEqual([]);
  });

  it('the public view never carries rejected text or the bank', () => {
    let s = started();
    s = submitCs(s, s.order[0]!, '秘密字', index, 4000).state;
    const json = JSON.stringify(publicCsView(s));
    expect(json).not.toContain('秘密字');
    expect(json).not.toContain('香蕉');
    expect(json).not.toContain('lastSubmitAt');
  });

  it('is deterministic for the same seed', () => {
    expect(started().order).toEqual(started().order);
  });
});
