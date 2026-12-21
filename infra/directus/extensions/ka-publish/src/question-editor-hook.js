// Runtime wiring of the question editor (src/question-editor.js holds the rules and is unit tested).
//
//   - locks: a prompt, variant or option of an approved or retired question cannot be created, changed or deleted,
//     and the question's own content fields cannot change, by any signed-in user (administrators included, since an
//     in-place edit would skip review); the system context (setup, import, revision) is not checked;
//   - submit check: moving a question to in_review or approved needs a complete structure (structureProblems);
//   - a new variant without a prompt is attached to its question's first prompt;
//   - previews: ka_questions.prompt_preview and ka_variants.answer_preview are rewritten after every change of a
//     question, prompt, variant or option, and filled once on start for rows that have none;
//   - revisions: a ka_question_revisions row moves an approved or retired question back to draft (next version
//     label, review stamp cleared), inside the same transaction as the row;
//   - orphan clean-up before table setup adds the question foreign keys.
import {
  answerPreview,
  childLockProblem,
  mixedSaveProblem,
  orphanRows,
  promptPreview,
  questionContentProblem,
  revisionPatch,
  revisionProblem,
  structureProblems,
  structureText,
  topicChoices,
} from './question-editor.js';

export const REVISION_COLLECTION = 'ka_question_revisions';
const CHILDREN = ['ka_prompts', 'ka_variants', 'ka_options'];
const CHUNK = 500;

const chunks = (ids) => {
  const out = [];
  for (let i = 0; i < ids.length; i += CHUNK) out.push(ids.slice(i, i + CHUNK));
  return out;
};
const uniq = (xs) => [...new Set(xs.filter(Boolean).map(String))];

