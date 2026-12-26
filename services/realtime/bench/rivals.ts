/** Offline calibration only. From repo root: pnpm --filter @ka/shared exec node --import tsx ../../services/realtime/bench/rivals.ts */
import { scoreQuestion, seededRng } from '@ka/game-engine';
import { DEFAULT_CONFIG, DEFAULT_RIVALS, rankedScoringRules } from '@ka/shared';
import { drawRival, schedule } from '../src/rival';
import type { RoomState } from '../src/room-core';

const rng = seededRng('equal-seats-v1');
const rules = rankedScoringRules(DEFAULT_CONFIG, 'MULTIPLE_CHOICE');
const config = { ...DEFAULT_RIVALS, maxGap: 0 };
const questions = Array.from({ length: 10 }, (_, i) => ({
  index: i,
  category: 'sample-' + i,
  difficulty: i < 4 ? 'EASY' : i < 8 ? 'NORMAL' : 'HARD',
  public: { promptText: '下面四個選項之中，哪一個最符合題意？', options: Array(4).fill({ text: '測試選項' }) },
  key: { answerMode: 'MULTIPLE_CHOICE', correctOptionId: 'a', optionIds: ['a', 'b', 'c', 'd'] },
}));
const me = { streak: 0, answered: 0, answers: {} };
const state = {
  phase: 'QUESTION',
  qOpenedAt: 0,
  qIndex: 0,
  players: { seat: me },
  plan: { questions },
} as unknown as RoomState;
for (const rating of [700, 900, 1000, 1100, 1200, 1300, 1400, 1500, 1700, 1900]) {
  const n = 100000;
  let wins = 0,
    draws = 0,
    right = 0,
    ms = 0;
  function score() {
    const b = { ...drawRival(config, rating, rng), userId: 'seat' };
    let total = 0;
    me.streak = 0;
    for (let i = 0; i < 10; i++) {
      me.answered = i;
      state.qIndex = i;
      const m = schedule(state, b, 0, rng)!;
      const points = scoreQuestion(
        rules,
        i,
        { kind: 'OPTION', correct: m.value === 'a', elapsedMs: m.at, limitMs: rules.answerTimeMs },
        me.streak,
      );
      total += points.total;
      me.streak = points.streak;
      if (points.correct) right++;
      ms += Math.min(m.at, rules.answerTimeMs);
    }
    return total;
  }
  for (let m = 0; m < n; m++) {
    const a = score(),
      b = score();
    if (a > b) wins++;
    if (a === b) draws++;
  }
  const halfDrawPct = ((wins + draws / 2) * 100) / n;
  console.log({
    rating,
    n,
    wins,
    draws,
    halfDrawPct,
    accuracyPct: (right * 100) / (20 * n),
    meanMs: Math.round(ms / (20 * n)),
  });
  if (Math.abs(50 - halfDrawPct) > 1) throw new Error('Symmetry check failed');
}
