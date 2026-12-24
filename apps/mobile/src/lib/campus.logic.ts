/**
 * Pure presentation rules for the campus UI (plan §05, §19.5). Everything here only formats server data:
 * no score, balance, reward or price is computed on the client.
 */

/** One sticker cell on the 榮譽集點卡 stands for this many 柯基幣 earned from milestones today. */
export const STICKERS_PER_CELL = 10;

export interface StickerGrid {
  rows: number;
  perRow: number;
  total: number;
  filled: number;
}

/**
 * Honour card: shows only stickers already earned today against the shared daily cap (no partial cells, no
 * "almost there" cells, nothing awarded by the animation).
 */
export function stickerGrid(earned: number, cap: number, perRow: number): StickerGrid {
  const per = Math.max(1, Math.floor(perRow));
  const total = Math.max(per, Math.ceil(Math.max(0, cap) / STICKERS_PER_CELL));
  const filled = Math.min(total, Math.floor(Math.max(0, earned) / STICKERS_PER_CELL));
  return { rows: Math.ceil(total / per), perRow: per, total, filled };
}

/**
 * Honour card summary line. The server counts every checkpoint reached (also those past the daily cap, which award
 * nothing), so the milestone count is clamped to the cap and the line says when today's cap is reached.
 */
export function stickerCardSummary(stickers: number, capStickers: number, milestones: number, capMilestones: number) {
  const full = stickers >= capStickers || milestones >= capMilestones;
  const shown = Math.min(Math.max(0, milestones), capMilestones);
  return full
    ? `${stickers}/${capStickers} · 今日已達上限`
    : `${stickers}/${capStickers} · 里程碑 ${shown}/${capMilestones}`;
}

/** Objective result stamp: real stars or real levels, never an invented grade. */
export function resultStamp(r: { stars?: number | null; levelsCleared?: number | null; isTopic: boolean }): string {
  if (r.isTopic) {
    const s = r.stars ?? 0;
    return s >= 3 ? '無懈可擊' : s === 2 ? '表現亮眼' : s === 1 ? '穩穩過關' : '再接再厲';
  }
  const l = r.levelsCleared ?? 0;
  return l > 0 ? `過 ${l} 關` : '完賽';
}

/** Fever display level from the server-reported streak: 0 none, 1 Fever (tier 1), 2 Fever MAX (tier 2, capped). */
export function feverLevel(streak: number, tiers: readonly [number, number]): 0 | 1 | 2 {
  if (streak >= tiers[1]) return 2;
  if (streak >= tiers[0]) return 1;
  return 0;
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

export interface TopicLike {
  name: string;
  description?: string;
  category?: string;
  tags?: string[];
}

/** Topic search: case-insensitive match on name, description and tags; optional category filter. */
export function filterTopics<T extends TopicLike>(topics: T[], query: string, category: string | null): T[] {
  const q = query.trim().toLowerCase();
  return topics.filter(
    (t) =>
      (!category || t.category === category) &&
      (!q || [t.name, t.description ?? '', ...(t.tags ?? [])].some((s) => s.toLowerCase().includes(q))),
  );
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
}

/** Human-readable fixed match rules shown before the first question (v1.5 §03: fixed and visible all match). */
export function matchRulesLines(r: MatchRulesView): string[] {
  const sec = (ms: number) => `${Number.isInteger(ms / 1000) ? ms / 1000 : (ms / 1000).toFixed(1)} 秒`;
  const lines = [`共 ${r.questionCount} 題，每題 ${sec(r.answerTimeMs)}；答對 ${r.baseScore} 分，答錯或超時 0 分。`];
  if (r.speedEnabled && r.speedThresholdsMs?.length && r.speedBonuses?.length) {
    const parts = r.speedThresholdsMs
      .map((t, i) => ((r.speedBonuses?.[i] ?? 0) > 0 ? `${sec(t)}內 +${r.speedBonuses?.[i]}` : null))
      .filter(Boolean);
    if (parts.length) lines.push(`速度加分（以伺服器收到答案的時間計）：${parts.join('、')}。`);
  } else if (!r.speedEnabled) lines.push('本局不計速度分。');
  const k = r.climax.length;
  if (k > 0) {
    const tail = r.climax
      .map((t, i) => ({ q: r.questionCount - k + i + 1, label: multiplierLabel(t) }))
      .filter((x) => x.label)
      .map((x) => `第 ${x.q} 題 ${x.label}`);
    if (tail.length) lines.push(`決勝題倍率：${tail.join('、')}。`);
  }
  lines.push('同分為和局，不以毫秒分勝負。');
  return lines;
}
