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

/** Largest letters for a question without a picture: the text is the whole question, so it fills the card. */
export const TEXT_ONLY_MAX = 36;

/**
 * The narrowest width that keeps the same number of lines, so a wrapped question breaks into lines of similar length
 * instead of leaving one or two characters alone on the last one. Only for plain CJK text: Latin words wrap whole.
 */
export function balancedWidth(text: string, size: number, lines: number, width: number): number {
  if (lines < 2 || text.includes('\n') || /[A-Za-z]{2}/.test(text)) return width;
  return Math.min(width, Math.ceil((textEm(text) * size) / lines + size));
}

export interface PromptFit extends TextFit {
  /** the prompt with its line breaks */
  text: string;
}

/**
 * Fits a question without a picture. It breaks after its commas and stops when every clause then fits on one line in
 * letters that are still large, so a name is not split across lines; otherwise it wraps freely.
 */
export function fitPrompt(text: string, box: Parameters<typeof fitText>[1]): PromptFit {
  const free = fitText(text, box);
  if (free.lines > 1 && !text.includes('\n')) {
    const clauses = text.replace(/([，。；！？])(?=[^，。；！？」』》）])/g, '$1\n');
    const count = clauses.split('\n').length;
    if (count > 1) {
      // one clause a line is worth a little size, not half of it: a short question must not look like small print
      // (a title or a quoted name still may, because it must not be split)
      const floor = Math.max(box.min, 22, /[《「『]/.test(text) ? 0 : Math.round(free.size * 0.8));
      for (let size = box.max; size >= floor; size--) {
        const fit = fitText(clauses, { ...box, max: size, min: size });
        if (fit.fits && fit.lines === count) return { ...fit, text: clauses };
      }
    }
  }
  return { ...free, text };
}

/** Splits a prompt at its blanks (＿＿ or ___), so the gap to fill in can be drawn in its own colour. */
export function promptParts(text: string): { text: string; blank: boolean }[] {
  return text
    .split(/([_＿]+)/)
    .filter(Boolean)
    .map((part) => ({ text: part, blank: /^[_＿]+$/.test(part) }));
}

export interface BattleLayout {
  optionHeight: number;
  option: TextFit;
  prompt: PromptFit;
  /** the question card, all of it */
  board: number;
  /** the picture inside it; 0 without one */
  picture: number;
}

export const OPTION_GAP = 8;
const MIN_OPTION = 11;
/** letter badge, result mark and padding beside an option's text */
const BESIDE = 104;
const BOARD_PAD = 16;
/** the row of the question number, the topic and 跳過; the words start below it */
const CORNER = 34;

/**
 * Splits the free height between the question card and four options. The options never move or change shape: four full
 * rows of one height that depends on the screen alone, for every question of a match (Owner 2026-12-22). Only the
 * letters inside a row adapt, one size for all four. The question card takes the rest.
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
  const optionHeight = Math.round(Math.min(62, Math.max(40, (p.height * 0.43 - 3 * OPTION_GAP) / 4)));
  const fits = p.options.map((o) =>
    fitText(o, { width: p.width - BESIDE, height: optionHeight - 8, max: 20, min: MIN_OPTION, scale, leading: 1.22 }),
  );
  const option = fits.length
    ? fits.reduce((x, y) => (y.size < x.size || (y.size === x.size && y.lines > x.lines) ? y : x))
    : { size: 20, line: 24, lines: 1, fits: true };
  const board = p.height - gap - count * optionHeight - (count - 1) * OPTION_GAP;
  const promptRoom = p.media ? Math.min(66, Math.max(18, board * 0.34)) : board - BOARD_PAD - CORNER;
  const room = { width: inner, height: Math.max(18, promptRoom), min: 12, scale };
  const prompt = p.prompt
    ? p.media
      ? { ...fitText(p.prompt, { ...room, max: 20 }), text: p.prompt }
      : fitPrompt(p.prompt, { ...room, max: TEXT_ONLY_MAX })
    : { size: 13, line: 0, lines: 0, fits: true, text: '' };
  const picture = p.media ? Math.max(48, board - (p.prompt ? prompt.lines * prompt.line + 14 : 0)) : 0;
  return { optionHeight, option, prompt, board, picture };
}

/** How tall the tug-of-war pit is: the same for a whole match, and the first thing to give way on a short screen. */
export function pitHeight(windowHeight: number): number {
  if (windowHeight >= 840) return 92;
  if (windowHeight >= 740) return 76;
  if (windowHeight >= 660) return 58;
  return 46;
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
