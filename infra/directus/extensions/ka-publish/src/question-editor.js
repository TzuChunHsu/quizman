// Question editor in the CMS (Owner request 2026-12-18): one question page shows its prompt, answer variants,
// choice options and text answers; the list shows the prompt; approved content stays locked and is changed through
// a revision request. Pure helpers (no Directus imports) so they can be tested with node:test; index.js wires them.
//
// Version model (ADR 0017): the question version id is derived from the whole playable content, so the game API
// always gets a new version when content changes. What the CMS must keep is the editorial rule: an approved
// question is not edited in place. A revision request (ka_question_revisions) moves it back to draft with the next
// version label and clears the review stamp, so it is reviewed again before it can be approved and published. The
// active release keeps serving the old version until a new release is published.

import { OPTION_KEYS } from './drafts.js';

/** Statuses whose content is locked (published or withdrawn question bank). */
export const LOCKED_STATUSES = ['approved', 'retired'];

/** Statuses a revision request accepts. */
export const REVISABLE_STATUSES = ['approved', 'retired'];

/**
 * ka_questions fields that are part of the playable content (manifest.js buildManifest hashes them). Review stamps,
 * validity window, topics, classic scores and status are not content and stay editable on an approved question.
 */
export const QUESTION_CONTENT_FIELDS = [
  'fact_family_id',
  'category',
  'locale',
  'region',
  'explanation',
  'source_text',
  'source_url',
  'license',
  'version',
];

/** The nested O2M keys a question page can send with a save. */
export const NESTED_KEYS = ['prompts', 'variants'];

export const PREVIEW_MAX = 80;

const LOCK_TEXT = (status) =>
  `這一題是「${status}」狀態，內容已鎖定，不能直接修改題幹、選項、答案或來源。要修改請到「題目改版」建立一筆改版申請，題目會回到草稿並重新審核。`;

/** A locked question's content may not change, for any signed-in user (administrators included). */
export function questionContentProblem(status, payload) {
  if (!LOCKED_STATUSES.includes(status)) return null;
  const touched = [...QUESTION_CONTENT_FIELDS, ...NESTED_KEYS].filter((k) => payload && k in payload);
  return touched.length ? LOCK_TEXT(status) : null;
}

/** A prompt, variant or option of a locked question may not be created, changed or deleted. */
export function childLockProblem(status) {
  return LOCKED_STATUSES.includes(status) ? LOCK_TEXT(status) : null;
}

/** True when a Directus O2M payload value carries any change (array form or {create, update, delete} form). */
export function nestedChanges(value) {
  if (value === undefined || value === null) return false;
  if (Array.isArray(value)) return true;
  if (typeof value === 'object')
    return ['create', 'update', 'delete'].some((k) => Array.isArray(value[k]) && value[k].length > 0);
  return false;
}

/**
 * A save that moves a question to review or approval must not also change its prompts or variants: the status check
 * reads what is stored, so the content is saved first and the status changed in a second save.
 */
export function mixedSaveProblem(payload) {
  if (!payload || !['in_review', 'approved'].includes(payload.status)) return null;
  return NESTED_KEYS.some((k) => nestedChanges(payload[k]))
    ? '請先儲存題幹、選項或答案的修改，再另外變更狀態送審或核准。'
    : null;
}

const blank = (s) => !String(s ?? '').trim();

/**
 * Structure problems of one question, checked when it is sent to review or approved (drafts may be incomplete while
 * they are edited). rows = { prompts, variants, options } belonging to the question.
 */
export function structureProblems({ prompts = [], variants = [], options = [] }) {
  const problems = [];
  if (!prompts.length) problems.push('至少要有一個題幹');
  for (const p of prompts) {
    if (p.type === 'TEXT' && blank(p.text)) problems.push('文字題幹不能是空白');
    if ((p.type === 'IMAGE' || p.type === 'IMAGE_TEXT') && !p.media) problems.push('圖片題幹要選一張題目媒體');
  }
  if (!variants.length) problems.push('至少要有一個作答變體（選擇題或填空題）');
  const promptIds = new Set(prompts.map((p) => String(p.id)));
  variants.forEach((v, i) => {
    const label = `第 ${i + 1} 個作答變體`;
    if (v.prompt && !promptIds.has(String(v.prompt))) problems.push(`${label}指向不屬於這一題的題幹`);
    if (v.answer_mode === 'MULTIPLE_CHOICE') {
      const opts = options.filter((o) => String(o.variant) === String(v.id));
      if (opts.length !== OPTION_KEYS.length)
        problems.push(`${label}（選擇題）要剛好 ${OPTION_KEYS.length} 個選項，現在有 ${opts.length} 個`);
      const correct = opts.filter((o) => o.correct === true).length;
      if (correct !== 1) problems.push(`${label}（選擇題）要剛好 1 個正確選項，現在有 ${correct} 個`);
      const keys = opts.map((o) => o.option_key);
      if (new Set(keys).size !== keys.length || keys.some((k) => !OPTION_KEYS.includes(k)))
        problems.push(`${label}（選擇題）的選項代號要是 ${OPTION_KEYS.join('、')} 各一個`);
      if (opts.some((o) => blank(o.text))) problems.push(`${label}（選擇題）有空白的選項`);
      const texts = opts.map((o) => String(o.text ?? '').trim());
      if (new Set(texts).size !== texts.length) problems.push(`${label}（選擇題）有重複的選項文字`);
    } else if (v.answer_mode === 'TEXT_ENTRY') {
      if (blank(v.canonical)) problems.push(`${label}（填空題）要填標準答案`);
    } else {
      problems.push(`${label}沒有選作答方式`);
    }
  });
  return problems;
}

