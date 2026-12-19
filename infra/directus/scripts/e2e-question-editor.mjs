// Question editor on a real Directus 12.7 (src/question-editor*.js, setup.js question relations).
//
//   DIRECTUS_LOCAL_CLI=/path/to/node_modules/directus/cli.js DIRECTUS_FIXTURE_PG_PORT=54329 \
//     node infra/directus/scripts/e2e-question-editor.mjs
//
// Needs an empty local database `quizman_cms_question_editor_fixture`. Uses only the question tables (the Core
// licence caps collections), no access migrations, and the administrator account (the locks apply to it too).
//
//   A. the CMS as 1c9d1d8 left it: question relations with NO ACTION foreign keys, no previews, no revisions; a
//      question drafted, filled and approved; then one relation dropped and an orphan prompt and option added;
//   B. this version: a deactivated ka_questions is turned back on, orphans removed, every relation CASCADE, previews filled, approved content locked, a revision
//      takes the question back to draft, nested question-page saves refresh the previews, the submit check and the
//      mixed-save guard refuse, a variant without a prompt is attached, a draft question deletes with its rows;
//   C. image questions from a CSV plus a folder of pictures (ADR 0037): the import hashes the folder's pictures, sends
//      them to the API check, creates a pending ka_media row and an image prompt, and refuses the same picture with
//      the same answer and topic a second time. A synthetic upstream stands in for the signed API check.
import assert from 'node:assert/strict';
import { appendAnswers, draftRow } from '../extensions/ka-candidate-review/src/bank-core.js';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';

const cli = process.env.DIRECTUS_LOCAL_CLI;
const pgPort = Number(process.env.DIRECTUS_FIXTURE_PG_PORT);
if (!cli || !Number.isInteger(pgPort) || pgPort < 1024 || pgPort > 65535)
  throw new Error('Set DIRECTUS_LOCAL_CLI and DIRECTUS_FIXTURE_PG_PORT for a disposable local runtime.');
const DB = 'quizman_cms_question_editor_fixture';
const pgPassword = process.env.DIRECTUS_FIXTURE_PG_PASSWORD;
const temporary = await mkdtemp(join(tmpdir(), 'qa-cms-questions-'));
const port = 8063;
const cms = `http://127.0.0.1:${port}`;
const adminEmail = 'fixture-admin@example.com';
const password = randomBytes(24).toString('hex');
const KEEP = [
  'ka_questions',
  'ka_prompts',
  'ka_variants',
  'ka_options',
  'ka_media',
  'ka_question_revisions',
  'ka_survival_drafts',
  'ka_topics',
  'ka_question_imports',
];

// C. synthetic API check: records what the CMS sent and answers with one image question for the picture it named
const checks = [];
const STAFF = '3f2a9c1e-5b7d-4e21-9a0c-6d8e2f4b1a73';
// the family the synthetic check answers with; the last import switches it to a new one
let imageFamily = 'fruit-apple-photo';
const imageQuestion = (sha256) => ({
  key: 'img-1',
  factFamily: imageFamily,
  category: 'life',
  topics: ['fruit'],
  difficulty: 'EASY',
  promptType: 'IMAGE_TEXT',
  prompt: '這是什麼？',
  explanation: '這是一顆蘋果。',
  source: { text: 'e2e' },
  license: 'internal-test',
  volatile: false,
  verifiedAt: null,
  reviewer: null,
  text: { canonical: '蘋果', aliases: ['Apple'], negatives: [], profile: 'default-v1' },
  rankedEligible: false,
  locale: 'zh-TW',
  origin: 'HUMAN',
  media: {
    file: 'apple.png',
    alt: '一顆紅色水果',
    license: 'OWN',
    holder: 'e2e',
    sha256,
  },
});
const upstream = createServer(async (req, res) => {
  const parts = [];
  for await (const part of req) parts.push(part);
  res.setHeader('content-type', 'application/json');
  // the staff link check on a user save asks for the staff member's role
  if (req.url.startsWith('/internal/admin/mode')) {
    const id = new URL(req.url, 'http://x').searchParams.get('staffId');
    return res.end(
      JSON.stringify({ data: { mode: 'SINGLE_OWNER', role: id === STAFF ? 'OWNER' : null }, error: null }),
    );
  }
  if (req.url !== '/internal/question-drafts/check') {
    res.statusCode = 503;
    return res.end(JSON.stringify({ data: null, error: { code: 'UNAVAILABLE', message: 'not in this rehearsal' } }));
  }
  const input = JSON.parse(Buffer.concat(parts).toString());
  checks.push(input);
  const sha = input.images?.['apple.png'];
  res.end(
    JSON.stringify({
      data: sha
        ? { ok: true, rows: 1, errors: 0, warnings: 0, problems: [], questions: [imageQuestion(sha)] }
        : {
            ok: false,
            rows: 1,
            errors: 1,
            warnings: 0,
            problems: [{ line: 2, key: 'img-1', level: 'error', message: 'picture missing' }],
          },
      error: null,
    }),
  );
});
await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
const QUESTION_RELATIONS = [
  ['ka_prompts', 'question'],
  ['ka_variants', 'question'],
  ['ka_variants', 'prompt'],
  ['ka_options', 'variant'],
];

