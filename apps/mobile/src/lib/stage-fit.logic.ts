/**
 * A battle page never scrolls: every block gets its place from the height that is left, and text shrinks to its box.
 * Widths are estimated per character (a CJK glyph is one em wide), a little on the wide side, so a long answer is
 * drawn smaller instead of being cut off. Pure.
 */
const WIDE = /[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6\u3000-\u303F]/u;

/** Text width in em. */
export function textEm(text: string): number {
  let em = 0;
  for (const ch of text)
    em += WIDE.test(ch) || ch.codePointAt(0)! > 0xffff ? 1.02 : /[A-Z0-9%&@#—…]/.test(ch) ? 0.7 : 0.58;
  return em;
}

/** Lines the text needs at this size; Latin words wrap whole, so mixed text gets some slack. */
export function textLines(text: string, size: number, width: number): number {
  return text.split('\n').reduce((n, part) => {
    const em = textEm(part);
    const latin = /[A-Za-z]{4}/.test(part) ? 1.12 : 1;
    return n + Math.max(1, Math.ceil((em * latin * size) / Math.max(size, width)));
  }, 0);
}

export interface TextFit {
  size: number;
  line: number;
  lines: number;
  /** false when even the smallest size does not fit; the box must then cut the text */
  fits: boolean;
}

export function fitText(
  text: string,
  box: { width: number; height: number; max: number; min: number; scale?: number; leading?: number },
): TextFit {
  const leading = box.leading ?? 1.28;
  const scale = Math.min(1.35, Math.max(0.85, box.scale ?? 1));
  let out: TextFit | null = null;
  for (let size = box.max; size >= box.min; size--) {
    const real = size * scale;
    const line = Math.ceil(real * leading);
    const lines = textLines(text, real, box.width);
    out = { size, line, lines, fits: lines * line <= box.height };
    if (out.fits) return out;
  }
  return out!;
}

export interface BattleLayout {
  /** two options per row, or one */
  columns: boolean;
  optionHeight: number;
  option: TextFit;
  prompt: TextFit;
  /** the question card, all of it */
  board: number;
  /** the picture inside it; 0 without one */
  picture: number;
}

export const OPTION_GAP = 9;
const MIN_OPTION = 11;
/** letter badge, result mark and padding beside an option's text */
const BESIDE = { columns: 58, rows: 104 };
const BOARD_PAD = 16;
const CORNER = 24;

/**
 * Splits the free height between the question card and four options. A picture gets whatever the text does not need;
 * without one the options grow to thumb size and the card keeps the rest. Of the two arrangements the readable one
 * wins, then the one that leaves the bigger picture (or the bigger letters).
 */
export function battleLayout(p: {
  width: number;
  height: number;
  prompt: string;
  options: readonly string[];
  media?: { width: number; height: number } | null;
  scale?: number;
  gap?: number;
}): BattleLayout {
  const gap = p.gap ?? 9;
  const scale = Math.min(1.35, Math.max(0.85, p.scale ?? 1));
  const count = Math.max(1, p.options.length);
  const inner = p.width - 28;
  const tries = [true, false].map((columns): BattleLayout & { score: number } => {
    const rows = columns ? Math.ceil(count / 2) : count;
    const textWidth = columns ? (p.width - OPTION_GAP) / 2 - BESIDE.columns : p.width - BESIDE.rows;
    const most = Math.min(columns ? 3 : 2, 3);
    // the largest letters that keep every answer whole; a picture asks for a little less
    const max = p.media ? 18 : 21;
    const leastBoard = p.media ? 92 : 62;
    const at = (size: number) => {
      const real = size * scale;
      const line = Math.ceil(real * 1.24);
      const lines = Math.max(1, ...p.options.map((o) => textLines(o, real, textWidth)));
      const need = Math.max(p.media ? 46 : 52, lines * line + 14);
      const least = rows * need + (rows - 1) * OPTION_GAP;
      return {
        option: { size, line, lines, fits: lines <= most },
        need,
        least,
        room: p.height - gap - least >= leastBoard,
      };
    };
    const sizes = Array.from({ length: max - MIN_OPTION + 1 }, (_, i) => at(max - i));
    // very long answers take more lines, or less padding on a tiny page, rather than lose words
    const pick = sizes.find((x) => x.option.fits && x.room) ?? sizes.find((x) => x.room) ?? sizes.at(-1)!;
    const option = pick.option;
    const need = pick.room ? pick.need : Math.max(40, option.lines * option.line + 10);
    const least = rows * need + (rows - 1) * OPTION_GAP;
    const left = p.height - gap - least;
    const promptMax = p.media ? 20 : 27;
    const promptRoom = p.media ? Math.min(78, Math.max(18, left - 48 - 16) * 0.5) : left - BOARD_PAD - CORNER;
    const prompt = p.prompt
      ? fitText(p.prompt, { width: inner, height: Math.max(18, promptRoom), max: promptMax, min: 13, scale })
      : { size: 13, line: 0, lines: 0, fits: true };
    const promptHeight = prompt.lines * prompt.line;
    if (p.media) {
      const natural = (p.width * p.media.height) / Math.max(1, p.media.width);
      const picture = Math.max(48, Math.min(natural, left - promptHeight - (p.prompt ? 16 : 0)));
      const board = picture + promptHeight + (p.prompt ? 16 : 0);
      // a wide picture leaves room over: the options take it, up to a comfortable key
      const spare = Math.max(0, p.height - gap - least - board);
      const optionHeight = Math.min(84, need + spare / rows);
      const score = (option.size >= 15 ? 1000 : option.size * 20) + picture;
      return { columns, optionHeight, option, prompt, board, picture, score };
    }
    const optionHeight = Math.min(columns ? 96 : 78, Math.max(need, (p.height * 0.56) / rows));
    const board = p.height - gap - rows * optionHeight - (rows - 1) * OPTION_GAP;
    const roomy = board >= promptHeight + BOARD_PAD + CORNER;
    const fit = roomy ? optionHeight : need;
    // full rows are easier to scan; pairs only when rows would squeeze the text
    const score = option.size * 20 + prompt.size * 10 + (columns ? 0 : 45);
    return {
      columns,
      optionHeight: fit,
      option,
      prompt,
      board: p.height - gap - rows * fit - (rows - 1) * OPTION_GAP,
      picture: 0,
      score,
    };
  });
  const usable = count === 4 ? tries : tries.slice(1);
  const best = usable.reduce((a, b) => (b.score > a.score ? b : a));
  const { score: _score, ...layout } = best;
  return layout;
}

/**
 * How much of a view the keyboard covers. Android reports the keyboard differently with and without edge-to-edge, so
 * both its top edge and its height are used and the larger answer wins: a small gap is fine, a hidden box is not.
 */
export function keyboardCover(
  view: { top: number; height: number },
  windowHeight: number,
  keyboard: { screenY: number; height: number } | null,
): number {
  if (!keyboard || keyboard.height <= 0) return 0;
  const bottom = view.top + view.height;
  const byEdge = bottom - keyboard.screenY;
  const byHeight = keyboard.height - Math.max(0, windowHeight - bottom);
  return Math.round(Math.max(0, Math.min(view.height, Math.max(byEdge, byHeight))));
}
