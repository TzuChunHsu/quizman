/**
 * TEXT_ENTRY answer judging (plan §02.3, §19.3).
 * Deterministic, versioned, server-only. Normalized EXACT match only:
 * no substring, no unrestricted regex, no fuzzy distance, no live AI.
 */

export type NormalizationForm = 'NFC' | 'NFKC';
export type WhitespacePolicy = 'COLLAPSE' | 'REMOVE' | 'KEEP';
export type PunctuationPolicy = 'KEEP' | 'STRIP_APPROVED';

export interface NormalizationProfile {
  id: string;
  version: number;
  form: NormalizationForm;
  whitespace: WhitespacePolicy;
  punctuation: PunctuationPolicy;
  latinCaseFold: boolean;
  /** approved Taiwan variant-character map id, or null for strict */
  variantMap: keyof typeof VARIANT_MAPS | null;
}

/** Punctuation that may be stripped by STRIP_APPROVED. Never digits, '.', '-', '+', '%', units or chemistry chars. */
export const APPROVED_STRIP_PUNCTUATION = new Set([
  '，',
  '。',
  '、',
  '！',
  '？',
  '「',
  '」',
  '『',
  '』',
  '《',
  '》',
  '〈',
  '〉',
  '·',
  '・',
  '～',
  ',',
  '!',
  '?',
  '"',
  "'",
  '“',
  '”',
  '‘',
  '’',
  '：',
  '；',
  ':',
  ';',
]);

/** Restricted, reviewed Taiwan variant maps (plan §19.3). Collisions require human review. */
export const VARIANT_MAPS = {
  'tw-variants-v1': { 臺: '台', 裏: '裡', 爲: '為', 着: '著', 綫: '線', 峯: '峰', 衆: '眾', 啓: '啟' } as Record<
    string,
    string
  >,
} as const;

export const PROFILES: Record<string, NormalizationProfile> = {
  'default-v1': {
    id: 'default-v1',
    version: 1,
    form: 'NFKC',
    whitespace: 'REMOVE',
    punctuation: 'STRIP_APPROVED',
    latinCaseFold: true,
    variantMap: 'tw-variants-v1',
  },
  'strict-v1': {
    id: 'strict-v1',
    version: 1,
    form: 'NFC',
    whitespace: 'COLLAPSE',
    punctuation: 'KEEP',
    latinCaseFold: false,
    variantMap: null,
  },
  'nfc-loose-v1': {
    id: 'nfc-loose-v1',
    version: 1,
    form: 'NFC',
    whitespace: 'REMOVE',
    punctuation: 'STRIP_APPROVED',
    latinCaseFold: true,
    variantMap: 'tw-variants-v1',
  },
};

export interface InputLimits {
  maxScalars: number;
  maxBytes: number;
}
export const DEFAULT_INPUT_LIMITS: InputLimits = { maxScalars: 64, maxBytes: 256 };

export type InputRejection = 'EMPTY' | 'TOO_LONG' | 'CONTROL_CHAR' | 'INVALID_UNICODE' | 'INVISIBLE_CHAR';

// Bidi controls, zero-width & other invisible spoofing characters.
const INVISIBLE_RANGES: readonly (readonly [number, number])[] = [
  [0x00ad, 0x00ad], // soft hyphen
  [0x034f, 0x034f], // combining grapheme joiner
  [0x180e, 0x180e], // Mongolian vowel separator
  [0x200b, 0x200f], // zero-width space/joiners, LRM/RLM
  [0x202a, 0x202e], // bidi embeddings/overrides
  [0x2060, 0x2064], // word joiner, invisible operators
  [0x2066, 0x2069], // bidi isolates
  [0xfeff, 0xfeff], // BOM / ZWNBSP
];
const INVISIBLE_RE = {
  test(s: string): boolean {
    for (const ch of s) {
      const cp = ch.codePointAt(0)!;
      if (INVISIBLE_RANGES.some(([a, b]) => cp >= a && cp <= b)) return true;
    }
    return false;
  },
};
// C0/C1 controls (tab/newline included — answers are single-line).
// eslint-disable-next-line no-control-regex -- intentionally matching control characters
const CONTROL_RE = /[\u0000-\u001F\u007F-\u009F]/u;

function hasLoneSurrogate(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const n = s.charCodeAt(i + 1);
      if (!(n >= 0xdc00 && n <= 0xdfff)) return true;
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) return true;
  }
  return false;
}

/** Validate raw player input. Empty/whitespace-only = "not submitted" (does not lock). */
export function validateInput(raw: string, limits: InputLimits = DEFAULT_INPUT_LIMITS): InputRejection | null {
  if (hasLoneSurrogate(raw)) return 'INVALID_UNICODE';
  if (CONTROL_RE.test(raw)) return 'CONTROL_CHAR';
  if (INVISIBLE_RE.test(raw)) return 'INVISIBLE_CHAR';
  if (raw.trim().length === 0) return 'EMPTY';
  if ([...raw].length > limits.maxScalars) return 'TOO_LONG';
  if (new TextEncoder().encode(raw).length > limits.maxBytes) return 'TOO_LONG';
  return null;
}

// Latin letters (incl. Latin-1/Extended) — fold case only for these, leave CJK etc. untouched.
const LATIN_RE = /\p{Script=Latin}/u;

