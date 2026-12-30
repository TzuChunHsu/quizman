import { climaxTenthsAt, finalBonusAt, roundBonusLabel, multiplierLabel, type MatchRulesView } from './campus.logic';
import type { RevealedPlayer } from './gameplay-feedback.logic';

export function readScoring(raw: unknown): MatchRulesView | undefined {
  if (!raw || typeof raw !== 'object') return;
  const r = raw as Record<string, unknown>;
  const numbers = (value: unknown): number[] =>
    Array.isArray(value) && value.every((n) => Number.isSafeInteger(n) && n >= 0) ? value : [];
  if (
    typeof r.questionCount !== 'number' ||
    !Number.isInteger(r.questionCount) ||
    r.questionCount < 1 ||
    typeof r.answerTimeMs !== 'number' ||
    r.answerTimeMs <= 0 ||
    typeof r.baseScore !== 'number'
  )
    return;
  return {
    questionCount: r.questionCount,
    answerTimeMs: r.answerTimeMs,
    baseScore: r.baseScore,
    speedEnabled: r.speedEnabled === true,
    speedThresholdsMs: numbers(r.speedThresholdsMs),
    speedBonuses: numbers(r.speedBonuses),
    comboThresholds: numbers(r.comboThresholds),
    comboBonuses: numbers(r.comboBonuses),
    ...(typeof r.finalBonusPoints === 'number' && Number.isSafeInteger(r.finalBonusPoints) && r.finalBonusPoints >= 0
      ? { finalBonusPoints: r.finalBonusPoints }
      : {}),
    climax: numbers(r.climaxTenths).filter((n) => n >= 10 && n <= 20),
    climaxAppliesTo: r.climaxAppliesTo === 'BASE_ONLY' ? 'BASE_ONLY' : 'BASE_AND_SPEED',
  };
}
export function finale(r: MatchRulesView | undefined, count = r?.questionCount ?? 0) {
  if (!r) return '';
  if (r.finalBonusPoints && r.finalBonusPoints === r.baseScore) return '第' + count + '題 基本分加倍';
  if ((r.finalBonusPoints ?? 0) > 0) return '第' + count + '題 答對額外 +' + r.finalBonusPoints;
  return r.climax
    .flatMap((v, i) => (v > 10 ? ['第' + (count - r.climax.length + i + 1) + '題 ' + multiplierLabel(v)] : []))
    .join('、');
}
export function scoreRules(r?: MatchRulesView) {
  if (!r) return ['答對得分，搶快與尾題加分依本場規則顯示'];
  const speed = r.speedThresholdsMs
    ?.flatMap((ms, i) => (r.speedBonuses?.[i] ? [ms / 1000 + ' 秒內 +' + r.speedBonuses[i]] : []))
    .join('、');
  const combo = r.comboThresholds
    ?.flatMap((n, i) => (r.comboBonuses?.[i] ? ['連對 ' + n + ' 題起 +' + r.comboBonuses[i]] : []))
    .join('、');
  return [
    r.questionCount + ' 題，每題 ' + r.answerTimeMs / 1000 + ' 秒，答對得 ' + r.baseScore + ' 分',
    r.speedEnabled && speed ? '搶快：' + speed : '',
    combo,
    finale(r),
    (r.finalBonusPoints ?? 0) > 0
      ? r.finalBonusPoints === r.baseScore
        ? '搶快與連對照常計分，不加倍'
        : '各項加分獨立相加'
      : finale(r)
        ? r.climaxAppliesTo === 'BASE_ONLY'
          ? '只有基本分乘上倍率'
          : '基本分和搶快分乘上倍率，連對分另加'
        : '',
  ].filter((v): v is string => !!v);
}

