// Browser CSV import of draft questions (KI-QB-01, T02A-03). The editor pastes a sheet into ka_question_imports; the
// API checks it with the authoring validator (POST /internal/question-drafts/check); this file turns the checked
// questions into CMS rows. Every row is a DRAFT with no reviewer and no verification date (the fields are left out, so
// the editor's own permissions, which do not reach them, accept the row): approval stays a named reviewer's step in the CMS. Pure functions only; index.js does the reads and writes.
import { derivedUuid } from './manifest.js';

export const OPTION_KEYS = ['a', 'b', 'c', 'd'];

/** Same fact family → same uuid on every import, so families group across sheets. */
export const factFamilyUuid = (name) => derivedUuid('fact-family', name);

export const isImagePrompt = (q) => q.promptType === 'IMAGE' || q.promptType === 'IMAGE_TEXT';

/** The answer a question is about: the typed canonical answer, else the correct option. */
const answerOf = (q) => q.text?.canonical ?? q.mc?.options?.[q.mc.correctIndex] ?? '';
export const normalizedAnswer = (s) =>
  String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, '');
const normAnswer = normalizedAnswer;

/**
 * Image questions are told apart by their picture (most of them say only 「這是什麼？」): the same picture with the
 * same answer in the same topics is the same question.
 */
export const imageQuestionKey = (sha256, answer, topicSlugs) =>
  `${sha256}|${normAnswer(answer)}|${[...topicSlugs].sort().join(',')}`;

/** Index keys of an image question already in the CMS: its answer in a topic, and its picture in a topic. */
export const imageAnswerKey = (slug, answer) => `${slug}|${normAnswer(answer)}`;
export const imagePictureKey = (sha256, slug) => `${sha256}|${slug}`;

/**
 * The image questions already in the CMS that an import is checked against (index.js builds it):
 *   keys:      imageQuestionKey values (same picture, answer and topics)
 *   byAnswer:  imageAnswerKey → Set of fact_family_id: two AIs who photograph the same answer for the same topic make
 *              two questions about one fact; a second photo of an answer must join that answer's fact family
 *   byPicture: imagePictureKey → Set of normalised answers: one picture cannot mean two answers in one topic
 */
export const emptyImageIndex = () => ({ keys: new Set(), byAnswer: new Map(), byPicture: new Map() });

/** A ka_media rights_ref from the sheet's licence columns. */
export const rightsRef = (m) => [m.license, m.holder, m.sourceUrl].filter(Boolean).join(' · ').slice(0, 255);

/**
 * questions: the API's checked drafts. topicIdBySlug: Map of ka_topics slug → id. existingPrompts: Set of prompt
 * texts already in ka_prompts. existingImages: Set of imageQuestionKey values of the image questions already in the
 * CMS. fileIdByName: Map of uploaded picture file name → directus_files id. Returns { problems, plan }; plan is empty
 * when there is any problem, so an import is created whole or not at all.
 */