export function normalizeAnswer(raw: string, profile: NormalizationProfile): string {
  let s = raw.normalize(profile.form).trim();
  if (profile.whitespace === 'REMOVE') s = s.replace(/\s+/gu, '');
  else if (profile.whitespace === 'COLLAPSE') s = s.replace(/\s+/gu, ' ');
  if (profile.punctuation === 'STRIP_APPROVED') {
    s = [...s].filter((ch) => !APPROVED_STRIP_PUNCTUATION.has(ch)).join('');
  }
  if (profile.latinCaseFold) {
    s = [...s].map((ch) => (LATIN_RE.test(ch) ? ch.toLowerCase() : ch)).join('');
  }
  if (profile.variantMap) {
    const map = VARIANT_MAPS[profile.variantMap];
    s = [...s].map((ch) => map[ch] ?? ch).join('');
  }
  return s;
}

export interface TextAnswerKey {
  canonical: string;
  aliases: string[];
  /** approved wrong answers that must never match */
  negatives: string[];
  profileId: string;
}

export interface JudgeResult {
  correct: boolean;
  /** which accepted value matched: 'canonical' | alias index; null when incorrect */
  matched: 'canonical' | number | null;
  normalized: string;
}

export function getProfile(id: string): NormalizationProfile {
  const p = PROFILES[id];
  if (!p) throw new Error(`unknown normalization profile ${id}`);
  return p;
}

export function judgeText(raw: string, key: TextAnswerKey): JudgeResult {
  const profile = getProfile(key.profileId);
  const normalized = normalizeAnswer(raw, profile);
  if (normalized.length === 0) return { correct: false, matched: null, normalized };
  if (normalizeAnswer(key.canonical, profile) === normalized)
    return { correct: true, matched: 'canonical', normalized };
  const idx = key.aliases.findIndex((a) => normalizeAnswer(a, profile) === normalized);
  if (idx >= 0) return { correct: true, matched: idx, normalized };
  return { correct: false, matched: null, normalized };
}

/**
 * 極限攻防 judge (Owner, 2026-12-19): the answer is right when the player's words name it. The normalised input must
 * contain the canonical answer or one of its aliases, so a key 台北101 with the alias 101 accepts 台北101, 101,
 * 101大樓 and a spoken 這是台北101. Three guards keep it from accepting a guess list:
 *  - the longest accepted form found is the match; an approved wrong answer (negative) found in the input that is
 *    not part of that match makes it wrong (公雞 with the alias 雞 and the negative 母雞 refuses 母雞 and 公雞母雞,
 *    while 新竹市 with the negative 新竹 still accepts 新竹市)
 *  - at most `slack` characters may surround the match (voice input adds a few words; a list of guesses is longer)
 *  - an exact match is always right, whatever the negatives say about other inputs
 */
export function judgeKeyword(raw: string, key: TextAnswerKey, slack: number): JudgeResult {
  const profile = getProfile(key.profileId);
  const normalized = normalizeAnswer(raw, profile);
  if (normalized.length === 0) return { correct: false, matched: null, normalized };
  const exact = judgeText(raw, key);
  if (exact.correct) return exact;
  const forms: { n: string; matched: 'canonical' | number }[] = [
    { n: normalizeAnswer(key.canonical, profile), matched: 'canonical' as const },
    ...key.aliases.map((a, i) => ({ n: normalizeAnswer(a, profile), matched: i })),
  ].filter((f) => f.n.length > 0 && normalized.includes(f.n));
  if (!forms.length) return { correct: false, matched: null, normalized };
  const best = forms.reduce((a, b) => ([...b.n].length > [...a.n].length ? b : a));
  if ([...normalized].length - [...best.n].length > slack) return { correct: false, matched: null, normalized };
  for (const neg of key.negatives) {
    const n = normalizeAnswer(neg, profile);
    if (n && normalized.includes(n) && !best.n.includes(n)) return { correct: false, matched: null, normalized };
  }
  return { correct: true, matched: best.matched, normalized };
}

export interface KeyValidationIssue {
  code:
    | 'POSITIVE_NEGATIVE_COLLISION'
    | 'EMPTY_AFTER_NORMALIZATION'
    | 'DUPLICATE_ALIAS'
    | 'INVALID_VALUE'
    | 'NO_NEGATIVES';
  value: string;
}

/** Publish gate: positive and negative normalized sets must be disjoint (plan §19.3). */
export function validateAnswerKey(key: TextAnswerKey, opts: { requireNegatives?: boolean } = {}): KeyValidationIssue[] {
  const profile = getProfile(key.profileId);
  const issues: KeyValidationIssue[] = [];
  const positives = new Map<string, string>();
  for (const v of [key.canonical, ...key.aliases]) {
    const rej = validateInput(v);
    if (rej) issues.push({ code: 'INVALID_VALUE', value: v });
    const n = normalizeAnswer(v, profile);
    if (!n) issues.push({ code: 'EMPTY_AFTER_NORMALIZATION', value: v });
    else if (positives.has(n)) issues.push({ code: 'DUPLICATE_ALIAS', value: v });
    else positives.set(n, v);
  }
  for (const neg of key.negatives) {
    const n = normalizeAnswer(neg, profile);
    if (positives.has(n)) issues.push({ code: 'POSITIVE_NEGATIVE_COLLISION', value: neg });
  }
  if (opts.requireNegatives && key.negatives.length === 0) issues.push({ code: 'NO_NEGATIVES', value: '' });
  return issues;
}

/** Visible grapheme count of the canonical answer (for approved length hints). */
export function graphemeCount(s: string): number {
  const Seg = (
    Intl as unknown as {
      Segmenter?: new (l?: string, o?: { granularity: string }) => { segment(x: string): Iterable<unknown> };
    }
  ).Segmenter;
  if (!Seg) return [...s].length;
  let n = 0;
  for (const _ of new Seg('zh-TW', { granularity: 'grapheme' }).segment(s)) n++;
  return n;
}
