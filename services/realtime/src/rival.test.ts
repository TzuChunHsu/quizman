import type { RoomState } from './room-core';
import { DEFAULT_RIVALS, RivalRulesSchema } from '@ka/shared';
import { seededRng } from '@ka/game-engine';
import { expect, it } from 'vitest';
import { ability, drawRival, schedule } from './rival';

it('interpolates, saturates, and never gets weaker at a rating boundary', () => {
  const r = DEFAULT_RIVALS;
  expect(ability(r, 1200).normal).toBeCloseTo(65.97, 2);
  expect(ability(r, 0)).toEqual(ability(r, 600));
  expect(ability(r, 5000)).toEqual(ability(r, 2100));
  for (let x = 601; x <= 2100; x++) {
    const l = ability(r, x - 1),
      h = ability(r, x);
    expect(
      h.easy >= l.easy &&
        h.normal >= l.normal &&
        h.hard >= l.hard &&
        h.skip >= l.skip &&
        h.mc <= l.mc &&
        h.recall <= l.recall &&
        h.typing <= l.typing,
    ).toBe(true);
  }
  expect(RivalRulesSchema.safeParse({ ...r, curve: [...r.curve].reverse() }).success).toBe(false);
});
it('bounds the gap and excludes recently met profiles', () => {
  const rng = seededRng(20),
    recent: number[] = [];
  const ids = new Set<number>();
  for (let i = 0; i < 10000; i++) {
    const b = drawRival(DEFAULT_RIVALS, 1300, rng, recent);
    if (Math.abs(b.rating - 1300) > 120 || recent.includes(b.id)) throw new Error('invalid rival');
    ids.add(b.id);
    recent.unshift(b.id);
    recent.splice(20);
  }
  expect(ids.size).toBe(500);
});

function sample(seed: number, promptText: string, choice = '選項', media = false, rating = 1900) {
  const rng = seededRng(seed);
  const bot = { ...drawRival({ ...DEFAULT_RIVALS, maxGap: 0 }, rating, rng), userId: 'seat' };
  const q = {
    public: { promptText, media: media ? { url: 'image' } : null, options: Array(4).fill({ text: choice }) },
    key: { answerMode: 'MULTIPLE_CHOICE', correctOptionId: 'a', optionIds: ['a', 'b', 'c', 'd'] },
    difficulty: 'NORMAL',
  };
  const room = {
    phase: 'QUESTION',
    qIndex: 0,
    qOpenedAt: 1000,
    players: { seat: { answers: {}, streak: 0, answered: 0 } },
    plan: { questions: [q] },
  } as unknown as RoomState;
  const move = schedule(room, bot, 1000, rng)!;
  return { room, bot, move, elapsed: move.at - 1000 };
}

it('charges for reading every option and checking negative wording even on very long prompts', () => {
  for (let seed = 0; seed < 50; seed++) {
    const plain = sample(seed, '以下何者正確？').elapsed;
    expect(sample(seed, '以下何者正確？', '選項', true).elapsed).toBeGreaterThan(plain + 680);
    expect(sample(seed, '以下何者錯誤？').elapsed).toBeGreaterThan(plain + 400);
    expect(sample(seed, '以下何者正確？', '比對四個較長的答案').elapsed).toBeGreaterThan(plain + 850);
    expect(sample(seed, '文'.repeat(170)).elapsed).toBeGreaterThan(sample(seed, '文'.repeat(160)).elapsed + 450);
  }
});
it('allows natural timeouts, preserves the original decision and keeps fast readers above the scan time', () => {
  const samples = new Set<number>();
  for (let seed = 0; seed < 100; seed++) {
    const { room, bot, move, elapsed } = sample(seed, '圖'.repeat(40), '選項', true, 2100);
    expect(elapsed).toBeGreaterThan(4000);
    samples.add(elapsed);
    room.qDeadline = 1100;
    expect(schedule(room, { ...bot, move }, 1090, seededRng('retry'))).toBe(move);
    expect(move.at).toBeGreaterThan(room.qDeadline);
  }
  expect(samples.size).toBeGreaterThan(80);
});
