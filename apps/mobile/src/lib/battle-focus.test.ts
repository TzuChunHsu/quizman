import { describe, expect, it } from 'vitest';
import { finale, matchesAck, moment, readScoring, roundSummary, scoreRules, missedLabel } from './battle-focus.logic';
import { mergeDisplayConfig } from './remote-config.logic';
import { matchProgressSegments } from './gameplay-feedback.logic';
const mc = {
  questionCount: 10,
  answerTimeMs: 15000,
  baseScore: 1000,
  speedEnabled: true,
  speedThresholdsMs: [3000, 7000],
  speedBonuses: [200, 100, 0],
  comboThresholds: [3, 5],
  comboBonuses: [200, 500],
  climaxTenths: [15, 20],
  climaxAppliesTo: 'BASE_AND_SPEED',
};
const rules = readScoring(mc)!;
const me = { userId: 'a', correct: true, points: 2900, total: 13000, streak: 5, comboBonus: 500, speedBonus: 200 };
const rival = { userId: 'b', correct: true, points: 2000, total: 12500, streak: 1 };
describe('battle controls and recap', () => {
  it.each([10, 15, 20, 30])('labels the last two rounds at %i questions', (n) => {
    expect(finale(rules, n)).toBe('第' + (n - 1) + '題 ×1.5、第' + n + '題 ×2');
    expect(matchProgressSegments(n, n - 2, rules.climax).find((x) => x.current)?.tenths).toBe(15);
    expect(matchProgressSegments(n, n - 1, rules.climax).find((x) => x.current)?.tenths).toBe(20);
  });
  it('keeps room and ranked bonuses distinct and honors a disabled room default', () => {
    const d = mergeDisplayConfig({
      room: { comboClimaxDefault: false },
      pvp: { mc },
      ranked: { mc: { ...mc, speedBonuses: [150, 75, 0] } },
    });
    expect(d.room.comboClimaxDefault).toBe(false);
    expect(scoreRules(d.rankedScoring?.MULTIPLE_CHOICE).join('')).toContain('150');
    expect(scoreRules(d.scoring?.MULTIPLE_CHOICE).join('')).toContain('200');
    expect(finale(readScoring({ ...mc, climaxTenths: [] }))).toBe('');
  });
  it('renders flat final bonus without showing an obsolete multiplier', () => {
    const launch = readScoring({ ...mc, climaxTenths: [], climaxAppliesTo: 'BASE_ONLY', finalBonusPoints: 1000 })!;
    expect(finale(launch)).toBe('第10題 答對額外 +1000');
    expect(finale(launch, 20)).toBe('第20題 答對額外 +1000');
    expect(scoreRules(launch).join('')).not.toContain('倍率');
    const result = { ...me, points: 2250, speedBonus: 150, comboBonus: 100 };
    expect(moment(9, [result], 'a', launch)).toMatchObject({ finalBonus: 1000, extra: 1000, tenths: 10 });
    expect(moment(8, [{ ...result, points: 1250 }], 'a', launch)?.finalBonus).toBeUndefined();
  });
  it('only confirms the outstanding answer for the open question', () => {
    const a = { id: 'submitted', index: 3 };
    const p = { locked: true, questionIndex: 3 };
    expect(matchesAck(a, 3, a.id, p)).toBe(true);
    expect(matchesAck(a, 3, 'older', p)).toBe(false);
    expect(matchesAck(a, 4, a.id, p)).toBe(false);
    expect(matchesAck(null, 3, a.id, p)).toBe(false);
    expect(matchesAck(a, 3, a.id, { ...p, locked: false })).toBe(false);
  });
  it('accounts for speed and combo exactly once, and leaves holes after reconnect', () => {
    const m = moment(9, [me, rival], 'a', rules)!;
    expect(m.extra).toBe(1200);
    expect(m.tenths).toBe(20);
    const partial = roundSummary(new Map([[9, m]]), 10)!;
    expect(partial.totals).toBeNull();
    expect(partial.highlight).toContain('第 10 題反超');
    const single = roundSummary(new Map([[0, { ...m, index: 0 }]]), 1);
    expect(single?.totals).toEqual({ speed: 200, combo: 500, extra: 1200 });
    expect(moment(9, [me, rival], 'absent', rules)).toBeUndefined();
  });
  it('uses base-only typing and does not attribute a timed-out draft to the server', () => {
    const typed = readScoring({ ...mc, climaxAppliesTo: 'BASE_ONLY', climaxTenths: [15] })!;
    const result = { ...me, points: 1600, speedBonus: 100, comboBonus: 0 };
    expect(moment(9, [result], 'a', typed, '文字')!).toMatchObject({ tenths: 15, extra: 500, typed: '文字' });
    const skipped = { ...result, correct: false, points: 0, missed: 'TIMEOUT' as const, speedBonus: 0 };
    expect(moment(9, [skipped], 'a', typed, 'late')!.typed).toBeUndefined();
    expect(missedLabel(skipped)).toBe('時間到');
    expect(missedLabel({ ...skipped, missed: 'PASS' })).toBe('已跳過');
  });
});
