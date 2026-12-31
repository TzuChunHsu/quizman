/**
 * Question authoring validator (plan §05.3 題庫品質, T09-*). Runs before import into the CMS and again in CI:
 *  - structure (zod), MC = exactly 4 distinct options with exactly 1 correct
 *  - text keys: canonical/aliases/negatives collision gate with the same matcher the server uses
 *  - source/licence/reviewer/verification present; volatile facts need a recent verification date
 *  - duplicate & near-duplicate prompts (normalised exact + character-bigram Jaccard), shared fact families. Image
 *    prompts are told apart by their picture, not by their words (most say only 「這是什麼？」): an image question is a
 *    duplicate when the same picture (sha256, or file name before upload) has the same answer in the same topics
 *  - MC answer leaks: prompt or image alt naming the correct option, a distractor that contains the correct option, a
 *    distractor the TEXT variant would accept (G02)
 *  - balance report per category × difficulty × answer mode, and per prompt type (media mix)
 * It never marks anything as verified: verification is a human review step recorded in the CMS.
 */
import { normalizeAnswer, PROFILES, validateAnswerKey } from '@ka/game-engine';
import { z } from 'zod';

export const AuthoringQuestionZ = z.strictObject({
  key: z.string().min(1).max(64), // author-side stable key
  factFamily: z.string().min(1).max(64),
  category: z.enum(['life', 'geography', 'science', 'history_culture', 'entertainment', 'sports', 'technology']),
  topics: z.array(z.string().min(1)).default([]),
  difficulty: z.enum(['EASY', 'NORMAL', 'HARD']),
  prompt: z.string().min(4).max(300),
  explanation: z.string().min(1).max(600),
  source: z.strictObject({ text: z.string().min(1).max(300), url: z.string().url().startsWith('https://').optional() }),
  license: z.string().min(1).max(100),
  volatile: z.boolean().default(false),
  verifiedAt: z.string().nullable().default(null),
  reviewer: z.string().nullable().default(null),
  mc: z
    .strictObject({
      options: z.array(z.string().min(1).max(120)).length(4),
      correctIndex: z.number().int().min(0).max(3),
    })
    .optional(),
  text: z
    .strictObject({
      canonical: z.string().min(1).max(64),
      aliases: z.array(z.string().min(1).max(64)).max(30).default([]),
      negatives: z.array(z.string().min(1).max(64)).max(50).default([]),
      profile: z.string().default('default-v1'),
    })
    .optional(),
  audience: z.enum(['general', 'fan', 'expert']).optional(),
  familiarity_score: z.int().min(0).max(100).optional(),
  knowledge_depth: z.int().min(1).max(5).optional(),
  editorial_quality_score: z.int().min(0).max(100).optional(),
  niche_tags: z.array(z.string().min(1).max(64)).max(20).optional(),
  rankedEligible: z.boolean().default(false),
  /** v1.5 §02: TEXT | IMAGE | IMAGE_TEXT prompt formats. IMAGE formats need an approved, licensed image. */
  promptType: z.enum(['TEXT', 'IMAGE', 'IMAGE_TEXT']).default('TEXT'),
  media: z
    .strictObject({
      file: z.string().regex(/^[\w./-]+\.(webp|png|jpe?g)$/i, 'webp/png/jpeg file path'),
      alt: z.string().min(1).max(200),
      license: z.string().min(1).max(100),
      holder: z.string().min(1).max(120),
      sourceUrl: z.string().url().startsWith('https://').optional(),
      /** sha256 of the picture's bytes, filled by the CMS import from the uploaded file */
      sha256: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
    })
    .optional(),
  locale: z.string().default('zh-TW'),
  /** Where the draft came from. AI drafts and placeholders are never ranked-eligible and never auto-approved. */
  origin: z.enum(['HUMAN', 'AI_DRAFT', 'PLACEHOLDER']).default('HUMAN'),
});
export type AuthoringQuestion = z.infer<typeof AuthoringQuestionZ>;

export interface Issue {
  key: string;
  level: 'error' | 'warning';
  message: string;
}