export function structureText(problems) {
  return problems.length ? `這一題還不能送審或核准：${problems.join('；')}` : null;
}

/** The list preview of a question: its first prompt's text, or a marker for a picture-only prompt. */
export function promptPreview(prompts = []) {
  const sorted = [...prompts].sort((a, b) => String(a.id ?? '').localeCompare(String(b.id ?? '')));
  const withText = sorted.find((p) => !blank(p.text));
  if (withText) return clip(String(withText.text).replace(/\s+/g, ' ').trim());
  return sorted.length ? '（圖片題）' : null;
}

const clip = (s) => (s.length > PREVIEW_MAX ? `${s.slice(0, PREVIEW_MAX - 1)}…` : s);
// four options need more room than a prompt preview (ka_variants.answer_preview holds 255)
export const ANSWER_PREVIEW_MAX = 200;
const clipAnswer = (s) => (s.length > ANSWER_PREVIEW_MAX ? `${s.slice(0, ANSWER_PREVIEW_MAX - 1)}…` : s);

/** The answer shown for one variant in the question page: the correct option, or the text answer. */
export function answerPreview(variant, options = []) {
  if (variant.answer_mode === 'MULTIPLE_CHOICE') {
    const mine = options.filter((o) => String(o.variant) === String(variant.id));
    const correct = mine.filter((o) => o.correct === true);
    if (!mine.length) return '（還沒有選項）';
    if (correct.length !== 1) return correct.length ? '（正解不只一個）' : '（還沒有勾選正解）';
    // every option, keys shown upper-case (stored a–d), the correct one marked (Owner, 2026-12-19)
    const all = [...mine]
      .sort((a, b) => String(a.option_key).localeCompare(String(b.option_key)))
      .map(
        (o) =>
          `${String(o.option_key).toUpperCase()}. ${String(o.text ?? '').trim()}${o.correct === true ? '（正解）' : ''}`,
      )
      .join('　');
    return clipAnswer(`選擇題｜${all}`);
  }
  if (variant.answer_mode === 'TEXT_ENTRY') {
    if (blank(variant.canonical)) return '（還沒有標準答案）';
    const n = Array.isArray(variant.aliases) ? variant.aliases.length : 0;
    return clip(`填空｜答案：${String(variant.canonical).trim()}${n ? `（另有 ${n} 個同義答案）` : ''}`);
  }
  return null;
}

/** Why a revision request cannot be carried out, or null. */
export function revisionProblem(question) {
  if (!question) return '找不到這一題';
  if (!REVISABLE_STATUSES.includes(question.status))
    return `這一題是「${question.status}」狀態，可以直接編輯，不需要改版`;
  return null;
}

/** The change a revision makes: back to draft, next version label, review stamp cleared. */
export function revisionPatch(question) {
  return {
    status: 'draft',
    version: (Number(question.version) || 1) + 1,
    verified_at: null,
    reviewer: null,
  };
}

/**
 * Child rows whose parent no longer exists. They are unreachable (no question shows or publishes them) and they stop
 * Directus from adding the foreign keys, so table setup removes them before it creates the question relations.
 * rows = { questions: id[], prompts: [{id, question}], variants: [{id, question, prompt}], options: [{id, variant}] }
 */
export function orphanRows({ questions, prompts, variants, options }) {
  const q = new Set(questions.map(String));
  const deadPrompts = prompts.filter((p) => !q.has(String(p.question))).map((p) => p.id);
  const livePrompts = new Set(prompts.filter((p) => q.has(String(p.question))).map((p) => String(p.id)));
  const deadVariants = variants
    .filter((v) => !q.has(String(v.question)) || !livePrompts.has(String(v.prompt)))
    .map((v) => v.id);
  const dv = new Set(deadVariants.map(String));
  const liveVariants = new Set(variants.map((v) => String(v.id)).filter((id) => !dv.has(id)));
  const deadOptions = options.filter((o) => !liveVariants.has(String(o.variant))).map((o) => o.id);
  return { prompts: deadPrompts, variants: deadVariants, options: deadOptions };
}

/**
 * The 所屬主題 dropdown on a question: one choice per topic, its name and slug as the label and its id as the value
 * (ka_questions.topics keeps the ids). Archived topics stay selectable so a question that uses one still shows it.
 */
export function topicChoices(topics) {
  const mark = { draft: '（草稿）', archived: '（已封存）' };
  return [...topics]
    .sort(
      (a, b) => (a.sort ?? 0) - (b.sort ?? 0) || String(a.name ?? '').localeCompare(String(b.name ?? ''), 'zh-Hant'),
    )
    .map((t) => ({ text: `${t.name ?? t.slug}（${t.slug}）${mark[t.status] ?? ''}`, value: String(t.id) }));
}
