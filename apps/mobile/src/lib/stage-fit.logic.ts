/**
 * A battle page never scrolls: every block gets its place from the height that is left, and text shrinks to its box.
 * Widths are estimated per character (a CJK glyph is one em wide), a little on the wide side, so a long answer is
 * drawn smaller instead of being cut off. Pure.
 */
const WIDE = /[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6\u3000-\u303F]/u;

/** Advance widths of the display font for U+0020–U+007E, in hundredths of an em (assets/fonts/QuizManBlock.ttf). */
// prettier-ignore
const ASCII = [
  23, 40, 64, 60, 60, 98, 77, 35, 40, 40, 53, 60, 35, 38, 35, 38,
  60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 35, 35, 60, 60, 60, 53,
  103, 65, 69, 66, 72, 62, 60, 73, 77, 35, 58, 70, 59, 87, 76, 78,
  68, 78, 70, 63, 63, 76, 64, 93, 66, 61, 61, 40, 38, 40, 60, 56,
  63, 60, 65, 53, 65, 59, 40, 65, 65, 32, 32, 63, 33, 98, 65, 63,
  65, 65, 46, 51, 44, 65, 60, 89, 60, 60, 53, 40, 31, 40, 60,
];

/** Text width in em. */
export function textEm(text: string): number {
  let em = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (code < 0x20) continue;
    em += code < 0x7f ? ASCII[code - 0x20]! / 100 : WIDE.test(ch) || code > 0xffff || code === 0x2014 ? 1.01 : 0.68;
  }
  return em;
}

/**
 * What stays together on one line: a Latin word with everything written against it, or one CJK character with the marks
 * that may not start or end a line.
 */
const PIECE =
  /[「『《〈（【]*(?:[\x21-\x7E\u00A1-\u02AF\u0370-\u04FF\u1E00-\u1EFF\u2010-\u2027\u2070-\u209F\u2100-\u214F\u2200-\u22FF]+|[^])[，。、；：！？」』》〉）】…·・]*/gu;

/** Lines the text needs at this size, wrapped the way a phone does it. */
export function textLines(text: string, size: number, width: number): number {
  const room = Math.max(size, width) / size;
  let lines = 0;
  for (const part of text.split('\n')) {
    let used = 0;
    lines++;
    for (const piece of part.match(PIECE) ?? []) {
      const em = textEm(piece);
      if (used > 0 && used + em > room && piece !== ' ') {
        lines++;
        used = 0;
      }
      // a word longer than a whole line is broken inside
      for (used += em; used > room && em > room; used -= room) lines++;
    }
  }
  return lines;
}

/**
 * Letters for a player's name: up to 16 characters are allowed and a name is never cut, so a longer one gets smaller
 * letters and two lines. `base` is the size of a short name.
 */
export function nameFont(name: string, base: number): { fontSize: number; lineHeight: number } {
  const em = textEm(name);
  const fontSize = Math.max(10.5, Math.round(base * (em <= 5 ? 1 : em <= 7.5 ? 0.86 : em <= 11 ? 0.74 : 0.63) * 2) / 2);
  return { fontSize, lineHeight: Math.ceil(fontSize * 1.25) };
}

/**
 * A player's name in the room it has: one line down to `least`, then two smaller ones. It is never cut.
 */
