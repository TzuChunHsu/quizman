/**
 * Pure presentation rules for the campus UI (plan §05, §19.5). Everything here only formats server data:
 * no score, balance, reward or price is computed on the client.
 */

/** Objective result stamp: real stars or real levels, never an invented grade. */
export function resultStamp(r: { stars?: number | null; levelsCleared?: number | null; isTopic: boolean }): string {
  if (r.isTopic) {
    const s = r.stars ?? 0;
    return s >= 3 ? '無懈可擊' : s === 2 ? '表現亮眼' : s === 1 ? '穩穩過關' : '再接再厲';
  }
  const l = r.levelsCleared ?? 0;
  return l > 0 ? `過 ${l} 關` : '完賽';
}

/** Final-question multiplier label from the match rules (×10 integers), e.g. 15 → "×1.5". */
export function multiplierLabel(tenths: number | null | undefined): string | null {
  if (!tenths || tenths <= 10) return null;
  return `×${tenths % 10 === 0 ? String(tenths / 10) : (tenths / 10).toFixed(1)}`;
}

/** Multiplier for a 0-based question index given the rules' climax table (last k questions). */
export function climaxTenthsAt(climax: readonly number[], questionCount: number, index: number): number {
  const fromEnd = questionCount - index;
  const k = climax.length;
  return fromEnd >= 1 && fromEnd <= k ? (climax[k - fromEnd] ?? 10) : 10;
}

/**
 * "Play again" label (§19.5): always shows the real cost and what is left; spending still needs an explicit
 * confirmation on the next screen. Never auto-pays.
 */
export function rematchLabel(resourceName: string, cost: number, available: number | null): string {
  const left = available === null ? '' : `，現有 ${available}`; // balance before this charge
  return `再來一局（${resourceName} ×${cost}${left}）`;
}

export const CATEGORY_LABELS: Record<string, string> = {
  life: '生活',
  geography: '地理',
  science: '科學',
  history_culture: '歷史文化',
  entertainment: '娛樂',
  sports: '運動',
  technology: '科技',
};

/** What stands beside the question number: its subject, and for a typed question the kind of answer it wants. */
export function questionKind(q: { category?: string; categoryLabel?: string }): string {
  const subject = q.category && Object.hasOwn(CATEGORY_LABELS, q.category) ? CATEGORY_LABELS[q.category]! : '';
  return [subject, q.categoryLabel === subject ? '' : q.categoryLabel].filter(Boolean).join('・');
}

/** XP bar fill 0–1 from the server's level projection (toNext = XP this level needs; null at max level). */
export function xpFraction(intoLevel: number, toNext: number | null): number {
  if (toNext === null) return 1;
  return toNext <= 0 ? 0 : Math.min(1, Math.max(0, intoLevel / toNext));
}

export interface MatchRulesView {
  questionCount: number;
  baseScore: number;
  answerTimeMs: number;
  speedEnabled: boolean;
  speedThresholdsMs?: number[];
  speedBonuses?: number[];
  climax: number[];
  finalBonusPoints?: number;
  comboThresholds?: number[];
  comboBonuses?: number[];
  climaxAppliesTo?: 'BASE_ONLY' | 'BASE_AND_SPEED';
}

/** Fixed final bonus is presentation metadata from the pinned match rules. */
export function finalBonusAt(rules: MatchRulesView | null | undefined, index: number): number {
  return rules && index === rules.questionCount - 1 ? (rules.finalBonusPoints ?? 0) : 0;
}
export function roundBonusLabel(tenths?: number | null, finalBonus?: number, baseScore?: number): string | null {
  if (finalBonus && finalBonus > 0 && finalBonus === baseScore) return '分數加倍';
  return finalBonus && finalBonus > 0 ? '+' + finalBonus : multiplierLabel(tenths);
}