export function planDraftImport(
  questions,
  topicIdBySlug,
  existingPrompts,
  existingImages = emptyImageIndex(),
  fileIdByName = new Map(),
) {
  // older callers passed the exact keys only
  const index = existingImages instanceof Set ? { ...emptyImageIndex(), keys: existingImages } : existingImages;
  const problems = [];
  const seen = new Set();
  for (const q of questions) {
    for (const slug of q.topics ?? [])
      if (!topicIdBySlug.has(slug))
        problems.push(`${q.key}：找不到主題 ${slug}（請先建立 ka_topics 或改用現有的 slug）`);
    if (isImagePrompt(q)) {
      if (!fileIdByName.has(q.media?.file)) problems.push(`${q.key}：資料夾裡找不到圖片 ${q.media?.file}`);
      const key = imageQuestionKey(q.media?.sha256, answerOf(q), q.topics ?? []);
      if (index.keys.has(key)) {
        problems.push(`${q.key}：CMS 已有同一張圖、同一個答案、同一主題的看圖題，未重複匯入`);
        continue;
      }
      const family = factFamilyUuid(q.factFamily);
      for (const slug of q.topics ?? []) {
        const families = index.byAnswer.get(imageAnswerKey(slug, answerOf(q)));
        if (families && [...families].some((f) => f !== family))
          problems.push(
            `${q.key}：主題 ${slug} 已有答案「${answerOf(q)}」的看圖題（另一個事實家族）。同一個答案的另一張照片請用同一個 fact_family，否則就是重複出題`,
          );
        const answers = q.media?.sha256 ? index.byPicture.get(imagePictureKey(q.media.sha256, slug)) : null;
        if (answers && [...answers].some((a) => a !== normAnswer(answerOf(q))))
          problems.push(`${q.key}：同一張圖在主題 ${slug} 已經是另一個答案的題目，一張圖不能有兩個答案`);
      }
      continue;
    }
    const text = q.prompt.trim();
    if (existingPrompts.has(text)) problems.push(`${q.key}：CMS 已有一模一樣的題幹，未重複匯入`);
    if (seen.has(text)) problems.push(`${q.key}：同一張表裡有一模一樣的題幹`);
    seen.add(text);
  }
  if (problems.length) return { problems, plan: [] };
  const plan = questions.map((q) => ({
    key: q.key,
    question: {
      version: 1,
      ...Object.fromEntries(
        ['audience', 'familiarity_score', 'knowledge_depth', 'editorial_quality_score', 'niche_tags']
          .filter((k) => q[k] !== undefined)
          .map((k) => [k, q[k]]),
      ),
      fact_family_id: factFamilyUuid(q.factFamily),
      category: q.category,
      locale: q.locale ?? 'zh-TW',
      explanation: q.explanation,
      source_text: q.source.text,
      source_url: q.source.url ?? null,
      license: q.license,
      volatile: !!q.volatile,
      origin: q.origin ?? 'HUMAN',
      topics: (q.topics ?? []).map((s) => topicIdBySlug.get(s)),
      status: 'draft',
    },
    prompt: isImagePrompt(q) ? { type: q.promptType, text: q.prompt.trim() } : { type: 'TEXT', text: q.prompt.trim() },
    ...(isImagePrompt(q)
      ? {
          media: {
            source: fileIdByName.get(q.media.file),
            kind: 'image',
            alt: q.media.alt,
            rights_ref: rightsRef(q.media),
            source_sha256: q.media.sha256,
            status: 'pending',
          },
        }
      : {}),
    variants: [
      ...(q.mc
        ? [
            {
              row: {
                answer_mode: 'MULTIPLE_CHOICE',
                difficulty: q.difficulty,
                ranked_eligible: !!q.rankedEligible,
              },
              options: q.mc.options.map((text, i) => ({
                option_key: OPTION_KEYS[i],
                text,
                correct: i === q.mc.correctIndex,
              })),
            },
          ]
        : []),
      ...(q.text
        ? [
            {
              row: {
                answer_mode: 'TEXT_ENTRY',
                difficulty: q.difficulty,
                ranked_eligible: !!q.rankedEligible,
                canonical: q.text.canonical,
                aliases: q.text.aliases ?? [],
                negatives: q.text.negatives ?? [],
                profile: q.text.profile ?? 'default-v1',
              },
              options: [],
            },
          ]
        : []),
    ],
  }));
  return { problems: [], plan };
}

/** The import row's report, in the editor's language. check: the API answer. */
export function importReport(check, created, extra = []) {
  const lines = [];
  if (created !== null)
    lines.push(`已建立 ${created} 題草稿（狀態 draft）。請審稿人查證後填寫查證日期與審稿人，再核准。`);
  else lines.push(`沒有建立任何題目：請修正下列問題後，新增一筆匯入再試。`);
  if (check) lines.push(`共 ${check.rows} 列，錯誤 ${check.errors}，提醒 ${check.warnings}。`);
  for (const p of extra) lines.push(`✗ ${p}`);
  for (const p of check?.problems ?? []) {
    const at = p.line ? `第 ${p.line} 列` : '整張表';
    lines.push(`${p.level === 'error' ? '✗' : '!'} ${at}${p.key ? ` ${p.key}` : ''}：${p.message}`);
  }
  return lines.slice(0, 300).join('\n');
}