export function fitName(name: string, room: number, base: number, least = 15) {
  const em = Math.max(1, textEm(name));
  const one = Math.floor(Math.min(base, room / em));
  const lines = one >= least ? 1 : 2;
  // the first line may end up to one and a half letters early
  const fontSize = lines === 1 ? one : Math.max(10, Math.min(least, Math.floor((2 * room) / (em + 1.5))));
  return { numberOfLines: lines, font: { fontSize, lineHeight: Math.ceil(fontSize * 1.22) } };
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

/** Largest letters for a question without a picture: the text is the whole question, so it fills its room. */
export const TEXT_ONLY_MAX = 34;

/**
 * The narrowest width that keeps the same number of lines, so a wrapped question breaks into lines of similar length
 * instead of leaving one or two characters alone on the last one.
 */
export function balancedWidth(text: string, size: number, lines: number, width: number): number {
  if (lines < 2 || text.includes('\n')) return width;
  // never so narrow that a word is broken inside
  const floor = Math.max(width * 0.5, ...(text.match(PIECE) ?? []).map((piece) => (textEm(piece) + 0.2) * size));
  let best = width;
  for (let w = width - 4; w >= floor && textLines(text, size, w) <= lines; w -= 4) best = w;
  // the estimate can be a little off, so the last step back is not taken
  return Math.min(width, Math.ceil(best + size * 0.12));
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

/**
 * An answer such as 「二層劈裂皮（Split Leather）」 that needs two lines breaks before its bracket, not inside it. A
 * hyphen never ends a line either.
 */
export function answerText(text: string, wraps: boolean): string {
  const at = text.search(/（[^（）]*）$/);
  const whole = text.replace(/-/g, '\u2011');
  return wraps && at >= 2 ? `${whole.slice(0, at)}\n${whole.slice(at)}` : whole;
}

export interface BattleLayout {
  optionHeight: number;
  /** one letter size for all answers */
  option: TextFit;
  /** the answers with their line breaks */
  answers: string[];
  prompt: PromptFit;
  /** the question's part of the page */
  board: number;
  /** the picture inside it; 0 without one */
  picture: number;
}

export const OPTION_GAP = 5;
/** the solid edge under a key; it is part of the key's height */
export const OPTION_LIP = 6;
/** the letter's plate at the left end of a key */
export const LETTER_WIDTH = 62;
/** room at each side of the question */
export const PROMPT_SIDE = 18;
const MIN_OPTION = 12;
const MAX_OPTION = 25;
/** the letter's plate and the padding beside an answer */
const BESIDE = LETTER_WIDTH + 26;
/** the row of the question number and 跳過; the words start below it */
export const CORNER = 34;
const BOARD_PAD = 12;

/**
 * Splits the free height between the question and four answers. The keys run from edge to edge and never move or change
 * shape: four rows of one height that depends on the screen alone, for every question of a match (Owner 2026-12-22).
 * Only the letters inside a row adapt, one size for all four. The question takes the rest.
 */
export function battleLayout(p: {
  width: number;
  height: number;
  prompt: string;
  options: readonly string[];
  media?: { width: number; height: number } | null;
  scale?: number;
}): BattleLayout {
  const scale = Math.min(1.35, Math.max(0.85, p.scale ?? 1));
  const count = Math.max(1, p.options.length);
  const optionHeight = Math.round(Math.min(70, Math.max(44, (p.height * 0.49 - 3 * OPTION_GAP) / 4)));
  const key = {
    width: p.width - BESIDE,
    height: optionHeight - OPTION_LIP - 5,
    max: MAX_OPTION,
    min: MIN_OPTION,
    scale,
    leading: 1.2,
  };
  const fits = p.options.map((o) => {
    const plain = fitText(answerText(o, false), key);
    if (plain.lines < 2) return plain;
    const broken = fitText(answerText(o, true), key);
    return broken.fits && broken.size >= plain.size - 3 ? broken : plain;
  });
  const option = fits.length
    ? fits.reduce((x, y) => (y.size < x.size || (y.size === x.size && y.lines > x.lines) ? y : x))
    : { size: MAX_OPTION, line: 30, lines: 1, fits: true };
  const answers = p.options.map((o) => {
    const wraps = textLines(answerText(o, false), option.size * scale, key.width) > 1;
    const broken = answerText(o, true);
    return wraps && textLines(broken, option.size * scale, key.width) * option.line <= key.height
      ? broken
      : answerText(o, false);
  });
  const board = p.height - count * optionHeight - (count - 1) * OPTION_GAP;
  const promptRoom = p.media ? Math.min(66, Math.max(18, board * 0.34)) : board - BOARD_PAD - CORNER;
  const room = { width: p.width - 2 * PROMPT_SIDE, height: Math.max(18, promptRoom), min: 12, scale };
  const prompt = p.prompt
    ? p.media
      ? { ...fitText(p.prompt, { ...room, max: 21 }), text: p.prompt }
      : fitPrompt(p.prompt, { ...room, max: TEXT_ONLY_MAX })
    : { size: 13, line: 0, lines: 0, fits: true, text: '' };
  const picture = p.media ? Math.max(48, board - (p.prompt ? prompt.lines * prompt.line + 14 : 0)) : 0;
  return { optionHeight, option, answers, prompt, board, picture };
}

/** The players' part of a 1v1 page, from the progress row down to the clock. */
export interface ArenaFit {
  height: number;
  /** the row with the faces, the names and the scores */
  header: number;
  face: number;
  /** letters of a short name, and of the score */
  name: number;
  score: number;
  /** what is left for the two animals and the rope */
  tug: number;
}

const between = (n: number, low: number, high: number) => Math.round(Math.max(low, Math.min(high, n)));

/** Splits a given height between who plays and the tug of war. */
export function arenaFit(height: number, width = 390): ArenaFit {
  // narrower than a phone (a preview on a sheet): everything beside the slanted line shrinks, so nothing touches it
  const k = width < 350 ? width / 370 : 1;
  const face = Math.round(between(height * 0.38, 44, 70) * k);
  const name = Math.round(between(height * 0.118, 15, 21) * k);
  const score = Math.round(between(height * 0.17, 21, 31) * k);
  // the name, the title under it and the score stand beside the face
  const air = between((height - 150) * 0.2, 0, 8);
  const header = Math.max(face + 8, Math.round(name * 1.25 + 18 + score * 1.12) + 5 + air);
  return { height, header, face, name, score, tug: height - header };
}

/**
 * How much of the page the players get: about a quarter of what the safe areas leave. A short phone gives the question
 * and the answers their room first, a tall one never spends more than it needs on the show.
 */
export const arenaHeight = (usable: number): number => between(118 + (usable - 600) * 0.36, 112, 190);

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