export function mountQuestionEditor({ filter, action, services, getSchema, logger, refuse }) {
  const { ItemsService } = services;
  // system-context service (no accountability), optionally inside the request's transaction
  const sys = async (collection, context) =>
    new ItemsService(collection, {
      schema: context?.schema ?? (await getSchema()),
      ...(context?.database ? { knex: context.database } : {}),
    });
  const signedIn = (context) => Boolean(context?.accountability?.user);

  async function readIn(collection, field, ids, fields, context) {
    const out = [];
    const s = await sys(collection, context);
    for (const part of chunks(uniq(ids)))
      out.push(...(await s.readByQuery({ limit: -1, fields, filter: { [field]: { _in: part } } })));
    return out;
  }

  // question ids for rows of a child collection
  async function questionsOf(collection, ids, context) {
    if (!ids?.length) return [];
    if (collection === 'ka_options') {
      const opts = await readIn('ka_options', 'id', ids, ['variant'], context);
      const vs = await readIn(
        'ka_variants',
        'id',
        opts.map((o) => o.variant),
        ['question'],
        context,
      );
      return uniq(vs.map((v) => v.question));
    }
    return uniq((await readIn(collection, 'id', ids, ['question'], context)).map((r) => r.question));
  }

  async function statusesOf(questionIds, context) {
    const rows = await readIn('ka_questions', 'id', questionIds, ['id', 'status'], context);
    return new Map(rows.map((r) => [String(r.id), r.status]));
  }

  const lockedProblem = async (questionIds, context) => {
    const statuses = await statusesOf(questionIds, context);
    for (const id of questionIds) {
      const p = childLockProblem(statuses.get(String(id)));
      if (p) return p;
    }
    return null;
  };

  // ------------------------------------------------------------------ locks on prompts, variants, options
  for (const collection of CHILDREN) {
    filter(`${collection}.items.create`, async (payload, _meta, context) => {
      let parent = [];
      if (collection === 'ka_options') {
        if (payload?.variant) parent = await questionsOf('ka_variants', [payload.variant], context);
      } else if (payload?.question) parent = [String(payload.question)];
      if (signedIn(context)) {
        const problem = await lockedProblem(parent, context);
        if (problem) throw refuse(problem);
      }
      if (collection === 'ka_variants' && payload?.question && !payload.prompt) {
        const [first] = await (
          await sys('ka_prompts', context)
        ).readByQuery({
          limit: 1,
          fields: ['id'],
          sort: ['id'],
          filter: { question: { _eq: payload.question } },
        });
        if (!first) throw refuse('這一題還沒有題幹：請先新增題幹並儲存，再新增作答變體');
        return { ...payload, prompt: first.id };
      }
      return payload;
    });
    filter(`${collection}.items.update`, async (payload, meta, context) => {
      if (!signedIn(context)) return payload;
      const ids = [...(await questionsOf(collection, meta?.keys ?? [], context))];
      // moving a row to another question needs that question to be open too
      if (collection !== 'ka_options' && payload?.question) ids.push(String(payload.question));
      if (collection === 'ka_options' && payload?.variant)
        ids.push(...(await questionsOf('ka_variants', [payload.variant], context)));
      const problem = await lockedProblem(uniq(ids), context);
      if (problem) throw refuse(problem);
      return payload;
    });
    filter(`${collection}.items.delete`, async (keys, _meta, context) => {
      const qs = await questionsOf(collection, keys ?? [], context);
      remember(collection, keys, qs);
      if (!signedIn(context)) return keys;
      const problem = await lockedProblem(qs, context);
      if (problem) throw refuse(problem);
      return keys;
    });
  }

  // ------------------------------------------------------------------ question content lock and submit check
  filter('ka_questions.items.update', async (payload, meta, context) => {
    if (!signedIn(context)) return payload;
    const mixed = mixedSaveProblem(payload);
    if (mixed) throw refuse(mixed);
    const keys = meta?.keys ?? [];
    const statuses = await statusesOf(keys, context);
    for (const id of keys) {
      const p = questionContentProblem(statuses.get(String(id)), payload);
      if (p) throw refuse(p);
    }
    if (['in_review', 'approved'].includes(payload?.status)) {
      for (const part of chunks(uniq(keys))) await checkStructures(part, context);
    }
    return payload;
  });
  filter('ka_questions.items.create', async (payload, _meta, context) => {
    // a question created as in_review/approved in one save has its children in the same payload; refuse rather than
    // check a structure that is not stored yet
    if (signedIn(context) && ['in_review', 'approved'].includes(payload?.status))
      throw refuse('新題目請先存成草稿（draft），補齊題幹與答案後再送審或核准。');
    return payload;
  });

  async function checkStructures(ids, context) {
    const prompts = await readIn('ka_prompts', 'question', ids, ['id', 'question', 'type', 'text', 'media'], context);
    const variants = await readIn(
      'ka_variants',
      'question',
      ids,
      ['id', 'question', 'prompt', 'answer_mode', 'canonical'],
      context,
    );
    const options = variants.length
      ? await readIn(
          'ka_options',
          'variant',
          variants.map((v) => v.id),
          ['id', 'variant', 'option_key', 'text', 'correct'],
          context,
        )
      : [];
    // Keep each question isolated even when a variant references another question's prompt.
    const byQuestion = new Map(ids.map((id) => [id, { prompts: [], variants: [], options: [] }]));
    const byVariant = new Map();
    for (const p of prompts) byQuestion.get(String(p.question)).prompts.push(p);
    for (const v of variants) {
      const group = byQuestion.get(String(v.question));
      group.variants.push(v);
      byVariant.set(String(v.id), group);
    }
    for (const o of options) byVariant.get(String(o.variant)).options.push(o);
    for (const [id, group] of byQuestion) {
      const text = structureText(structureProblems(group));
      if (text) throw refuse(`${id}: ${text}`);
    }
  }

  // ------------------------------------------------------------------ previews
  const deleted = new Map(); // `${collection}|${key}` → question ids, from the delete filter to the delete action
  function remember(collection, keys, qs) {
    for (const k of keys ?? []) deleted.set(`${collection}|${k}`, qs);
    if (deleted.size > 10_000) deleted.clear();
  }
  const takeDeleted = (collection, keys) => {
    const out = [];
    for (const k of keys ?? []) {
      out.push(...(deleted.get(`${collection}|${k}`) ?? []));
      deleted.delete(`${collection}|${k}`);
    }
    return uniq(out);
  };

  /** Rewrite the previews of these questions and their variants (system context, no events). */
  async function refresh(questionIds) {
    const ids = uniq(questionIds);
    if (!ids.length) return 0;
    const questions = await readIn('ka_questions', 'id', ids, ['id', 'prompt_preview'], null);
    const prompts = await readIn('ka_prompts', 'question', ids, ['id', 'question', 'text'], null);
    const variants = await readIn(
      'ka_variants',
      'question',
      ids,
      ['id', 'question', 'answer_mode', 'canonical', 'aliases', 'answer_preview'],
      null,
    );
    const options = variants.length
      ? await readIn(
          'ka_options',
          'variant',
          variants.map((v) => v.id),
          ['id', 'variant', 'option_key', 'text', 'correct'],
          null,
        )
      : [];
    const qs = await sys('ka_questions');
    const vs = await sys('ka_variants');
    let n = 0;
    for (const q of questions) {
      const want = promptPreview(prompts.filter((p) => String(p.question) === String(q.id)));
      if ((q.prompt_preview ?? null) !== want) {
        await qs.updateOne(q.id, { prompt_preview: want }, { emitEvents: false });
        n++;
      }
    }
    for (const v of variants) {
      const want = answerPreview(v, options);
      if ((v.answer_preview ?? null) !== want) {
        await vs.updateOne(v.id, { answer_preview: want }, { emitEvents: false });
        n++;
      }
    }
    return n;
  }
  const later = (what, fn) =>
    fn().catch((e) => logger.warn(`ka-publish question previews (${what}) not updated: ${e?.message ?? e}`));

  action('ka_questions.items.create', ({ key }) => later('question', () => refresh([key])));
  action('ka_questions.items.update', ({ keys }) => later('question', () => refresh(keys ?? [])));
  for (const collection of CHILDREN) {
    action(`${collection}.items.create`, ({ key }) =>
      later(collection, async () => refresh(await questionsOf(collection, [key]))),
    );
    action(`${collection}.items.update`, ({ keys }) =>
      later(collection, async () => refresh(await questionsOf(collection, keys ?? []))),
    );
    action(`${collection}.items.delete`, ({ keys, payload }) =>
      later(collection, async () => refresh(takeDeleted(collection, keys ?? payload ?? []))),
    );
  }

  /** Fill previews once for questions and variants that have none (questions made before this field existed). */
  async function backfill() {
    const ids = new Set();
    const q = await sys('ka_questions');
    for (const r of await q.readByQuery({ limit: -1, fields: ['id'], filter: { prompt_preview: { _null: true } } }))
      ids.add(String(r.id));
    const v = await sys('ka_variants');
    for (const r of await v.readByQuery({
      limit: -1,
      fields: ['question'],
      // missing, or in the format before the 2026-12-19 one that names the answer mode (選擇題｜ / 填空｜)
      filter: {
        _or: [
          { answer_preview: { _null: true } },
          // multiple choice showed only the correct option before it listed all four
          { answer_preview: { _starts_with: '選擇題｜正解 ' } },
          {
            _and: [
              { answer_preview: { _nstarts_with: '選擇題｜' } },
              { answer_preview: { _nstarts_with: '填空｜' } },
              { answer_preview: { _nstarts_with: '（' } },
            ],
          },
        ],
      },
    }))
      if (r.question) ids.add(String(r.question));
    const n = await refresh([...ids]);
    if (n) logger.info(`ka-publish question previews: ${n} filled`);
    return n;
  }

  // ------------------------------------------------------------------ revisions
  filter(`${REVISION_COLLECTION}.items.create`, async (payload, _meta, context) => {
    const id = payload?.question;
    const qs = await sys('ka_questions', context);
    const question = id ? await qs.readOne(id, { fields: ['id', 'status', 'version'] }).catch(() => null) : null;
    const problem = revisionProblem(question);
    if (problem) throw refuse(problem);
    await qs.updateOne(question.id, revisionPatch(question), { emitEvents: false });
    return payload;
  });
  action(`${REVISION_COLLECTION}.items.create`, ({ key, payload }) =>
    later('revision', async () => {
      const q = await (await sys('ka_questions')).readOne(payload.question, { fields: ['version', 'status'] });
      await (
        await sys(REVISION_COLLECTION)
      ).updateOne(
        key,
        {
          status: 'done',
          from_version: q.version - 1,
          to_version: q.version,
          report: `題目已回到草稿（v${q.version - 1} → v${q.version}），查證日期與審稿人已清空。修改題幹、選項或答案後，填上查證日期與審稿人再送審、核准；下一次發布內容版本時玩家才會看到新內容，在那之前遊戲仍使用舊版本。`,
        },
        { emitEvents: false },
      );
    }),
  );

  // ------------------------------------------------------------------ orphan clean-up (table setup)
  /**
   * Remove child rows whose parent is gone and clear prompt media that points at a missing ka_media row, so Directus
   * can add the foreign keys. Only runs while a question relation is still missing. Returns the counts.
   */
  async function cleanOrphans(currentRelations) {
    const have = (c, f) => currentRelations.some((r) => r.collection === c && r.field === f);
    const wanted = [
      ['ka_prompts', 'question'],
      ['ka_prompts', 'media'],
      ['ka_variants', 'question'],
      ['ka_variants', 'prompt'],
      ['ka_options', 'variant'],
    ];
    if (wanted.every(([c, f]) => have(c, f))) return null;
    const schema = await getSchema();
    if (!['ka_questions', ...CHILDREN].every((c) => schema.collections?.[c])) return null;
    const all = async (c, fields) => (await sys(c)).readByQuery({ limit: -1, fields });
    const dead = orphanRows({
      questions: (await all('ka_questions', ['id'])).map((r) => r.id),
      prompts: await all('ka_prompts', ['id', 'question']),
      variants: await all('ka_variants', ['id', 'question', 'prompt']),
      options: await all('ka_options', ['id', 'variant']),
    });
    for (const part of chunks(dead.options)) await (await sys('ka_options')).deleteMany(part, { emitEvents: false });
    for (const part of chunks(dead.variants)) await (await sys('ka_variants')).deleteMany(part, { emitEvents: false });
    for (const part of chunks(dead.prompts)) await (await sys('ka_prompts')).deleteMany(part, { emitEvents: false });
    let media = 0;
    if (schema.collections?.ka_media && !have('ka_prompts', 'media')) {
      const known = new Set((await all('ka_media', ['id'])).map((r) => String(r.id)));
      const dangling = (await all('ka_prompts', ['id', 'media']))
        .filter((p) => p.media && !known.has(String(p.media)))
        .map((p) => p.id);
      for (const part of chunks(dangling))
        await (await sys('ka_prompts')).updateMany(part, { media: null }, { emitEvents: false });
      media = dangling.length;
    }
    const counts = {
      options: dead.options.length,
      variants: dead.variants.length,
      prompts: dead.prompts.length,
      media,
    };
    if (Object.values(counts).some(Boolean))
      logger.warn(
        `ka-publish question setup: removed rows whose question no longer exists (prompts ${counts.prompts}, variants ${counts.variants}, options ${counts.options}); cleared ${counts.media} prompt media links to missing ka_media rows`,
      );
    return counts;
  }

  // ------------------------------------------------------------------ 所屬主題 dropdown
  // ka_questions.topics holds topic ids; the dropdown's choices are the topics, kept current when topics change
  async function syncTopicChoices() {
    const topics = await (
      await sys('ka_topics')
    ).readByQuery({ limit: -1, fields: ['id', 'name', 'slug', 'status', 'sort'] });
    const schema = await getSchema();
    if (!schema.collections?.ka_questions?.fields?.topics) return 0;
    const fields = new services.FieldsService({ schema });
    const field = await fields.readOne('ka_questions', 'topics').catch(() => null);
    const choices = topicChoices(topics);
    const current = (options) => JSON.stringify(options?.choices ?? null) === JSON.stringify(choices);
    if (current(field?.meta?.options) && current(field?.meta?.display_options)) return 0;
    await fields.updateField('ka_questions', {
      field: 'topics',
      meta: {
        options: { ...(field?.meta?.options ?? {}), choices },
        display: 'labels',
        display_options: { ...(field?.meta?.display_options ?? {}), choices, format: false },
      },
    });
    return choices.length;
  }
  for (const event of ['create', 'update', 'delete'])
    action(`ka_topics.items.${event}`, () => later('topic choices', () => syncTopicChoices()));

  return { refresh, backfill, cleanOrphans, syncTopicChoices };
}
