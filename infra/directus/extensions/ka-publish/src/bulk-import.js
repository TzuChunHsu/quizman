// A whole question bank in one CSV file (ADR 0039). A pasted sheet stops at 500 rows; this takes the uploaded file in
// parts of 400 rows, each checked by the API and written in its own transaction, so a CMS that sleeps or restarts
// halfway loses nothing: importing the same file again skips every question that is already there.
import { LENGTH_TEXT, readable, writingProblem } from './question-length.js';
import { randomUUID } from 'node:crypto';
import questionRewrites from './question-rewrites.json' with { type: 'json' };
import { rewriter } from './question-rewrites.js';
import { factFamilyUuid, isImagePrompt, planDraftImport, rightsRef } from './drafts.js';
import { driveId, PICTURE_BATCH, pictureRows, pictureStandIns } from './picture-import.js';

export const PART_ROWS = 400;
export const OWNER_BULK_REVIEWER = 'Owner 批次核准';
/** Ranked play gives 15 seconds, so only questions that can be read in that time enter it. */
export const RANKED_READABLE = { prompt: 70, option: 16 };

/** Split a CSV into parts that each keep the header; quoted fields may hold commas and line breaks. */
export function csvParts(text, rows = PART_ROWS) {
  const src = text.replace(/^\uFEFF/, '');
  const records = [];
  let start = 0;
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '"') quoted = !quoted;
    else if (c === '\n' && !quoted) {
      const line = src.slice(start, i).replace(/\r$/, '');
      if (line.trim()) records.push(line);
      start = i + 1;
    }
  }
  const last = src.slice(start).replace(/\r$/, '');
  if (last.trim()) records.push(last);
  const [header, ...body] = records;
  const parts = [];
  for (let i = 0; i < body.length; i += rows) parts.push([header, ...body.slice(i, i + rows)].join('\n'));
  return { rows: body.length, parts };
}

export const rankedReadable = (q) =>
  !!q.mc &&
  [...q.prompt].length <= RANKED_READABLE.prompt &&
  q.mc.options.every((o) => [...o].length <= RANKED_READABLE.option);

/** Rows of one part, ready for a bulk insert. `ranked` marks the readable multiple-choice variants. */
export function bulkRows(plan, questions, { ranked, now, previews, mediaIds }) {
  const out = { questions: [], prompts: [], variants: [], options: [] };
  plan.forEach((item, i) => {
    const q = questions[i];
    const question = randomUUID();
    const prompt = randomUUID();
    const variants = item.variants.map((v) => ({
      id: randomUUID(),
      question,
      prompt,
      ...v.row,
      ranked_eligible: ranked && v.row.answer_mode === 'MULTIPLE_CHOICE' && rankedReadable(q),
      ...(v.row.aliases ? { aliases: JSON.stringify(v.row.aliases) } : {}),
      ...(v.row.negatives ? { negatives: JSON.stringify(v.row.negatives) } : {}),
    }));
    const options = item.variants.flatMap((v, n) =>
      v.options.map((o) => ({ id: randomUUID(), variant: variants[n].id, ...o })),
    );
    for (const v of variants) v.answer_preview = previews.answer(v, options);
    out.questions.push({
      id: question,
      ...item.question,
      region: 'TW',
      topics: JSON.stringify(item.question.topics),
      ...(item.question.niche_tags ? { niche_tags: JSON.stringify(item.question.niche_tags) } : {}),
      status: 'approved',
      reviewer: OWNER_BULK_REVIEWER,
      verified_at: now,
      prompt_preview: previews.prompt([item.prompt]),
    });
    out.prompts.push({ id: prompt, question, ...item.prompt, ...(mediaIds ? { media: mediaIds[i] } : {}) });
    out.variants.push(...variants);
    out.options.push(...options);
  });
  return out;
}

/**
 * deps: { database, check(csv, images), topics (official catalogue), previews, progress(text), storePicture(bytes),
 *         shrinker() → shrink(bytes) }
 * Returns { created, skipped, ranked, retired, problems }. Nothing is retired unless every part went in.
 */
