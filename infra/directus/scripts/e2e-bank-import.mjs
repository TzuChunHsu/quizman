// Whole-bank import (ADR 0039) on a real Directus 12.7: src/bulk-import.js through ka_question_imports.csv_file.
//
//   DIRECTUS_LOCAL_CLI=/path/to/node_modules/directus/cli.js DIRECTUS_FIXTURE_PG_PORT=54329 \
//     node infra/directus/scripts/e2e-bank-import.mjs [bank.csv]
//
// Needs an empty local database `quizman_cms_bank_fixture`. The API check is the real validator
// (tools/question-bank through services/api), run in a child process. Without a file it makes a bank of 900 rows.
//   1. refused while flags.aiQuestionsLive is off, and nothing is created;
//   2. a bank in several parts: topics made from the official catalogue, questions approved, readable ones ranked,
//      the questions that were live before are retired and their empty topic archived;
//   3. the same file again adds nothing; a file with one bad row changes nothing;
//   4. picture questions (ADR 0046): the CMS fetches each picture from a stand-in for Google Drive, keeps one row per
//      picture, leaves out a question whose picture is gone, and carries on where an interrupted import stopped.
import assert from 'node:assert/strict';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { PACK_PREFIX, assetIdOfShopItem } from '../extensions/ka-publish/src/art-pack.js';
import { directusSharp, PICTURE_SIDE } from '../extensions/ka-publish/src/picture-import.js';
import { variantSpec } from '../extensions/ka-publish/src/cosmetic-assets.js';

const cli = process.env.DIRECTUS_LOCAL_CLI;
const pgPort = Number(process.env.DIRECTUS_FIXTURE_PG_PORT);
if (!cli || !Number.isInteger(pgPort) || pgPort < 1024 || pgPort > 65535)
  throw new Error('Set DIRECTUS_LOCAL_CLI and DIRECTUS_FIXTURE_PG_PORT for a disposable local runtime.');
const DB = 'quizman_cms_bank_fixture';
const pgPassword = process.env.DIRECTUS_FIXTURE_PG_PASSWORD;
const temporary = await mkdtemp(join(tmpdir(), 'qa-cms-bank-'));
const port = 8064;
const cms = `http://127.0.0.1:${port}`;
const adminEmail = 'fixture-admin@example.com';
const password = randomBytes(24).toString('hex');
const KEEP = [
  'ka_questions',
  'ka_prompts',
  'ka_variants',
  'ka_options',
  'ka_media',
  'ka_config',
  'ka_topics',
  'ka_question_imports',
  'ka_shop_items',
  'ka_cosmetic_assets',
  'ka_survival_drafts',
  'ka_store_products',
  'ka_achievements',
  'ka_missions',
  'ka_releases',
  'ka_release_approvals',
  'ka_store_skus',
  'ka_announcements',
  'ka_official_offers',
];