const sql = (query) =>
  execFileSync('psql', ['-h', '127.0.0.1', '-p', String(pgPort), '-U', 'postgres', '-d', DB, '-tAc', query], {
    env: { ...process.env, ...(pgPassword ? { PGPASSWORD: pgPassword } : {}) },
  })
    .toString()
    .trim();

const all = JSON.parse(await readFile(resolve(import.meta.dirname, '../schema/collections.json'), 'utf8'));
/** The question tables only; `before` = what 1c9d1d8 declared (NO ACTION, no previews, no revisions, no media link). */
function schemaFor(before) {
  return all
    .filter((c) => KEEP.includes(c.collection) && !(before && c.collection === 'ka_question_revisions'))
    .map((c) => ({
      ...c,
      fields: c.fields
        .filter((f) => {
          const t = f.schema?.foreign_key_table;
          if (t && !KEEP.includes(t) && !t.startsWith('directus_')) return false;
          if (
            f.type === 'alias' &&
            !f.meta?.special?.includes('group') &&
            !['prompts', 'variants', 'options'].includes(f.field)
          )
            return false;
          if (before && ['prompt_preview', 'answer_preview'].includes(f.field)) return false;
          return true;
        })
        .map((f) => {
          if (!before) return f;
          if (c.collection === 'ka_prompts' && f.field === 'media') {
            const { relation: _r, ...rest } = f;
            return { ...rest, schema: {}, meta: { required: false } };
          }
          if (QUESTION_RELATIONS.some(([cc, ff]) => cc === c.collection && ff === f.field)) {
            const { on_delete: _d, ...relation } = f.relation;
            return { ...f, relation };
          }
          return f;
        }),
    }));
}