export async function importBank(csv, { ranked = false, retireExisting = false }, deps) {
  const { database, check, topics: catalogue, previews, progress } = deps;
  const { rows, parts } = csvParts(csv);
  const now = new Date();
  const result = {
    rows,
    created: 0,
    skipped: 0,
    tooLong: 0,
    refused: [],
    ranked: 0,
    retired: 0,
    topics: 0,
    pictures: 0,
    pictureBytes: 0,
    left: [],
    problems: [],
  };
  if (!parts.length) return { ...result, problems: ['檔案裡沒有題目'] };

  // check everything first, so a broken file changes nothing
  const checked = [];
  for (const [n, part] of parts.entries()) {
    await progress(`檢查中：第 ${n + 1} / ${parts.length} 批`);
    const r = await check(part, pictureStandIns(part));
    if (!r.ok) return { ...result, problems: [`第 ${n + 1} 批檢查服務沒有回應：${r.error?.message ?? r.status}`] };
    if (!r.data.ok)
      for (const p of (r.data.problems ?? []).filter((x) => x.level === 'error').slice(0, 40))
        result.problems.push(`第 ${(p.line ?? 1) + n * PART_ROWS} 列${p.key ? ` ${p.key}` : ''}：${p.message}`);
    checked.push(r.data.questions ?? []);
  }
  // columns that hold 255 characters in the CMS
  for (const q of checked.flat())
    for (const [label, value] of [
      ['source_url', q.source?.url],
      ['source_text', q.source?.text],
    ])
      if (value && value.length > 255) result.problems.push(`${q.key}：${label} 超過 255 個字`);
  for (const q of checked.flat())
    if (isImagePrompt(q) && !driveId(q.media?.file))
      result.problems.push(`${q.key}：整批匯入的圖片要寫成 drive/<Google 雲端檔案 ID>.webp`);
  if (result.problems.length) return { ...result, problems: result.problems.slice(0, 40) };

  const before = retireExisting ? await database('ka_questions').where({ status: 'approved' }).pluck('id') : [];
  const topicRows = await database('ka_topics').select('id', 'slug', 'status');
  const bySlug = new Map(topicRows.map((t) => [t.slug, t.id]));
  const used = new Set(checked.flat().flatMap((q) => q.topics ?? []));
  const missing = catalogue.filter((t) => used.has(t.slug) && !bySlug.has(t.slug));
  for (const t of missing) {
    const id = randomUUID();
    await database('ka_topics').insert({
      id,
      slug: t.slug,
      name: t.name,
      description: t.description,
      category: t.category,
      sort: t.sort,
      featured_rank: t.featured_rank ?? null,
      answer_modes: JSON.stringify(['MULTIPLE_CHOICE']),
      status: 'approved',
    });
    bySlug.set(t.slug, id);
    result.topics++;
  }

  const kept = new Set();
  const shorten = rewriter(questionRewrites);
  const save = async (data) => {
    await database.transaction(async (trx) => {
      for (const [table, list] of [
        ['ka_media', data.media ?? []],
        ['ka_questions', data.questions],
        ['ka_prompts', data.prompts],
        ['ka_variants', data.variants],
        ['ka_options', data.options],
      ])
        if (list.length) await trx.batchInsert(table, list, 200);
    });
  };
  for (const all of checked) {
    // a prompt that was shortened since is recognised by its new text, so the same file adds nothing twice
    const questions = all.filter((q) => !isImagePrompt(q)).map((q) => ({ ...q, prompt: shorten(q.prompt.trim()) }));
    const texts = questions.map((q) => q.prompt.trim());
    const have = new Map();
    // only live and draft questions count as present: a retired one may come back in a new bank
    for (const p of await database('ka_prompts as p')
      .join('ka_questions as q', 'q.id', 'p.question')
      .whereIn('p.text', texts)
      .whereNot('q.status', 'retired')
      .select('p.text', 'p.question'))
      have.set(p.text, p.question);
    for (const id of have.values()) kept.add(id);
    const missing = questions.filter((q) => !have.has(q.prompt.trim()));
    result.skipped += questions.length - missing.length;
    // the writing rules hold for new questions only
    const fresh = missing.filter((q) => {
      const problem = writingProblem(q.prompt, q.mc?.options, q.mc?.correctIndex);
      if (problem) result.refused.push(`${q.key}：${problem}`);
      return !problem;
    });
    if (fresh.length) {
      const { problems, plan } = planDraftImport(fresh, bySlug, new Set());
      if (problems.length) return { ...result, problems: problems.slice(0, 40) };
      const data = bulkRows(plan, fresh, { ranked, now, previews });
      await save(data);
      result.created += fresh.length;
      result.tooLong += fresh.filter(
        (q) => !readable(q.prompt, q.mc?.options) && !(q.text && readable(q.prompt)),
      ).length;
      result.ranked += data.variants.filter((v) => v.ranked_eligible).length;
    }
    await progress(`匯入中：${result.created + result.skipped} / ${rows} 題`);
  }

  // picture questions: small batches, because each one waits for its downloads and a stop should lose little
  const pictures = checked.flat().filter(isImagePrompt);
  if (pictures.length) {
    // many of them ask the same words, so a question that is already there is told by its fact and its topic
    const identity = (family, topicIds) => `${family}|${[...topicIds].map(String).sort().join(',')}`;
    const have = new Map(
      (
        await database('ka_questions as q')
          .join('ka_prompts as p', 'p.question', 'q.id')
          .whereIn('p.type', ['IMAGE', 'IMAGE_TEXT'])
          .whereNot('q.status', 'retired')
          .select('q.id', 'q.fact_family_id', 'q.topics')
      ).map((q) => [identity(q.fact_family_id, asList(q.topics)), q.id]),
    );
    const known = new Map(
      (
        await database('ka_media')
          .where({ status: 'approved' })
          .whereNotNull('object_key')
          .select('id', 'alt', 'source_sha256', 'sha256')
      ).flatMap((m) => [
        [m.sha256, m],
        [m.source_sha256 ?? m.sha256, m],
      ]),
    );
    const fresh = [];
    for (const q of pictures) {
      const key = identity(
        factFamilyUuid(q.factFamily),
        (q.topics ?? []).map((t) => bySlug.get(t)),
      );
      const id = have.get(key);
      if (id) {
        result.skipped++;
        if (id !== true) kept.add(id);
      } else {
        have.set(key, true);
        fresh.push(q);
      }
    }
    const files = new Map(fresh.map((q) => [q.media.file, null]));
    const { problems } = planDraftImport(fresh, bySlug, new Set(), undefined, files);
    if (problems.length) return { ...result, problems: problems.slice(0, 40) };
    // without the image library nothing is stored: full-size pictures would be a cost for every player
    const shrink = fresh.length ? deps.shrinker() : null;
    for (let i = 0; i < fresh.length; i += PICTURE_BATCH) {
      const got = await pictureRows(fresh.slice(i, i + PICTURE_BATCH), {
        known,
        store: deps.storePicture,
        shrink,
        ...(deps.download ? { download: deps.download } : {}),
        newId: randomUUID,
        rightsRef,
      });
      result.left.push(...got.left);
      if (got.questions.length) {
        const { plan } = planDraftImport(got.questions, bySlug, new Set(), undefined, files);
        await save({
          ...bulkRows(plan, got.questions, { ranked, now, previews, mediaIds: got.mediaIds }),
          media: got.media,
        });
        result.created += got.questions.length;
        result.pictures += got.questions.length;
        result.pictureBytes += got.media.reduce((n, m) => n + m.bytes, 0);
      }
      await progress(`匯入圖片題：${Math.min(i + PICTURE_BATCH, fresh.length)} / ${fresh.length} 題`);
    }
  }

  if (retireExisting) {
    const old = before.filter((id) => !kept.has(id));
    for (let i = 0; i < old.length; i += 1000)
      await database('ka_questions')
        .whereIn('id', old.slice(i, i + 1000))
        .update({ status: 'retired' });
    result.retired = old.length;
    // a topic with no live question left would show up empty
    const live = new Set(
      (await database('ka_questions').where({ status: 'approved' }).pluck('topics')).flatMap(asList),
    );
    const empty = topicRows.filter((t) => t.status === 'approved' && !live.has(t.id)).map((t) => t.id);
    if (empty.length) await database('ka_topics').whereIn('id', empty).update({ status: 'archived' });
  }
  return result;
}