// the API's own check, answered over stdin and stdout
const api = spawn(
  process.execPath,
  [
    '--import',
    'tsx',
    '-e',
    `import { createInterface } from 'node:readline';
     const { checkDraftCsv } = await import('@ka/question-bank');
     for await (const line of createInterface({ input: process.stdin }))
       process.stdout.write(JSON.stringify(checkDraftCsv(JSON.parse(line).csv, Date.now(), JSON.parse(line).images)) + '\\n');`,
  ],
  { cwd: resolve(import.meta.dirname, '../../../services/api'), stdio: ['pipe', 'pipe', 'inherit'] },
);
const waiting = [];
let buffered = '';
api.stdout.setEncoding('utf8');
api.stdout.on('data', (d) => {
  buffered += d;
  for (let n; (n = buffered.indexOf('\n')) >= 0; buffered = buffered.slice(n + 1))
    waiting.shift()(buffered.slice(0, n));
});
const shelf = new Map();
const game = { active: 'qm-before', published: [] };
// a noisy 1200×900 picture per name, as the bank's photos are: the import has to make it smaller
const sharp = directusSharp([resolve(cli)]);
const photo = (name) => {
  const pixels = Buffer.alloc(150 * 113 * 3);
  for (let i = 0; i < pixels.length; i += 32) createHash('sha256').update(`${name}${i}`).digest().copy(pixels, i);
  return sharp(pixels, { raw: { width: 150, height: 113, channels: 3 } })
    .resize(1200, 900, { fit: 'fill' })
    .webp({ quality: 90 })
    .toBuffer();
};
const drive = { asked: [], held: true };
const upstream = createServer(async (req, res) => {
  const parts = [];
  for await (const part of req) parts.push(part);
  res.setHeader('content-type', 'application/json');
  // the API's cosmetic store: the size and shape rules of services/api, without a bucket
  if (req.url === '/internal/media') {
    const { dataBase64, type, variant } = JSON.parse(Buffer.concat(parts).toString());
    const bytes = Buffer.from(dataBase64, 'base64');
    if (!type) {
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const { width, height, format } = await sharp(bytes).metadata();
      const data = { objectKey: `${sha256}.webp`, sha256, mime: `image/${format}`, width, height };
      return res.end(JSON.stringify({ data: { ...data, bytes: bytes.length }, error: null }));
    }
    const spec = variantSpec(type, variant);
    const vp8x = bytes.toString('latin1', 12, 16) === 'VP8X';
    const width = vp8x ? 1 + bytes.readUIntLE(24, 3) : spec.width;
    const height = vp8x ? 1 + bytes.readUIntLE(27, 3) : spec.height;
    if (bytes.length > spec.budget.maxBytes || width !== spec.width || height !== spec.height) {
      res.statusCode = 400;
      const message = `${variant} ${bytes.length} bytes ${width}x${height}`;
      return res.end(JSON.stringify({ data: null, error: { code: 'VALIDATION_FAILED', message } }));
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    return res.end(JSON.stringify({ data: { sha256, width, height, bytes: bytes.length }, error: null }));
  }
  // Google Drive: a file's bytes are made from its id; `gone` is deleted, `held` is refused while drive.held is set
  if (req.url.startsWith('/drive/')) {
    const id = req.url.slice('/drive/'.length);
    drive.asked.push(id);
    if (id.startsWith('gone') || (id.startsWith('held') && drive.held)) {
      res.statusCode = id.startsWith('gone') ? 404 : 403;
      res.setHeader('content-type', 'text/html');
      return res.end('<html></html>');
    }
    res.setHeader('content-type', 'image/webp');
    return res.end(await photo(id.replace(/^same.*/, 'same')));
  }
  // the API's 逛三園 store: what is on the shelf, by category
  if (req.url === '/internal/admin/survival/banks/publish') {
    const { banks } = JSON.parse(Buffer.concat(parts).toString());
    const published = banks.filter((b) => shelf.get(b.id) !== b.version).map((b) => b.id);
    const unchanged = banks.map((b) => b.id).filter((id) => !published.includes(id));
    for (const b of banks) shelf.set(b.id, b.version);
    return res.end(JSON.stringify({ data: { published, unchanged, open: true }, error: null }));
  }
  if (req.url === '/internal/admin/survival/banks/retire') {
    const { ids } = JSON.parse(Buffer.concat(parts).toString());
    return res.end(JSON.stringify({ data: { retired: ids.filter((id) => shelf.delete(id)) }, error: null }));
  }
  // the API's releases: which one players have, a dry run, and the publish that compares it
  const answerWith = (data) => res.end(JSON.stringify({ data, error: null }));
  if (req.url.startsWith('/internal/admin/mode')) return answerWith({ mode: 'SINGLE_OWNER', role: 'OWNER' });
  if (req.url === '/internal/releases') return answerWith({ active: game.active, releases: [] });
  if (req.url === '/internal/releases/validate') return answerWith({ ok: true, errors: [], warnings: [] });
  if (req.url === '/internal/releases/publish') {
    const body = JSON.parse(Buffer.concat(parts).toString());
    game.published.push(body);
    if (body.activate?.expectedActive !== game.active) {
      res.statusCode = 409;
      return res.end(JSON.stringify({ data: null, error: { code: 'CONFLICT', message: 'active release changed' } }));
    }
    game.active = body.manifest.releaseId;
    return answerWith({ releaseId: game.active, status: 'VERIFIED', warnings: [], rankedReady: {} });
  }
  if (req.url !== '/internal/question-drafts/check') {
    res.statusCode = 503;
    return res.end(JSON.stringify({ data: null, error: { code: 'UNAVAILABLE', message: 'not in this rehearsal' } }));
  }
  const answer = await new Promise((done) => {
    waiting.push(done);
    api.stdin.write(JSON.stringify(JSON.parse(Buffer.concat(parts).toString())) + '\n');
  });
  res.end(`{"data":${answer},"error":null}`);
});
await new Promise((r) => upstream.listen(0, '127.0.0.1', r));

const sql = (query) =>
  execFileSync('psql', ['-h', '127.0.0.1', '-p', String(pgPort), '-U', 'postgres', '-d', DB, '-tAc', query], {
    env: { ...process.env, ...(pgPassword ? { PGPASSWORD: pgPassword } : {}) },
  })
    .toString()
    .trim();

const all = JSON.parse(await readFile(resolve(import.meta.dirname, '../schema/collections.json'), 'utf8'));
/** The tables an import touches; the Core licence caps the number of collections. */
const schema = all
  .filter((c) => KEEP.includes(c.collection))
  .map((c) => ({
    ...c,
    fields: c.fields.filter((f) => {
      const t = f.schema?.foreign_key_table;
      if (t && !KEEP.includes(t) && !t.startsWith('directus_')) return false;
      return (
        f.type !== 'alias' || f.meta?.special?.includes('group') || ['prompts', 'variants', 'options'].includes(f.field)
      );
    }),
  }));

let directus;
let log = '';
async function stage() {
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
  await writeFile(join(dir, 'schema', 'collections.json'), JSON.stringify(schema));
  // one row of the seed file: enough to see the launch give an imported picture its name and price
  const seeds = JSON.parse(await readFile(resolve(import.meta.dirname, '../schema/seed-items.json'), 'utf8')).items;
  await writeFile(
    join(dir, 'schema', 'seed-items.json'),
    JSON.stringify({ items: seeds.filter((s) => s.item.id === 'nameplate-legendary-162') }),
  );
  await writeFile(join(dir, 'schema', 'dashboards.json'), JSON.stringify({ dashboards: [] }));
}
// the hook calls Google Drive by its real address; this sends that one host to the stand-in above, and skips the waits
await writeFile(
  join(temporary, 'drive.mjs'),
  `const real = globalThis.fetch;
   globalThis.fetch = (url, init) => {
     const u = new URL(url);
     return u.hostname === 'drive.usercontent.google.com'
       ? real('http://127.0.0.1:${upstream.address().port}/drive/' + u.searchParams.get('id'), init)
       : real(url, init);
   };
   const later = globalThis.setTimeout;
   globalThis.setTimeout = (f, ms, ...a) => later(f, [2000, 6000, 18000].includes(ms) ? 5 : ms, ...a);`,
);
const env = {
  NODE_OPTIONS: `--import ${join(temporary, 'drive.mjs')}`,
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

const HEADER =
  'key,fact_family,category,topics,difficulty,prompt,explanation,source_text,source_url,license,volatile,origin,mc_option_1,mc_option_2,mc_option_3,mc_option_4,mc_correct,text_canonical,text_aliases,text_negatives';
const row = (i) =>
  `k${i},fam-${i},science,${i % 2 ? 'deep-space' : 'human-body'},EASY,"第 ${i} 題，""測試""用的題目是哪一個？",第 ${i} 題的解析,e2e,https://example.com/,QuizMan original,false,AI_DRAFT,甲${i},乙${i},丙${i},${i % 3 ? '丁' : '這是一個長到不適合放進排位賽的選項內容'}${i},1,,,`;
const official = process.argv[2];
const bank = official
  ? await readFile(official, 'utf8')
  : [HEADER, ...Array.from({ length: 900 }, (_, i) => row(i))].join('\n');

async function upload(name, text, type = 'text/csv') {
  const form = new FormData();
  form.append('file', new Blob([text], { type }), name);
  const res = await fetch(`${cms}/files`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: form,
  });
  assert.equal(res.status, 200, await res.clone().text());
  return (await res.json()).data.id;
}
async function run(name, text, extra = {}) {
  const made = await ok('POST', '/items/ka_question_imports', {
    title: name,
    csv_file: await upload(name, text),
    ...extra,
  });
  for (let i = 0; i < 900; i++) {
    const r = await ok('GET', `/items/ka_question_imports/${made.id}?fields=status,report`);
    if (r.status === 'imported' || r.status === 'failed') return r;
    await sleep(1000);
  }
  throw new Error('the import did not finish');
}
const count = (where) => Number(sql(`select count(*) from ka_questions where ${where}`));

try {
  await writeFile(join(temporary, 'package.json'), JSON.stringify({ name: 'quizman-cms-bank', private: true }));
  await stage();
  await promisify(execFile)(process.execPath, [resolve(cli), 'bootstrap'], { cwd: temporary, env, timeout: 120_000 });
  await start('bank');
  token = (await ok('POST', '/auth/login', { email: adminEmail, password })).access_token;

  const old = { topic: randomUUID(), question: randomUUID() };
  await ok('POST', '/items/ka_topics', {
    id: old.topic,
    slug: 'old-topic',
    name: '舊主題',
    category: 'life',
    status: 'approved',
  });
  // as if approved earlier: the page itself makes drafts only
  sql(`insert into ka_questions (id, version, fact_family_id, category, locale, explanation, source_text, license, origin, status, topics)
       values ('${old.question}', 1, '${old.question}', 'life', 'zh-TW', '舊題', 'e2e', 'internal-test', 'HUMAN', 'approved', '["${old.topic}"]')`);

  const off = await run('off.csv', bank);
  assert.equal(off.status, 'failed');
  assert.match(off.report, /aiQuestionsLive/);
  assert.equal(count('true'), 1);

  sql(`insert into ka_config ("group", overrides) values ('flags', '{"aiQuestionsLive":true}')`);
  const bad = await run('bad.csv', bank + '\n' + row(9999).replace(',1,,,', ',7,,,'));
  assert.equal(bad.status, 'failed');
  assert.match(bad.report, /k9999/);
  assert.equal(count('true'), 1);

  const started = Date.now();
  const first = await run('bank.csv', bank, { ranked_mc: true, retire_existing: true });
  assert.equal(first.status, 'imported', first.report);
  console.log(`${first.report}\n${Math.round((Date.now() - started) / 1000)} s`);
  const rows = official ? count(`status = 'approved'`) : 900;
  assert.equal(count(`status = 'approved'`), rows);
  assert.equal(count(`status = 'retired'`), 1);
  assert.equal(sql(`select status from ka_topics where slug = 'old-topic'`), 'archived');
  assert.equal(
    sql(`select count(*) from ka_options where correct`),
    sql(`select count(*) from ka_variants where answer_mode = 'MULTIPLE_CHOICE'`),
  );
  if (!official) {
    assert.equal(
      sql(`select string_agg(slug, ',' order by slug) from ka_topics where status = 'approved'`),
      'deep-space,human-body',
    );
    assert.equal(Number(sql(`select count(*) from ka_variants where ranked_eligible`)), 600);
    const q = await ok(
      'GET',
      `/items/ka_questions?limit=1&sort=prompt_preview&filter[status][_eq]=approved&fields=reviewer,prompt_preview,topics,variants.answer_preview`,
    );
    assert.equal(q[0].reviewer, 'Owner 批次核准');
    assert.match(q[0].variants[0].answer_preview, /選擇題｜A\. 甲\d+（正解）/);
    assert.equal(q[0].topics.length, 1);
  }

  const again = await run('bank.csv', bank, { ranked_mc: true, retire_existing: true });
  assert.match(again.report, /新增 0 題/);
  assert.equal(count(`status = 'approved'`), rows);
  assert.equal(count(`status = 'retired'`), 1);

  // picture questions, fetched from the Drive stand-in
  if (!official) {
    sql(`update directus_users set ka_staff_id = '${randomUUID()}' where ka_staff_id is null`);
    const MEDIA = ',prompt_type,media_file,media_alt,media_license,media_holder,media_source_url';
    const id = (name) => name.padEnd(33, '_');
    const picture = (n, file, answer, alt = '一張照片') =>
      `p${n},pic-p${n},science,deep-space,EASY,這是什麼？,解析 ${n},e2e,https://example.com/,QuizMan original,false,AI_DRAFT,,,,,,${answer},,,IMAGE_TEXT,drive/${id(file)}.webp,${alt},CC-BY-SA-4.0,Someone,https://example.com/p${n}`;
    const sheet = [
      HEADER + MEDIA,
      picture(1, 'one', '火星'),
      picture(2, 'gone', '金星'),
      picture(3, 'same1', '木星', '有海王星的照片'),
      picture(4, 'same2', '土星'),
      picture(5, 'same3', '海王星'),
      ...Array.from({ length: 40 }, (_, i) => picture(100 + i, `many${i}`, `星體${i}號`)),
      picture(6, 'held', '天王星'),
    ].join('\n');
    const live = () =>
      count(`status = 'approved' and id in (select question from ka_prompts where type = 'IMAGE_TEXT')`);

    const stopped = await run('pictures.csv', sheet);
    assert.equal(stopped.status, 'failed');
    assert.match(stopped.report, /Google 雲端暫時不給下載/);
    assert.equal(live(), 38); // the first batch of 40, without the two that cannot go in
    drive.held = false;
    drive.asked.length = 0;
    const done = await run('pictures.csv', sheet);
    assert.equal(done.status, 'imported', done.report);
    console.log(done.report);
    assert.equal(live(), 44);
    assert.match(done.report, /看圖題 6 題/);
    assert.match(done.report, /p2：雲端找不到這張圖/);
    assert.match(done.report, /p5：和另一題共用同一張圖/);
    assert.ok(!drive.asked.includes(id('one')), 'a picture already in is not fetched again');
    // what players download: smaller than the file it came from, and known again by the original's hash
    assert.equal(
      sql(`select string_agg(distinct width || 'x' || height || ' ' || mime, ',') from ka_media`),
      `${PICTURE_SIDE}x720 image/webp`,
    );
    const original = await photo(id('one'));
    assert.equal(
      sql(
        `select count(*) from ka_media where source_sha256 = '${createHash('sha256').update(original).digest('hex')}' and bytes < ${original.length}`,
      ),
      '1',
    );
    // one row per picture: the game stores a picture once
    assert.equal(sql(`select count(*) - count(distinct object_key) from ka_media`), '0');
    assert.equal(sql(`select count(*) from ka_media where status = 'approved'`), '43');
    assert.equal(
      sql(`select rights_ref from ka_media m join ka_prompts p on p.media = m.id
           join ka_questions q on q.id = p.question where q.explanation = '解析 1'`),
      'CC-BY-SA-4.0 · Someone · https://example.com/p1',
    );
  }

  // 全部上架 on its own: drafts with a picture go on sale, the rest stay drafts, and the features open
  const item = (id, type, asset) =>
    ok('POST', '/items/ka_shop_items', { id, type, name: id, rarity: 'rare', asset_id: asset });
  await item('title-e2e', 'title', 'title-e2e');
  await item('tug-pet-golden', 'tug_pet', 'tug_pet-golden');
  await item('answer-e2e', 'answer_effect', 'answer_effect-e2e');
  // a live row of the art import: gets its name and price from the seed file (launch.js relabelShop)
  await ok('PATCH', '/items/ka_shop_items/nameplate-legendary-162', {
    name: 'Nameplate Legendary 162',
    price: null,
    currency: null,
    shop_section: null,
    unlock_only: true,
    acquisition: ['ACHIEVEMENT'],
    status: 'approved',
  });
  const product = { id: 'quizman.e2e', kind: 'STARTER', label: '首儲', gems: 150, items: ['tug-pet-golden'] };
  assert.equal((await call('POST', '/items/ka_store_products', { ...product, items: ['nope'] })).status >= 400, true);
  await ok('POST', '/items/ka_store_products', product);
  await ok('POST', '/items/ka_achievements', {
    id: 'e2e_goal',
    version: 3,
    category: 'GROWTH',
    rarity: 'common',
    title: 't',
    description: 'd',
    metric: 'games',
    scope: 'ALL',
    target: 1,
  });
  const made = await ok('POST', '/items/ka_question_imports', { title: '上架', launch_catalog: true });
  let launched;
  for (let i = 0; i < 60 && launched?.status !== 'imported'; i++) {
    launched = await ok('GET', `/items/ka_question_imports/${made.id}?fields=status,report`);
    assert.notEqual(launched.status, 'failed', launched.report);
    await sleep(500);
  }
  console.log(launched.report);
  assert.equal(
    sql(`select string_agg(id || ':' || status, ',' order by id) from ka_shop_items`),
    'answer-e2e:draft,nameplate-legendary-162:approved,title-e2e:approved,tug-pet-golden:approved',
  );
  assert.equal(
    sql(
      `select name || ':' || price || ':' || currency || ':' || unlock_only || ':' || price_version from ka_shop_items where id = 'nameplate-legendary-162'`,
    ),
    '星鯨:680:gems:false:2',
  );
  assert.equal(sql(`select status from ka_store_products`), 'approved');
  assert.equal(sql(`select status from ka_achievements`), 'approved');
  assert.match(sql(`select overrides::text from ka_config where "group" = 'flags'`), /"cosmeticAssets":\s*true/);
  // 造型圖檔包: ART_PACKS=<zip,zip> imports real packs, renders every size and puts the pictures on their shop items
  for (const pack of (process.env.ART_PACKS ?? '').split(',').filter(Boolean)) {
    sql(`update directus_users set ka_staff_id = '${randomUUID()}' where ka_staff_id is null`);
    const zip = await readFile(pack);
    const importPack = async (extra = {}) => {
      const row = await ok('POST', '/items/ka_question_imports', {
        title: '圖檔包',
        pack_zip: await upload('pack.zip', zip, 'application/zip'),
        ...extra,
      });
      for (let i = 0; i < 600; i++) {
        const now = await ok('GET', `/items/ka_question_imports/${row.id}?fields=status,report`);
        assert.notEqual(now.status, 'failed', now.report);
        if (now.status === 'imported') return now.report;
        await sleep(500);
      }
      throw new Error('the pack did not finish');
    };
    const before = Number(sql('select count(*) from ka_cosmetic_assets'));
    console.log(await importPack());
    const ids = sql(`select string_agg(type || '|' || asset_id, ',') from ka_cosmetic_assets where status = 'draft'`)
      .split(',')
      .map((x) => x.split('|'));
    for (const [type, assetId] of ids) {
      const back = { emote_pack: 'emote-pack-', vs_banner: 'vs-banner-', victory_animation: 'victory-' };
      const other = {
        profile_background: 'profile-bg-',
        battle_background: 'battle-bg-',
        answer_effect: 'answer-effect-',
      };
      const id = ({ ...back, ...other }[type] ?? `${type}-`) + assetId.slice(type.length + 1);
      assert.equal(assetIdOfShopItem({ id, type, asset_id: assetId }), assetId);
      await item(id, type, id);
    }
    for (let i = 0; i < 900; i++) {
      if (sql(`select count(*) from ka_cosmetic_assets where job_status in ('queued','processing')`) === '0') break;
      await sleep(1000);
    }
    const failed = sql(
      `select string_agg(asset_id || ': ' || process_note, E'\n') from ka_cosmetic_assets where job_status <> 'done'`,
    );
    assert.equal(failed, '');
    assert.match(await importPack({ launch_catalog: true }), new RegExp(`已裝上新圖：${ids.length} 件`));
    assert.equal(Number(sql(`select count(*) from ka_cosmetic_assets where status = 'approved'`)), before + ids.length);
    assert.equal(sql(`select count(*) from ka_shop_items where status = 'draft' and asset_version is not null`), '0');
    console.log(`ok: ${pack.split('/').at(-1)}, ${ids.length} pictures live`);
  }
  // 逛三園題庫包: SURVIVAL_PACK=<zip> stores every category as a draft; the same pack again changes nothing
  if (process.env.SURVIVAL_PACK) {
    sql(`update directus_users set ka_staff_id = '${randomUUID()}' where ka_staff_id is null`);
    const importSurvival = async (body) => {
      const row = await ok('POST', '/items/ka_question_imports', {
        title: '逛三園',
        ...(body ?? {
          pack_zip: await upload('survival.zip', await readFile(process.env.SURVIVAL_PACK), 'application/zip'),
        }),
      });
      for (let i = 0; i < 240; i++) {
        const now = await ok('GET', `/items/ka_question_imports/${row.id}?fields=status,report`);
        assert.notEqual(now.status, 'failed', now.report);
        if (now.status === 'imported') return now.report;
        await sleep(500);
      }
      throw new Error('the pack did not finish');
    };
    const saved = await importSurvival();
    console.log(saved);
    const n = Number(/存入 (\d+) 個主題/.exec(saved)[1]);
    assert.match(await importSurvival(), new RegExp(`存入 0 個主題草稿.*${n} 個沒有變動`));
    assert.equal(Number(sql('select count(*) from ka_survival_drafts')), n);
    // one tick puts all of them on the shelf; 下架主題 takes one off by its name
    const launchedAll = await importSurvival({ launch_survival: true });
    console.log(launchedAll);
    assert.match(launchedAll, new RegExp(`${n} 個主題新上架`));
    assert.equal(shelf.size, n);
    const name = sql('select name from ka_survival_drafts order by slug limit 1');
    assert.match(
      await importSurvival({ survival_off: [name, '沒有這個主題'] }),
      /已下架[^]*找不到主題「沒有這個主題」/,
    );
    assert.equal(shelf.size, n - 1);
    console.log(`ok: ${n} categories live, one taken down`);
  }
  const locked = await call('PATCH', '/items/ka_store_products/quizman.e2e', { gems: 200 });
  assert.ok(locked.status >= 400);
  await ok('PATCH', '/items/ka_store_products/quizman.e2e', { bonus_gems: 200, label: '首儲大禮包' });
  // an edited achievement takes the next version by itself; its order alone does not
  await ok('PATCH', '/items/ka_achievements/e2e_goal', { reward_coins: 60 });
  await ok('PATCH', '/items/ka_achievements/e2e_goal', { sort: 9 });
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(sql(`select version from ka_achievements`), '4');
  console.log('ok: whole-bank import and launch');

  // 內容發布: save, send to review, confirm once. Nobody types the active version or comes back to approve.
  sql(`update directus_users set ka_staff_id = '${randomUUID()}' where ka_staff_id is null`);
  const { secret } = await ok('POST', '/users/me/tfa/generate', { password });
  const totp = () => {
    const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'));
    const key = Buffer.from(
      bits
        .join('')
        .match(/.{8}/g)
        .map((b) => parseInt(b, 2)),
    );
    const step = Buffer.alloc(8);
    step.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
    const mac = createHmac('sha1', key).update(step).digest();
    return String((mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
  };
  await ok('POST', '/users/me/tfa/enable', { secret, otp: totp() });
  const release = async (id, done) => {
    for (let i = 0; i < 60; i++) {
      const row = await ok('GET', `/items/ka_releases/${id}`);
      if (done(row)) return row;
      await sleep(500);
    }
    throw new Error('the release did not move');
  };
  const { id: relId } = await ok('POST', '/items/ka_releases', { activate: true, notes: 'e2e' });
  await release(relId, (x) => x.release_id);
  await ok('PATCH', `/items/ka_releases/${relId}`, { status: 'in_review' });
  const review = await release(relId, (x) => x.confirm_phrase);
  console.log(review.review_text);
  assert.match(review.review_text, /取代目前的版本：qm-before/);
  assert.match(review.review_text, /有改到的設定：.*功能|驗證器 App 的 6 位數字/);
  assert.equal(review.expected_active, 'qm-before');
  await ok('POST', '/items/ka_release_approvals', {
    release: relId,
    confirm_phrase: review.confirm_phrase,
    otp: totp(),
  });
  const live = await release(relId, (x) => ['published', 'failed'].includes(x.status));
  console.log(live.result_text);
  assert.equal(live.status, 'published', live.result_text);
  assert.match(live.result_text, /^發布成功/);
  assert.equal(game.published.length, 1);
  assert.equal(game.active, live.release_id);
  console.log('ok: a release goes out after one confirmation');

  // 全部上架 with a picture still being rendered finishes by itself (the check runs every five minutes)
  if (process.env.LAUNCH_WAIT === '1') {
    const art = randomUUID();
    const source = await upload('art.txt', 'a picture from a pack', 'text/plain');
    sql(`update directus_files set description = '${PACK_PREFIX}:e2e' where id = '${source}'`);
    sql(`insert into ka_cosmetic_assets (id, asset_id, version, type, source, status, job_status, lease_expires_at)
         values ('${art}', 'avatar-e2e-wait', 1, 'avatar', '${source}', 'draft', 'processing', now() + interval '1 hour')`);
    const row = await ok('POST', '/items/ka_question_imports', { title: '等圖', launch_catalog: true });
    const report = () => sql(`select report from ka_question_imports where id = '${row.id}'`);
    for (let i = 0; i < 60 && !report(); i++) await sleep(500);
    assert.match(report(), /不用再勾一次/);
    sql(`update ka_cosmetic_assets set job_status = 'failed' where id = '${art}'`);
    for (let i = 0; i < 330 && !/系統已自動裝上/.test(report()); i++) await sleep(1000);
    console.log(report());
    assert.match(report(), /系統已自動裝上/);
    console.log('ok: the launch finished by itself');
  }
} catch (e) {
  console.error(log.slice(-4000));
  throw e;
} finally {
  await stop();
  api.kill();
  upstream.close();
  if (!process.env.KEEP_FIXTURE) await rm(temporary, { recursive: true, force: true });
}