/** The length standard (ADR 0043), the same numbers as question-length.js in the CMS extension, which applies it. */
export const QUESTION_LENGTH = { prompt: 70, option: 20, total: 120 } as const;
const LENGTH_RULE = `at most ${QUESTION_LENGTH.prompt} characters in the prompt, ${QUESTION_LENGTH.option} in an option and ${QUESTION_LENGTH.total} together`;
export function readable(prompt: string, options: readonly string[] = []): boolean {
  const size = (text: string) => [...text].length;
  const sizes = options.map(size);
  return (
    size(prompt) <= QUESTION_LENGTH.prompt &&
    sizes.every((n) => n <= QUESTION_LENGTH.option) &&
    size(prompt) + sizes.reduce((a, b) => a + b, 0) <= QUESTION_LENGTH.total
  );
}

/** Rules for new questions (docs/QUESTION_WRITING_RULES.md), the same as writingProblem in question-length.js. */
export const WRITING = { prompt: 45, giveawayMin: 8, giveawayRatio: 1.5 } as const;
export function writingProblem(prompt: string, options: readonly string[] = [], correctIndex = -1): string | null {
  const size = (text: string) => [...text].length;
  if (size(prompt) > WRITING.prompt) return `the prompt has ${size(prompt)} characters, at most ${WRITING.prompt}`;
  if (/[（(][^）)]*[A-Za-z]{4,}[^）)]*[）)]/.test(prompt))
    return 'foreign words in brackets do not belong in the prompt';
  const right = size(options[correctIndex] ?? '');
  const wrong = Math.max(0, ...options.filter((_, i) => i !== correctIndex).map(size));
  if (options.length > 1 && right >= WRITING.giveawayMin && right > wrong * WRITING.giveawayRatio)
    return 'the correct option is much longer than the others';
  return null;
}

