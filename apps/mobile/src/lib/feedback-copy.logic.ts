/**
 * Reaction lines after a judged answer, a cleared level, a match result or an unlock (config `copy.*`, edited in
 * Directus as ka_config#copy). Display only: the caller shows a line after the server has judged or revealed, never
 * while a question is open, and nothing here touches scores or timers.
 *
 * Lines are picked from a salt the caller already has (run id + question index, room id + round), so the same
 * moment always shows the same line across re-renders, and consecutive picks in one category never repeat. No
 * randomness is needed, so nothing here uses Math.random (AGENTS.md invariant 4 bans it in game code).
 */
export const FEEDBACK_CATEGORIES = [
  'correct',
  'wrong',
  'streak',
  'fever',
  'clear',
  'win',
  'lose',
  'draw',
  'achievement',
] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

export interface FeedbackDeck {
  deckVersion: string;
  feedback: Record<FeedbackCategory, string[]>;
}

/** Bundled copy of the server default (packages/shared/src/config/schema.ts), used until /v1/config arrives. */
export const FALLBACK_DECK: FeedbackDeck = {
  deckVersion: 'bundled',
  feedback: {
    correct: ['這題穩了', '懂喔！', '太神啦', '反應有夠快', '這你也知道？', '答得漂亮', '有料喔', '穩穩拿下'],
    wrong: ['差一點點', '沒事，下一題', '這題有陷阱啦', '記起來就是你的了', '下一題扳回來', '這題比較冷門'],
    streak: ['手感來了', '連對停不下來', '這波很順', '越答越順'],
    fever: ['燒起來了', '火力全開', '現在誰都擋不住', '速度跟上了'],
    clear: ['這關拿下', '輕鬆過關', '穩穩過關', '下一關也交給你'],
    win: ['不服？來考考我啊！', '這場是你的', '實力說話', '懂得多，也答得快'],
    lose: ['輸一場而已，再來', '下一場討回來', '差一點就是你的', '對手今天手感好'],
    draw: ['平手！再一場分高下', '勢均力敵', '這場不分上下'],
    achievement: ['解鎖新成就', '又多一個勳章', '收藏又多一個'],
  },
};

const LINE = /^[^<>\n\r\t]{1,24}$/;

/** Accept the server deck category by category; anything malformed keeps the bundled lines for that category. */
export function mergeDeck(raw: unknown, base: FeedbackDeck = FALLBACK_DECK): FeedbackDeck {
  const out: FeedbackDeck = { deckVersion: base.deckVersion, feedback: { ...base.feedback } };
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as { deckVersion?: unknown; feedback?: Record<string, unknown> };
  if (typeof r.deckVersion === 'string' && r.deckVersion.length <= 32) out.deckVersion = r.deckVersion;
  for (const c of FEEDBACK_CATEGORIES) {
    const lines = r.feedback?.[c];
    if (Array.isArray(lines) && lines.length > 0 && lines.every((l) => typeof l === 'string' && LINE.test(l)))
      out.feedback[c] = lines as string[];
  }
  return out;
}

/** FNV-1a: a stable index from the caller's salt. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/**
 * The line for one moment. `previous` is the line shown last in this category (if any); when the salt lands on it
 * the next line is used instead, so a player never sees the same reaction twice in a row.
 */
export function pickLine(deck: FeedbackDeck, category: FeedbackCategory, salt: string, previous?: string): string {
  const lines = deck.feedback[category];
  if (lines.length === 0) return '';
  const i = hash(`${category}:${salt}`) % lines.length;
  const line = lines[i]!;
  return line === previous && lines.length > 1 ? lines[(i + 1) % lines.length]! : line;
}

/**
 * What the page says about one judged answer. The line belongs to the question (`salt`), so it stays the same while the
 * page is drawn again, and it is never the line of the question before.
 */
let last: { salt: string; line: string; before?: string } | undefined;
export function reactionLine(deck: FeedbackDeck, category: FeedbackCategory, salt: string): string {
  if (last?.salt === salt) return pickLine(deck, category, salt, last.before);
  const before = last?.line;
  const line = pickLine(deck, category, salt, before);
  last = { salt, line, before };
  return line;
}

/**
 * Which category an answer reveal belongs to: Fever beats a streak, a streak beats a plain correct answer. The
 * thresholds are the presentation tiers from config, never a scoring rule.
 */
export function answerCategory(correct: boolean, streak: number, feverFrom: number): FeedbackCategory {
  if (!correct) return 'wrong';
  if (streak >= feverFrom) return 'fever';
  if (streak >= 3) return 'streak';
  return 'correct';
}