let directus;
let log = '';
async function stage(before) {
  const dir = join(temporary, 'extensions', 'ka-publish');
  await rm(dir, { recursive: true, force: true });
  if (process.env.DIRECTUS_FIXTURE_FROM_EMBED === '1') {
    const generated = await readFile(
      resolve(import.meta.dirname, '../../../services/cms/src/extension-files.generated.ts'),
      'utf8',
    );
    const marker = 'EXTENSION_FILES: Record<string, string> = ';
    const files = JSON.parse(generated.slice(generated.indexOf(marker) + marker.length, generated.lastIndexOf(';')));
    for (const [key, text] of Object.entries(files)) {
      if (!key.startsWith('extensions/ka-publish/') || key.includes('/schema/')) continue;
      assert.ok(/^extensions\/ka-publish\/[\w./-]+$/.test(key) && !key.includes('..'));
      await mkdir(dirname(join(temporary, key)), { recursive: true });
      await writeFile(join(temporary, key), text);
    }
  } else {
    await cp(resolve(import.meta.dirname, '../extensions/ka-publish'), dir, {
      recursive: true,
      filter: (s) => !s.includes('node_modules') && !s.includes('/schema'),
    });
  }
  await mkdir(join(dir, 'schema'), { recursive: true });
  await writeFile(join(dir, 'schema', 'collections.json'), JSON.stringify(schemaFor(before)));
  await writeFile(join(dir, 'schema', 'dashboards.json'), JSON.stringify({ dashboards: [] }));
}
const env = {
  PATH: process.env.PATH,
  HOME: temporary,
  HOST: '127.0.0.1',
  PORT: String(port),
  PUBLIC_URL: cms,
  SECRET: randomBytes(32).toString('hex'),
  DB_CLIENT: 'pg',
  DB_HOST: '127.0.0.1',
  DB_PORT: String(pgPort),
  DB_DATABASE: DB,
  DB_USER: 'postgres',
  ...(pgPassword ? { DB_PASSWORD: pgPassword } : {}),
  ADMIN_EMAIL: adminEmail,
  ADMIN_PASSWORD: password,
  EXTENSIONS_PATH: join(temporary, 'extensions'),
  TELEMETRY: 'false',
  PM2_NO_INTERACTION: 'true',
  PM2_INTERACTOR_RPC_PORT: 'tcp://127.0.0.1:1',
  KA_ACCESS_SETUP: 'false',
  KA_API_URL: 'http://127.0.0.1:' + upstream.address().port,
  KA_PUBLISH_SIGNING_SECRET: randomBytes(32).toString('hex'),
};
async function start(label) {
  log = '';
  directus = spawn(process.execPath, [resolve(cli), 'start'], { cwd: temporary, env });
  directus.stdout.on('data', (d) => (log += d));
  directus.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 90 && !/table setup: (nothing to add|\d+ changes applied)|setup failed/.test(log); i++)
    await sleep(1000);
  await sleep(1500); // the preview backfill runs right after the table setup
  assert.doesNotMatch(log, /ka-publish setup failed/, `${label}: ${log.match(/.*setup failed.*/)?.[0]}`);
  assert.match(log, /table setup/, `${label}: Directus did not finish starting`);
}
async function stop() {
  if (!directus) return;
  directus.kill();
  await new Promise((r) => directus.once('exit', r));
  directus = null;
}
let token;
async function call(method, path, body) {
  const res = await fetch(`${cms}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  return { status: res.status, data: json?.data, error: json?.errors?.[0]?.message ?? '' };
}
async function ok(method, path, body) {
  const r = await call(method, path, body);
  assert.ok(r.status < 300, `${method} ${path} → ${r.status} ${r.error}`);
  return r.data;
}
async function refused(method, path, body, pattern) {
  const r = await call(method, path, body);
  assert.equal(r.status, 400, `${method} ${path} should be refused, got ${r.status} ${r.error}`);
  assert.match(r.error, pattern);
}
const settle = () => sleep(800); // previews are written in an action, after the save returns

try {
  await writeFile(
    join(temporary, 'package.json'),
    JSON.stringify({ name: 'quizman-cms-question-editor', private: true }),
  );
  // ---------------------------------------------------------------- A. the CMS as 1c9d1d8 left it
  await stage(true);
  await promisify(execFile)(process.execPath, [resolve(cli), 'bootstrap'], { cwd: temporary, env, timeout: 120_000 });
  await start('A');
  token = (await ok('POST', '/auth/login', { email: adminEmail, password })).access_token;
  const Q = randomUUID(),
    P = randomUUID(),
    V = randomUUID();
  const opt = { a: randomUUID(), b: randomUUID(), c: randomUUID(), d: randomUUID() };
  await ok('POST', '/items/ka_questions', {
    id: Q,
    version: 1,
    fact_family_id: Q,
    category: 'geography',
    locale: 'zh-TW',
    explanation: '玉山海拔 3952 公尺',
    source_text: 'e2e',
    license: 'internal-test',
    origin: 'HUMAN',
    verified_at: new Date().toISOString(),
    reviewer: 'e2e',
    status: 'draft',
  });
  await ok('POST', '/items/ka_prompts', { id: P, question: Q, type: 'TEXT', text: '台灣最高峰？' });
  await ok('POST', '/items/ka_variants', {
    id: V,
    question: Q,
    prompt: P,
    answer_mode: 'MULTIPLE_CHOICE',
    difficulty: 'EASY',
  });
  for (const [k, text] of [
    ['a', '玉山'],
    ['b', '雪山'],
    ['c', '合歡山'],
    ['d', '阿里山'],
  ])
    await ok('POST', '/items/ka_options', { id: opt[k], variant: V, option_key: k, text, correct: k === 'a' });
  await ok('PATCH', `/items/ka_questions/${Q}`, { status: 'approved' });
  await stop();
  const names = QUESTION_RELATIONS.map(([c, f]) => `'${c}_${f}_foreign'`).join(',');
  assert.equal(sql(`select string_agg(confdeltype::text, '') from pg_constraint where conname in (${names})`), 'aaaa');
  // an orphan cannot be written while the foreign key holds; a CMS that lost one relation can hold it
  sql(`alter table ka_prompts drop constraint ka_prompts_question_foreign`);
  sql(`delete from directus_relations where many_collection = 'ka_prompts' and many_field = 'question'`);
  const orphanPrompt = randomUUID();
  sql(
    `insert into ka_prompts (id, question, type, text) values ('${orphanPrompt}', '${randomUUID()}', 'TEXT', '孤兒')`,
  );

  // ---------------------------------------------------------------- B. this version
  // a licence lapse made the admin deactivate the questions collection: it opened as "page not found" (2026-12-19)
  sql(`update directus_collections set status = 'inactive' where collection = 'ka_questions'`);
  await stage(false);
  await start('B');
  assert.match(log, /removed rows whose question no longer exists \(prompts 1, variants 0, options 0\)/);
  assert.match(log, /turned deactivated collections back on: ka_questions/);
  assert.equal(sql(`select status from directus_collections where collection = 'ka_questions'`), 'active');
  assert.equal(sql(`select count(*) from ka_prompts where id = '${orphanPrompt}'`), '0');
  const rules = Object.fromEntries(
    sql(`select conname || '=' || confdeltype::text from pg_constraint where conname like 'ka_%_foreign'`)
      .split('\n')
      .map((l) => l.split('=')),
  );
  for (const [c, f] of QUESTION_RELATIONS) assert.equal(rules[`${c}_${f}_foreign`], 'c', `${c}.${f} cascades`);
  assert.equal(rules.ka_prompts_media_foreign, 'n', 'prompt media is set null');

  const q = await ok('GET', `/items/ka_questions/${Q}?fields=prompt_preview,prompts.text,variants.answer_preview`);
  assert.equal(q.prompt_preview, '台灣最高峰？');
  assert.deepEqual(q.prompts, [{ text: '台灣最高峰？' }]);
  assert.deepEqual(q.variants, [{ answer_preview: '選擇題｜A. 玉山（正解）　B. 雪山　C. 合歡山　D. 阿里山' }]);
  const listed = await ok('GET', `/items/ka_questions?search=${encodeURIComponent('最高峰')}&fields=id`);
  assert.deepEqual(
    listed.map((r) => r.id),
    [Q],
    'the list search finds the prompt text',
  );

  // approved content is locked, for the administrator too; review fields are not
  await refused('PATCH', `/items/ka_options/${opt.b}`, { correct: true }, /內容已鎖定/);
  await refused('PATCH', `/items/ka_questions/${Q}`, { explanation: '改' }, /內容已鎖定/);
  await refused('POST', '/items/ka_prompts', { question: Q, type: 'TEXT', text: '第二題幹' }, /內容已鎖定/);
  await refused('DELETE', `/items/ka_options/${opt.d}`, undefined, /內容已鎖定/);
  await ok('PATCH', `/items/ka_questions/${Q}`, { reviewer: 'e2e-2' });
  await refused('POST', '/items/ka_questions', { status: 'approved', category: 'x' }, /先存成草稿/);

  // a revision takes it back to draft, version 2, review stamp cleared
  const rev = await ok('POST', '/items/ka_question_revisions', { question: Q, note: '選項要改' });
  await settle();
  const back = await ok('GET', `/items/ka_questions/${Q}?fields=status,version,reviewer,verified_at`);
  assert.deepEqual(back, { status: 'draft', version: 2, reviewer: null, verified_at: null });
  const done = await ok('GET', `/items/ka_question_revisions/${rev.id}`);
  assert.equal(done.status, 'done');
  assert.deepEqual([done.from_version, done.to_version], [1, 2]);
  await refused('POST', '/items/ka_question_revisions', { question: Q }, /可以直接編輯/);

  // the question page saves prompts, variants and options in one nested save; the previews follow
  await ok('PATCH', `/items/ka_questions/${Q}`, {
    prompts: { create: [], update: [{ id: P, text: '台灣第二高峰？' }], delete: [] },
    variants: {
      create: [],
      update: [
        {
          id: V,
          options: {
            create: [],
            update: [
              { id: opt.a, correct: false },
              { id: opt.b, correct: true },
            ],
            delete: [],
          },
        },
      ],
      delete: [],
    },
  });
  await settle();
  const edited = await ok('GET', `/items/ka_questions/${Q}?fields=prompt_preview,variants.answer_preview`);
  assert.equal(edited.prompt_preview, '台灣第二高峰？');
  assert.deepEqual(edited.variants, [{ answer_preview: '選擇題｜A. 玉山　B. 雪山（正解）　C. 合歡山　D. 阿里山' }]);

  // a variant without a prompt is attached to the question's prompt; a text answer shows in its preview
  const tv = await ok('POST', '/items/ka_variants', {
    question: Q,
    answer_mode: 'TEXT_ENTRY',
    difficulty: 'NORMAL',
    canonical: '雪山',
    aliases: ['次高山'],
  });
  assert.equal(tv.prompt, P);
  await settle();
  const text = await ok('GET', `/items/ka_variants/${tv.id}?fields=answer_preview`);
  assert.equal(text.answer_preview, '填空｜答案：雪山（另有 1 個同義答案）');

  // submit check and mixed save
  await ok('DELETE', `/items/ka_options/${opt.d}`);
  await refused('PATCH', `/items/ka_questions/${Q}`, { status: 'in_review' }, /剛好 4 個選項，現在有 3 個/);
  await ok('POST', '/items/ka_options', { id: opt.d, variant: V, option_key: 'd', text: '阿里山', correct: false });
  await refused(
    'PATCH',
    `/items/ka_questions/${Q}`,
    { status: 'in_review', prompts: { create: [], update: [{ id: P, text: '再改' }], delete: [] } },
    /先儲存/,
  );
  await ok('PATCH', `/items/ka_questions/${Q}`, { status: 'in_review' });
  await ok('PATCH', `/items/ka_questions/${Q}`, { verified_at: new Date().toISOString(), reviewer: 'e2e' });
  await ok('PATCH', `/items/ka_questions/${Q}`, { status: 'approved' });

  // a draft question deletes together with its prompt, variants and options
  const D = randomUUID();
  await ok('POST', '/items/ka_questions', {
    id: D,
    version: 1,
    fact_family_id: D,
    category: 'geography',
    locale: 'zh-TW',
    explanation: 'x',
    source_text: 'x',
    license: 'internal-test',
    status: 'draft',
    prompts: [{ type: 'TEXT', text: '要刪的草稿' }],
  });
  const dv = await ok('POST', '/items/ka_variants', {
    question: D,
    answer_mode: 'MULTIPLE_CHOICE',
    difficulty: 'EASY',
  });
  await ok('POST', '/items/ka_options', { variant: dv.id, option_key: 'a', text: '甲', correct: true });
  await ok('DELETE', `/items/ka_questions/${D}`);
  assert.equal(
    sql(
      `select (select count(*) from ka_prompts where question='${D}') + (select count(*) from ka_variants where question='${D}') + (select count(*) from ka_options where variant='${dv.id}')`,
    ),
    '0',
  );
  const garden = '/items/ka_survival_drafts';
  const fruits = appendAnswers(
    {
      schemaVersion: 1,
      id: 'fruit',
      nameZhTW: '水果',
      nameEn: 'Fruit',
      boundaryZhTW: '水果名稱',
      difficulty: 'EASY',
      ageRating: 'ALL',
      version: 0,
      origin: 'AI_DRAFT',
      sources: [{ text: '測試' }],
      license: 'TBD',
      answers: [],
    },
    'canonical,synonyms,aliases,variants\n鳳梨,菠蘿,Pineapple,',
  );
  const first = draftRow(fruits, 1);
  const saved = await ok('POST', garden, first);
  const reopened = await ok('GET', garden + '/' + saved.id);
  assert.deepEqual(reopened.bank.answers, fruits.answers);
  await refused('POST', garden, first, /已有新版/);
  const more = appendAnswers(reopened.bank, 'canonical\n香蕉');
  const second = await ok('POST', garden, draftRow(more, 2));
  assert.equal(second.total, 2);
  // ---------------------------------------------------------------- C. image questions from CSV + picture folder
  await ok('POST', '/items/ka_topics', { slug: 'fruit', name: '水果', category: 'life', status: 'draft' });
  const folder = await ok('POST', '/folders', { name: '看圖題 e2e' });
  // a 1×1 PNG: the import hashes the original bytes
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==',
    'base64',
  );
  const form = new FormData();
  form.append('folder', folder.id);
  form.append('file', new Blob([png], { type: 'image/png' }), 'apple.png');
  const up = await fetch(`${cms}/files`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form });
  assert.ok(up.ok, `upload → ${up.status}`);
  const importRow = async () => {
    const row = await ok('POST', '/items/ka_question_imports', {
      title: 'e2e',
      csv: 'key\nimg-1',
      image_folder: folder.id,
    });
    for (let i = 0; i < 30; i++) {
      const r = await ok('GET', `/items/ka_question_imports/${row.id}`);
      if (r.status) return r;
      await sleep(500);
    }
    throw new Error('import did not finish');
  };
  const imported = await importRow();
  assert.equal(imported.status, 'imported', imported.report);
  const sha = createHash('sha256').update(png).digest('hex');
  assert.deepEqual(checks.at(-1).images, { 'apple.png': sha });
  const [qid] = imported.created_questions;
  const prompt = (await ok('GET', `/items/ka_prompts?filter[question][_eq]=${qid}`))[0];
  assert.equal(prompt.type, 'IMAGE_TEXT');
  assert.equal(prompt.text, '這是什麼？');
  const media = await ok('GET', `/items/ka_media/${prompt.media}`);
  assert.equal(media.source_sha256, sha);
  assert.equal(media.status, 'pending');
  assert.equal(media.rights_ref, 'OWN · e2e');
  // the same picture, answer and topic again: refused, nothing created
  const again = await importRow();
  assert.equal(again.status, 'failed');
  assert.match(again.report, /同一張圖/);
  // another author's 「蘋果」 photo under a new fact family: the answer is already pictured in this topic
  imageFamily = 'fruit-apple-photo-2';
  sql(`update ka_media set source_sha256 = '${'0'.repeat(64)}'`);
  const otherFamily = await importRow();
  assert.equal(otherFamily.status, 'failed');
  assert.match(otherFamily.report, /同一個 fact_family/);
  assert.equal(sql(`select count(*) from ka_prompts where media is not null`), '1');
  // ---------------------------------------------------------------- 所屬主題 dropdown follows the topics
  const topicField = await ok('GET', '/fields/ka_questions/topics');
  assert.equal(topicField.meta.interface, 'select-multiple-dropdown');
  assert.ok(topicField.meta.options.choices.some((c) => c.text.includes('（fruit）')));
  await ok('POST', '/items/ka_topics', { slug: 'e2e-landmarks', name: '地標', category: 'geography', status: 'draft' });
  let landmark = false;
  for (let i = 0; i < 40 && !landmark; i++) {
    await sleep(250);
    landmark = (await ok('GET', '/fields/ka_questions/topics')).meta.options.choices.some(
      (c) => c.text === '地標（e2e-landmarks）（草稿）',
    );
  }
  assert.ok(landmark, 'a new topic appears in the 所屬主題 dropdown');

  // ---------------------------------------------------------------- D. staff link (員工編號)
  // a name typed into the uuid field used to reach the database as a raw 500 (2026-12-19)
  const field = await ok('GET', '/fields/directus_users/ka_staff_id');
  assert.equal(field.meta.translations?.[0]?.translation, '員工編號（Staff ID）');
  assert.match(field.meta.note, /ops\.staff/);
  await refused('PATCH', '/users/me', { ka_staff_id: 'dots' }, /員工編號格式不對/);
  await refused('PATCH', '/users/me', { ka_staff_id: '00000000-0000-4000-8000-000000000000' }, /找不到這個員工編號/);
  await ok('PATCH', '/users/me', { ka_staff_id: ` ${STAFF.toUpperCase()} ` });
  assert.equal(sql(`select ka_staff_id from directus_users where email = '${adminEmail}'`), STAFF);
  await ok('PATCH', '/users/me', { ka_staff_id: '' });
  assert.equal(
    sql(`select coalesce(ka_staff_id::text, 'null') from directus_users where email = '${adminEmail}'`),
    'null',
  );
  console.log('question editor e2e: ok');
} catch (e) {
  console.error(
    log
      .split('\n')
      .filter((l) => /ka-publish|error/i.test(l))
      .slice(-30)
      .join('\n'),
  );
  throw e;
} finally {
  await stop();
  upstream.close();
  await rm(temporary, { recursive: true, force: true });
}