const asList = (v) => (Array.isArray(v) ? v : typeof v === 'string' ? JSON.parse(v) : []);

export function bankReport(r) {
  if (r.problems.length)
    return [
      r.created
        ? `已匯入 ${r.created} 題後停止。修正後再匯入同一個檔案，已經有的題目會自動略過。`
        : '沒有匯入任何題目。',
      ...r.problems.map((p) => `✗ ${p}`),
    ].join('\n');
  return [
    `完成：共 ${r.rows} 題，新增 ${r.created} 題，略過已經有的 ${r.skipped} 題。`,
    r.pictures
      ? `其中看圖題 ${r.pictures} 題，圖片壓縮後共 ${Math.ceil(r.pictureBytes / 1_000_000)} MB，已存進媒體庫並核准。`
      : '',
    r.left?.length
      ? `有 ${r.left.length} 題的圖片不能用，沒有匯入：\n${r.left.slice(0, 40).join('\n')}${r.left.length > 40 ? '\n……' : ''}`
      : '',
    r.refused?.length
      ? `有 ${r.refused.length} 題不符合出題規則，沒有匯入。改好後再匯入同一個檔案就會補上：\n${r.refused.slice(0, 40).join('\n')}${r.refused.length > 40 ? '\n……' : ''}`
      : '',
    r.tooLong ? `有 ${r.tooLong} 題超過字數標準（${LENGTH_TEXT}），已匯入但不會上架，縮短後才會出現。` : '',
    r.topics ? `新增主題 ${r.topics} 個。` : '',
    r.ranked
      ? `可進選擇題排位的有 ${r.ranked} 題（題目 ${RANKED_READABLE.prompt} 字以內、選項 ${RANKED_READABLE.option} 字以內）。`
      : '',
    r.retired ? `下架原本的題目 ${r.retired} 題（狀態改為「已下架」，沒有刪除，可以再改回來）。` : '',
    '建立一筆發布並核准後，玩家才會看到。',
  ]
    .filter(Boolean)
    .join('\n');
}