const norm = (s: string) => normalizeAnswer(s, PROFILES['default-v1']!).replace(/\s+/g, '');
function bigrams(s: string): Set<string> {
  const n = norm(s);
  const out = new Set<string>();
  for (let i = 0; i < n.length - 1; i++) out.add(n.slice(i, i + 2));
  return out;
}
export function jaccard(a: string, b: string): number {
  const A = bigrams(a);
  const B = bigrams(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

export const isImagePrompt = (q: Pick<AuthoringQuestion, 'promptType'>) =>
  q.promptType === 'IMAGE' || q.promptType === 'IMAGE_TEXT';

/** The answer a question is about: the typed canonical answer, else the correct option. */
function answerOf(q: AuthoringQuestion): string {
  return q.text?.canonical ?? (q.mc ? q.mc.options[q.mc.correctIndex]! : '');
}

/**
 * What makes two questions the same question. Text prompts: the normalised prompt. Image prompts: the picture (its
 * sha256 once uploaded, else its file name) with the answer and the topics, so 「這是什麼？」 may repeat freely.
 */
export function duplicateKey(q: AuthoringQuestion): string {
  if (!isImagePrompt(q)) return `text:${norm(q.prompt)}`;
  const picture = q.media?.sha256 ?? `file:${q.media?.file ?? ''}`;
  return `image:${picture}|${norm(answerOf(q))}|${[...q.topics].sort().join(',')}`;
}

export function validateBank(
  raw: unknown[],
  opts: { now: number; volatileDays: number; stableDays: number; nearDupThreshold?: number },
) {
  const issues: Issue[] = [];
  const ok: AuthoringQuestion[] = [];
  raw.forEach((r, i) => {
    const p = AuthoringQuestionZ.safeParse(r);
    if (!p.success) {
      issues.push({
        key: (r as { key?: string })?.key ?? `#${i}`,
        level: 'error',
        message: p.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; '),
      });
      return;
    }
    const q = p.data;
    if (q.text && /(?:下列|以下|下述)(?:的)?哪/.test(q.prompt))
      issues.push({ key: q.key, level: 'error', message: 'TEXT prompts must stand alone without MC options' });
    if (!q.mc && !q.text) issues.push({ key: q.key, level: 'error', message: 'needs an MC and/or TEXT variant' });
    if (q.promptType !== 'TEXT' && !q.media)
      issues.push({
        key: q.key,
        level: 'error',
        message: `${q.promptType} prompt needs media (file, alt, license, holder)`,
      });
    if (q.promptType === 'TEXT' && q.media)
      issues.push({ key: q.key, level: 'error', message: 'TEXT prompt must not carry media; use IMAGE_TEXT' });
    if (!readable(q.prompt, q.mc?.options) && !(q.text && readable(q.prompt)))
      issues.push({ key: q.key, level: 'warning', message: `TOO LONG: ${LENGTH_RULE}; it is never published` });
    const writing = writingProblem(q.prompt, q.mc?.options, q.mc?.correctIndex);
    if (writing)
      issues.push({ key: q.key, level: 'warning', message: `WRITING RULE: ${writing}; a new one is not imported` });
    const verified = !!q.verifiedAt && !!q.reviewer;
    if (q.rankedEligible && !verified)
      issues.push({ key: q.key, level: 'error', message: 'rankedEligible requires verifiedAt and reviewer' });
    if (q.origin !== 'HUMAN' && q.rankedEligible)
      issues.push({ key: q.key, level: 'error', message: `${q.origin} questions can never be ranked-eligible` });
    if (q.origin === 'PLACEHOLDER' && verified)
      issues.push({ key: q.key, level: 'error', message: 'PLACEHOLDER questions cannot be marked verified' });
    if (q.mc) {
      const texts = q.mc.options.map((o) => norm(o));
      if (new Set(texts).size !== 4)
        issues.push({ key: q.key, level: 'error', message: 'MC options must be 4 distinct answers' });
      const right = texts[q.mc.correctIndex]!;
      if (right.length >= 2 && norm(q.prompt).includes(right))
        issues.push({ key: q.key, level: 'error', message: 'prompt contains the correct MC option' });
      if (q.media && right.length >= 2 && norm(q.media.alt).includes(right))
        issues.push({ key: q.key, level: 'error', message: 'image alt text contains the correct MC option' });
      texts.forEach((t, i) => {
        if (i !== q.mc!.correctIndex && right.length >= 2 && t !== right && t.includes(right))
          issues.push({
            key: q.key,
            level: 'warning',
            message: `MC option ${i + 1} contains the correct option — players can guess it from the wording`,
          });
      });
      if (q.text) {
        const accepted = new Set([q.text.canonical, ...q.text.aliases].map(norm));
        texts.forEach((t, i) => {
          if (i !== q.mc!.correctIndex && accepted.has(t))
            issues.push({
              key: q.key,
              level: 'error',
              message: `MC option ${i + 1} is a wrong option but the TEXT answer key accepts it`,
            });
        });
      }
    }
    if (q.text) {
      for (const it of validateAnswerKey({
        canonical: q.text.canonical,
        aliases: q.text.aliases,
        negatives: q.text.negatives,
        profileId: q.text.profile,
      }))
        issues.push({ key: q.key, level: 'error', message: `text key: ${it.code} (${it.value})` });
      if (norm(q.prompt).includes(norm(q.text.canonical)) && norm(q.text.canonical).length >= 2)
        issues.push({ key: q.key, level: 'error', message: 'prompt contains the answer' });
      // aliases count too: the release check refuses a whole release over one of them
      if (
        q.media &&
        [q.text.canonical, ...q.text.aliases].some((a) => norm(a).length >= 2 && norm(q.media!.alt).includes(norm(a)))
      )
        issues.push({ key: q.key, level: 'error', message: 'image alt text contains the answer' });
      // 極限攻防 judges image questions by key word (judgeKeyword): any answer that contains a one-character form is
      // accepted, so 雞 alone would also accept 火雞 unless 火雞 is a negative
      if (isImagePrompt(q))
        for (const form of [q.text.canonical, ...q.text.aliases])
          if ([...norm(form)].length === 1)
            issues.push({
              key: q.key,
              level: 'warning',
              message: `one-character answer "${form}": the duel accepts every answer containing it; list the look-alikes as negatives`,
            });
    }
    if (
      q.mc &&
      q.text &&
      norm(q.mc.options[q.mc.correctIndex]!) !== norm(q.text.canonical) &&
      !q.text.aliases.some((a) => norm(a) === norm(q.mc!.options[q.mc!.correctIndex]!))
    ) {
      issues.push({
        key: q.key,
        level: 'warning',
        message: 'MC correct option differs from the text canonical answer — check both describe the same fact',
      });
    }
    if (!q.verifiedAt || !q.reviewer)
      issues.push({
        key: q.key,
        level: 'warning',
        message: 'UNVERIFIED: needs human fact-check + reviewer before approval',
      });
    else {
      const ageDays = (opts.now - Date.parse(q.verifiedAt)) / 86_400_000;
      const maxAge = q.volatile ? opts.volatileDays : opts.stableDays;
      if (ageDays > maxAge)
        issues.push({
          key: q.key,
          level: 'warning',
          message: `verification is ${Math.floor(ageDays)} days old (max ${maxAge})`,
        });
    }
    ok.push(q);
  });
  // duplicates
  const seen = new Map<string, string>();
  for (const q of ok) {
    const k = duplicateKey(q);
    const prev = seen.get(k);
    if (prev)
      issues.push({
        key: q.key,
        level: 'error',
        message: isImagePrompt(q)
          ? `duplicate image question of ${prev} (same picture, answer and topics)`
          : `duplicate prompt of ${prev}`,
      });
    else seen.set(k, q.key);
  }
  // image questions from different authors: per topic, one answer is one fact family (a second photo of the answer
  // joins that family, else the duel serves the same fact twice), and one picture is one answer
  const familyByAnswer = new Map<string, { family: string; key: string }>();
  const answerByPicture = new Map<string, { answer: string; key: string }>();
  for (const q of ok) {
    if (!isImagePrompt(q)) continue;
    const answer = norm(answerOf(q));
    const picture = q.media?.sha256 ?? `file:${q.media?.file ?? ''}`;
    for (const topic of q.topics) {
      const a = familyByAnswer.get(`${topic}|${answer}`);
      if (!a) familyByAnswer.set(`${topic}|${answer}`, { family: q.factFamily, key: q.key });
      else if (a.family !== q.factFamily)
        issues.push({
          key: q.key,
          level: 'error',
          message: `image answer "${answerOf(q)}" already pictured by ${a.key} in topic ${topic} under fact family ${a.family}: use that fact family for another photo of the same answer`,
        });
      const p = answerByPicture.get(`${topic}|${picture}`);
      if (!p) answerByPicture.set(`${topic}|${picture}`, { answer, key: q.key });
      else if (p.answer !== answer)
        issues.push({
          key: q.key,
          level: 'error',
          message: `same picture as ${p.key} in topic ${topic} with another answer: one picture has one answer`,
        });
    }
  }
  // near-duplicates: only pairs that share a bigram are compared, so a bank of 10,000 rows takes seconds
  const th = opts.nearDupThreshold ?? 0.8;
  const byBigram = new Map<string, number[]>();
  const sizes: number[] = [];
  ok.forEach((q, i) => {
    // image prompts share their few words on purpose; their picture tells them apart
    const grams = isImagePrompt(q) ? new Set<string>() : bigrams(q.prompt);
    sizes[i] = grams.size;
    const shared = new Map<number, number>();
    for (const g of grams) {
      const list = byBigram.get(g);
      if (!list) byBigram.set(g, [i]);
      else {
        for (const j of list) shared.set(j, (shared.get(j) ?? 0) + 1);
        list.push(i);
      }
    }
    for (const [j, inter] of [...shared].sort((x, y) => x[0] - y[0])) {
      const s = inter / (sizes[i]! + sizes[j]! - inter);
      const a = ok[j]!;
      if (s >= th && a.factFamily !== q.factFamily && norm(a.prompt) !== norm(q.prompt))
        issues.push({
          key: q.key,
          level: 'warning',
          message: `near-duplicate of ${a.key} (similarity ${s.toFixed(2)}) — same fact? use one fact family`,
        });
    }
  });
  // balance
  const balance: Record<string, number> = {};
  for (const q of ok)
    for (const m of [q.mc && 'MC', q.text && 'TEXT'].filter(Boolean))
      balance[`${q.category}/${q.difficulty}/${m}`] = (balance[`${q.category}/${q.difficulty}/${m}`] ?? 0) + 1;
  const promptTypes: Record<string, number> = {};
  for (const q of ok) promptTypes[q.promptType] = (promptTypes[q.promptType] ?? 0) + 1;
  return { questions: ok, issues, balance, promptTypes, errors: issues.filter((x) => x.level === 'error').length };
}