export type RoundMoment = {
  index: number;
  tenths: number;
  finalBonus?: number;
  baseScore?: number;
  mine: RevealedPlayer;
  rival?: RevealedPlayer;
  typed?: string;
  base?: number;
  extra?: number;
};
export function moment(
  index: number,
  results: RevealedPlayer[],
  user: string | undefined,
  rules: MatchRulesView | null,
  typed?: string,
): RoundMoment | undefined {
  const mine = results.find((p) => p.userId === user);
  if (!mine) return;
  const rival = results.length === 2 ? results.find((p) => p !== mine) : undefined;
  const tenths = rules ? climaxTenthsAt(rules.climax, rules.questionCount, index) : 10;
  // Only decompose a confirmed server award with a complete rule snapshot.
  const base = rules?.climaxAppliesTo ? (mine.correct ? rules.baseScore : 0) : undefined;
  const extra = base === undefined ? undefined : mine.points - base - (mine.speedBonus ?? 0) - (mine.comboBonus ?? 0);
  const finalBonus = finalBonusAt(rules, index);
  return {
    index,
    mine,
    rival,
    tenths,
    ...(finalBonus > 0 ? { finalBonus, baseScore: rules?.baseScore } : {}),
    typed: mine.missed ? undefined : typed,
    base,
    extra,
  };
}
export function missedLabel(p: RevealedPlayer) {
  return p.missed === 'PASS' ? '已跳過' : p.missed === 'TIMEOUT' ? '時間到' : p.correct ? '答對' : '答錯';
}
export function gapLabel(gap: number) {
  return gap === 0 ? '平手' : (gap > 0 ? '領先 ' : '落後 ') + Math.abs(gap).toLocaleString('zh-TW') + ' 分';
}
export function roundDetail(m: RoundMoment) {
  const { mine: p } = m;
  return [
    missedLabel(p),
    m.finalBonus ? null : roundBonusLabel(m.tenths),
    m.base ? '基本 ' + m.base : null,
    p.speedBonus ? '搶快 +' + p.speedBonus : null,
    m.extra ? (m.finalBonus ? '尾題加分 +' : '倍率加成 +') + m.extra : null,
    p.comboBonus ? '連對 +' + p.comboBonus : null,
    '本題 +' + p.points,
  ]
    .filter(Boolean)
    .join('  ·  ');
}
export function roundSummary(records: ReadonlyMap<number, RoundMoment>, expected: number) {
  const rows = Array.from(records.values()).sort((a, b) => a.index - b.index);
  if (!rows.length) return null;
  const complete = rows.length === expected && rows.every((row, i) => row.index === i && row.extra !== undefined);
  const win = rows
    .filter(({ mine: m, rival: r }) => r && m.total > r.total && m.total - m.points < r.total - r.points)
    .at(-1);
  const tied = rows.filter(({ mine: m, rival: r }) => r && m.total === r.total && m.points > r.points).at(-1);
  const totals = complete
    ? rows.reduce(
        (sum, m) => ({
          speed: sum.speed + (m.mine.speedBonus ?? 0),
          combo: sum.combo + (m.mine.comboBonus ?? 0),
          extra: sum.extra + (m.extra ?? 0),
        }),
        { speed: 0, combo: 0, extra: 0 },
      )
    : null;
  const highlight = win
    ? '第 ' + (win.index + 1) + ' 題反超，' + gapLabel(win.mine.total - win.rival!.total)
    : tied
      ? '第 ' + (tied.index + 1) + ' 題追平比分'
      : complete && rows.every((m) => m.mine.correct)
        ? '全題答對！'
        : null;
  return { rows, totals, highlight, complete };
}

export type Attempt = { index: number; id: string; typed?: string; optionId?: string };
export function matchesAck(
  attempt: Attempt | null,
  index: number,
  requestId: string | undefined,
  payload: Record<string, unknown>,
) {
  return (
    !!attempt &&
    attempt.id === requestId &&
    attempt.index === index &&
    payload.questionIndex === index &&
    payload.locked === true
  );
}

export function streakBadge(streak: number, thresholds?: number[], award?: number) {
  const [start, upgrade] = thresholds ?? [];
  if (award !== undefined ? award <= 0 : !start || streak < start) return null;
  const name = streak === 3 ? '三' : streak === 5 ? '五' : String(streak);
  return { upgraded: !!upgrade && streak >= upgrade, text: name + '連對' + (award ? ' +' + award : '') };
}
