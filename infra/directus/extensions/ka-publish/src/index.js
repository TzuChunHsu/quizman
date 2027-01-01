import releaseText from './release.zh-TW.json' with { type: 'json' };
import officialTopics from './official-topics.zh-TW.json' with { type: 'json' };
import questionRewrites from './question-rewrites.json' with { type: 'json' };
import { applyRewrites } from './question-rewrites.js';
import { writingProblem } from './question-length.js';
import { bankReport, importBank } from './bulk-import.js';
import { sendRelease } from './release-parts.js';
import { directusSharp, shrinkPicture } from './picture-import.js';
import { linkArt, packReport, readArtPack, readZip } from './art-pack.js';
import { LAUNCH_FLAGS, launchProducts, launchReport, launchShop, launchWaits, relabelShop } from './launch.js';
import { publishReport, refusedContent, reviewText } from './publish-report.js';
import { storeProductProblem, storeSkusOf, withStoreProducts } from './store-products.js';
import { BUNDLED_ART } from './bundled-art.js';
import { answerPreview, promptPreview } from './question-editor.js';
import { outcomeText, reportRow, REPORTS_COLLECTION } from './question-reports.js';
import { PLAYER_DECISIONS, PLAYER_REPORTS_COLLECTION, playerOutcomeText, playerReportRow } from './player-reports.js';
import { listDefaults, missingListDefaults, MATCH_ROWS_KEPT, SETTINGS_LAYOUT } from './list-defaults.js';
import { checkSurvivalDraft, survivalPackRows } from './survival-draft.js';
import { BANKS_PER_CALL, batches, findCategories, newestDrafts, survivalReport } from './survival-launch.js';
import { normaliseStaffId, STAFF_NOT_FOUND, unlinkedMessage } from './staff-link.js';
// Directus hook: release publishing, admin-action forwarding, official mail drafts, the media pipeline, the topic
// analytics projection and the ops projection pull (plan §06, §07.3, T08-*, NEW-MAIL-*, NEW-TOPIC-02, NEW-ANALYTICS-*).
// The CMS never touches the game DB: everything goes through the signed /internal API.
import { SELFTEST_COLLECTION, selftestPath, selftestResult } from './iap-selftest.js';
import {
  AI_AUTO_REVIEWER,
  aiQuestionsLive,
  buildManifest,
  tooLongQuestions,
  canonicalHash,
  needsNewVersion,
  originProblem,
  reviewProblem,
  signRequest,
} from './manifest.js';
import {
  emptyImageIndex,
  imageAnswerKey,
  imagePictureKey,
  imageQuestionKey,
  importReport,
  isImagePrompt,
  normalizedAnswer,
  planDraftImport,
} from './drafts.js';
import { mountCandidateModeration } from './candidate-moderation.js';
import { mountSettings } from './settings-board.js';
import {
  draftFromRow,
  mountRedemption,
  REDEEM_COLLECTION,
  redeemReportSummary,
  refusalText,
  splitPayload,
} from './redemption.js';
import {
  cleanPushPayload,
  PUSH_BUILT_IN,
  PUSH_RULES,
  PUSH_SETTINGS,
  PUSH_SETTINGS_ID,
  pushRefusalText,
  pushRowStamp,
  pushRuleFromRow,
  pushSettingsFromRow,
  pushSettingsReport,
  pushTestText,
} from './push.js';
import {
  cleanReferralPayload,
  REFERRAL_COLLECTION,
  referralDraftFromRow,
  referralRefusalText,
  referralReportSummary,
} from './referral.js';
import { configAfterSave, configProblem } from './config.js';
import { linkKnown, questionRows, reportQuery, snapshotRows, trendRows } from './analytics.js';
import { processMedia, rowFields, sizeNote } from './media.js';
import {
  changedGroups,
  contentHash,
  MODE_UNKNOWN_TEXT,
  OTP_FORMAT,
  otpReplayGuard,
  publishProblem,
  releaseSigners,
  draftNumberPatch,
  releaseConfirmProblem,
  releasePhrase,
  releasePreview,
} from './owner.js';
import { ANNOUNCEMENT_COLLECTION, announcementProblems, audienceSummary } from './announcements.js';
import { MAIL_COLLECTION, mailDraftBody, mailProblems, mailReportSummary } from './mail.js';
import { ACTIVITY_COLLECTION, activityRows } from './activity.js';
import { ECONOMY_COLLECTION, economyRows, KPI_COLLECTION, kpiRows } from './dashboards.js';
import {
  NOTIFICATIONS_COLLECTION,
  notificationRows,
  TESTERS_COLLECTION,
  testerRows,
  TRANSACTIONS_COLLECTION,
  transactionRows,
} from './iap-overview.js';
import {
  FIELDS_COLLECTION,
  fieldRows,
  fillRow,
  inactiveChanges,
  planFieldSave,
  storedPayload,
} from './config-fields.js';
import { createHash, randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import {
  assetIdProblem,
  cosmeticSaveProblem,
  createRunner,
  defaultRender,
  deleteProblem,
  needsJob,
  nextVersion,
  queuedJob,
  runOnce,
  shopItemAssetPatch,
  sqlJobStore,
  USAGE_COLLECTION,
  usagePatches,
  usageRows,
  artPreview,
  artSubmitProblem,
  usesArt,
  REVOCATION_ACTIONS,
  revocationPatch,
  revocationTarget,
} from './cosmetic-assets.js';
import { Readable } from 'node:stream';
import { readdir, readFile } from 'node:fs/promises';
import {
  aliasRepairs,
  applySetup,
  inactiveCollections,
  planSetup,
  readCurrentWithServices,
  serviceRunner,
} from './setup.js';
import { describeNavigationOp, navigationRunner, planNavigation, readNavigationWithServices } from './navigation.js';
import { mountGuard } from './guard.js';
import { mountQuestionEditor } from './question-editor-hook.js';
import {
  accessRunner,
  foldMigrations,
  isRuleRestriction,
  migrationFiles,
  planAccess,
  questionLockProblem,
  readAccessWithServices,
  reportText,
} from './access.js';

const CFG_GROUPS = [
  'global',
  'classic',
  'topic',
  'pvp',
  'room',
  'matchmaking',
  'ranked',
  'rating',
  'tiers',
  'xp',
  'rewards',
  'credits',
  'pool',
  'text',
  'shop',
  'emotes',
  'user',
  'leaderboard',
  'flags',
  'resources',
  'ui',
  'presentation',
  'copy',
  'ops',
  'survival',
  'experience',
  'cosmetics',
];

async function signedFetch(env, method, path, body, signal) {
  const text = body === undefined ? '' : JSON.stringify(body);
  const ts = Date.now();
  const res = await fetch(`${env.KA_API_URL}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-KA-Timestamp': String(ts),
      'X-KA-Signature': signRequest(env.KA_PUBLISH_SIGNING_SECRET, method, path, text, ts),
    },
    body: method === 'GET' ? undefined : text,
    signal,
  });
  const json = await res.json().catch(() => null);
  return { ok: res.ok && !json?.error, status: res.status, data: json?.data, error: json?.error };
}

// A zero-row report is a successful, empty CSV. A rejection or HTML/JSON response is not.
async function reportCsv(env, path, label) {
  const ts = Date.now();
  let res;
  try {
    res = await fetch(`${env.KA_API_URL}${path}`, {
      headers: {
        'X-KA-Timestamp': String(ts),
        'X-KA-Signature': signRequest(env.KA_PUBLISH_SIGNING_SECRET, 'GET', path, '', ts),
      },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new Error(`${label} CSV request failed`);
  }
  if (!res.ok) throw new Error(`${label} CSV failed (HTTP ${res.status})`);
  if (res.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase() !== 'text/csv')
    throw new Error(`${label} CSV returned an unexpected content type`);
  try {
    return await res.text();
  } catch {
    throw new Error(`${label} CSV download failed`);
  }
}

/** What a release carries of a question (manifest.js buildManifest). */
const QUESTION_COLUMNS = [
  ...['id', 'version', 'fact_family_id', 'category', 'locale', 'region', 'explanation', 'source_text', 'source_url'],
  ...['license', 'verified_at', 'reviewer', 'volatile', 'origin', 'valid_from', 'valid_to', 'topics', 'status'],
  ...['classic_eligible', 'classic_review_status', 'audience', 'familiarity_score', 'knowledge_depth'],
  ...['editorial_quality_score', 'niche_tags'],
];

const QUESTION_INDEXES = [
  ['ka_prompts', 'question'],
  ['ka_variants', 'question'],
  ['ka_variants', 'prompt'],
  ['ka_options', 'variant'],
];

export default ({ action, filter, init, schedule }, { services, getSchema, env, logger, database }) => {
  const { ItemsService } = services;

  // One system-context read of the authenticated actor's link; never pass through a client-supplied actor ID.
  const readStaff = async (user) => (await svc('directus_users')).readOne(user, { fields: ['status', 'ka_staff_id'] });
  init('routes.custom.before', ({ app }) => {
    mountCandidateModeration(app, { env, readStaff });
    mountRedemption(app, { env, readStaff });
    mountSettings(app, {
      ItemsService,
      getSchema,
      database,
      configFields,
      checkedConfig,
      logger,
      signedFetch: (method, path, body) => signedFetch(env, method, path, body),
    });
    // the CMS Worker asks this before it lets the container sleep (services/cms/src/index.ts)
    app.get('/ka-publish/work', (req, res) =>
      hasWork().then(
        (busy) => res.json({ busy }),
        () => res.json({ busy: false }),
      ),
    );
  });

  // ---------------------------------------------------------------- table setup on start
  // Adds missing collections, fields, relations and dashboards from schema/*.json (uploaded beside this hook, or
  // mounted there locally), so a fresh CMS needs no local bootstrap run. Never alters or drops anything.
  // KA_SCHEMA_SETUP=false turns it off.
  // Then the roles, policies, permissions and bookmarks from schema/access/NNNN_*.json (src/access.js): versioned,
  // safe to run on every start, never creates a user or touches the Administrator. KA_ACCESS_SETUP=false turns it off.
  init('app.after', () => {
    if (String(env.KA_SCHEMA_SETUP ?? 'true') === 'false') return;
    setTimeout(() => {
      setupTables()
        .then(() => (String(env.KA_ACCESS_SETUP ?? 'true') === 'false' ? null : setupAccess()))
        .then(() => syncConfigFields())
        .then(() => indexQuestions())
        .then(() => shortenQuestions())
        .catch((e) => {
          logger.error(`ka-publish setup failed: ${e?.message ?? e}`);
          return recordSetupProblems([
            `後台設定中斷：${String(e?.extensions?.reason ?? e?.message ?? e).slice(0, 300)}`,
          ]);
        })
        // menu folders and zh-TW names last, on their own: a failure here never blocks tables or access
        .then(() => setupNavigation())
        .then(() => setupLists())
        .catch((e) => logger.error(`ka-publish navigation setup failed: ${e?.message ?? e}`));
    }, 1_000).unref?.();
  });

  // ---------------------------------------------------------------- published question bank stays locked
  const lockCheck = (collection, parentOf) =>
    filter(`${collection}.items.create`, async (payload, meta, context) => {
      if (!context?.accountability?.user || context.accountability.admin) return payload;
      const schema = context?.schema ?? (await getSchema());
      const status = await parentOf(payload, (c) => new ItemsService(c, { schema }));
      const problem = questionLockProblem(status, context.accountability);
      if (problem) throw refuse(problem);
      return payload;
    });
  const questionStatus = async (id, items) =>
    id
      ? ((
          await items('ka_questions')
            .readOne(id, { fields: ['status'] })
            .catch(() => null)
        )?.status ?? null)
      : null;
  lockCheck('ka_prompts', (p, items) => questionStatus(p?.question, items));
  lockCheck('ka_variants', (p, items) => questionStatus(p?.question, items));
  lockCheck('ka_options', async (p, items) => {
    if (!p?.variant) return null;
    const v = await items('ka_variants')
      .readOne(p.variant, { fields: ['question'] })
      .catch(() => null);
    return questionStatus(v?.question, items);
  });

  // ---------------------------------------------------------------- question origin (KI-QB-01)
  // Only a HUMAN question can be approved. The API refuses non-HUMAN questions at publish too; this stops the save
  // first, so one AI draft cannot fail a whole release. The error is shaped like a Directus 400 so the editor sees it.
  const refuse = (message) =>
    Object.assign(new Error(message), {
      name: 'DirectusError',
      code: 'INVALID_PAYLOAD',
      status: 400,
      extensions: { reason: message },
    });

  filter('ka_survival_drafts.items.create', async (payload, _meta, context) => {
    const db = context.database ?? database;
    const slug = payload?.bank?.id;
    if (typeof slug !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug.length > 48)
      throw refuse('分類代碼錯誤');
    const previous = await db('ka_survival_drafts')
      .where({ slug })
      .orderBy('revision', 'desc')
      .first('revision', 'bank', 'sequence');
    try {
      return checkSurvivalDraft(payload, previous);
    } catch (error) {
      throw refuse(error.message);
    }
  });
  // ---------------------------------------------------------------- staff link (src/staff-link.js)
  // The 員工編號 must be a UUID that names active staff in the game database: a name or key prefix used to reach the
  // database as a raw 500 ("invalid input syntax for type uuid"). Checked against the API on save; if the API cannot
  // be reached the UUID is saved and the actions that use it check it again.
  const checkStaffLink = async (payload) => {
    if (!payload || typeof payload !== 'object' || !('ka_staff_id' in payload)) return payload;
    const { value, problem } = normaliseStaffId(payload.ka_staff_id);
    if (problem) throw refuse(problem);
    if (value) {
      const r = await signedFetch(
        env,
        'GET',
        `/internal/admin/mode?staffId=${encodeURIComponent(value)}`,
        undefined,
        AbortSignal.timeout(10_000),
      ).catch((e) => ({ ok: false, error: { code: e?.name ?? 'NETWORK' } }));
      if (r.ok && !r.data?.role) throw refuse(STAFF_NOT_FOUND);
      if (!r.ok) logger.warn(`ka-publish staff link saved without an API check (${r.status ?? r.error?.code})`);
    }
    return { ...payload, ka_staff_id: value };
  };
  filter('users.create', checkStaffLink);
  filter('users.update', checkStaffLink);

  // ---------------------------------------------------------------- question editor (src/question-editor-hook.js)
  // locks on approved content, submit check, prompt/answer previews, revisions, orphan clean-up before setup
  const questionEditor = mountQuestionEditor({ filter, action, services, getSchema, logger, refuse });
  // a save by a CMS account that is not linked to a staff id is a permission problem, not a server error
  const forbid = (message) =>
    Object.assign(new Error(message), {
      name: 'DirectusError',
      code: 'FORBIDDEN',
      status: 403,
      extensions: { reason: message },
    });
  const saveProblem = (next, aiLive) => originProblem(next, aiLive) ?? reviewProblem(next);
  filter('ka_questions.items.create', async (payload) => {
    const problem = saveProblem(payload, await aiLiveNow());
    if (problem) throw refuse(problem);
    return payload;
  });
  filter('ka_questions.items.update', async (payload, meta, context) => {
    if (!['origin', 'status', 'verified_at', 'reviewer'].some((f) => f in payload)) return payload;
    const keys = meta?.keys ?? [];
    const rows = keys.length
      ? await new ItemsService('ka_questions', { schema: context?.schema ?? (await getSchema()) }).readMany(keys, {
          fields: ['id', 'origin', 'status', 'verified_at', 'reviewer'],
        })
      : [];
    const aiLive = rows.some((r) => (payload.origin ?? r.origin) === 'AI_DRAFT') && (await aiLiveNow());
    for (const row of rows) {
      const problem = saveProblem({ ...row, ...payload }, aiLive);
      if (problem) throw refuse(problem);
    }
    return payload;
  });

  // ---------------------------------------------------------------- config check on save (KI-CMS-01)
  // A ka_config save is checked by the API's resolver first, so an out-of-range value is refused in the form with
  // its path. If the API cannot be reached the save goes through (the publish step checks again) and is logged.
  const checkedConfig = new WeakSet(); // transactions of 設定總覽, which checked the config with all its changes together
  const checkConfig = async (payload, keys, context) => {
    if (!('overrides' in payload) || checkedConfig.has(context?.database)) return payload;
    const rows = await new ItemsService('ka_config', { schema: context?.schema ?? (await getSchema()) }).readByQuery({
      limit: -1,
      fields: ['group', 'overrides'],
    });
    // a key the game does not read yet cannot be changed through the raw override either (no control that does nothing)
    const fields = await configFields();
    const targets = keys.length ? keys : payload.group ? [payload.group] : [];
    const inactive = targets.flatMap((g) =>
      inactiveChanges(fields, g, rows.find((r) => r.group === g)?.overrides, payload.overrides),
    );
    if (inactive.length)
      throw refuse(`這些設定遊戲目前沒有使用，修改不會有效果，所以不開放修改：\n${inactive.join('\n')}`);
    const r = await signedFetch(env, 'POST', '/internal/config-check', {
      config: configAfterSave(rows, keys, payload),
    }).catch((e) => ({ ok: false, error: { message: e?.message ?? String(e) } }));
    if (!r.ok) {
      logger.warn(`ka-publish: config check unavailable, save allowed: ${r.error?.message ?? r.status}`);
      return payload;
    }
    const problem = configProblem(r.data);
    if (problem) throw refuse(problem);
    return payload;
  };
  filter('ka_config.items.create', (payload, meta, context) => checkConfig(payload, [], context));
  filter('ka_config.items.update', (payload, meta, context) => checkConfig(payload, meta?.keys ?? [], context));

  // ---------------------------------------------------------------- typed config editor (KI-CMS-01, src/config-fields.js)
  let fieldsFile = null;
  async function configFields() {
    if (!fieldsFile) {
      try {
        fieldsFile = JSON.parse(await readFile(new URL('../schema/config-fields.json', import.meta.url), 'utf8'));
      } catch (e) {
        if (e?.code !== 'ENOENT') throw e;
        fieldsFile = { fields: [] };
      }
    }
    return new Map(fieldsFile.fields.map((f) => [f.key, f]));
  }
  // metadata rows follow the server schema on every start: new keys appear, retired keys go; values never live here
  async function syncConfigFields() {
    const rows = fieldRows({ fields: [...(await configFields()).values()] });
    if (!rows.length) return;
    const s = await svc(FIELDS_COLLECTION);
    for (let i = 0; i < rows.length; i += 200) await s.upsertMany(rows.slice(i, i + 200), { emitEvents: false });
    await s.deleteByQuery({ filter: { key: { _nin: rows.map((r) => r.key) } }, limit: -1 }, { emitEvents: false });
    logger.info(`ka-publish config editor: ${rows.length} keys`);
  }
  const overridesByGroup = async (schema) =>
    new Map(
      (
        await new ItemsService('ka_config', { schema: schema ?? (await getSchema()) }).readByQuery({
          limit: -1,
          fields: ['group', 'overrides'],
        })
      ).map((r) => [r.group, r.overrides ?? {}]),
    );
  filter(`${FIELDS_COLLECTION}.items.read`, async (items, meta, context) => {
    if (!Array.isArray(items) || !items.length) return items;
    const fields = await configFields();
    const groups = await overridesByGroup(context?.schema);
    return items.map((row) => fillRow(row, fields.get(row?.key), groups));
  });
  filter(`${FIELDS_COLLECTION}.items.create`, () => {
    throw refuse('設定鍵由伺服器的設定 schema 產生，不能手動新增。');
  });
  filter(`${FIELDS_COLLECTION}.items.update`, async (payload, meta, context) => {
    // the start-up sync writes metadata with emitEvents off and never reaches this filter
    const keys = (meta?.keys ?? []).map(String);
    const plan = planFieldSave(keys, payload, await configFields(), await overridesByGroup(context?.schema));
    if (plan.problem) throw refuse(plan.problem);
    // write with the editor's own permissions (a GameOps editor cannot change high-risk groups) and in the same
    // transaction; ka_config's own save filter then asks the API to validate the whole config
    const schema = context?.schema ?? (await getSchema());
    const write = async (trx) => {
      const cfg = new ItemsService('ka_config', { schema, accountability: context?.accountability ?? null, knex: trx });
      const system = new ItemsService('ka_config', { schema, knex: trx });
      const existing = new Set((await system.readByQuery({ limit: -1, fields: ['group'] })).map((r) => r.group));
      for (const [group, overrides] of plan.groups) {
        const change_reason = `${keys.join(', ')}：${plan.reason}`.slice(0, 2000);
        // a group nobody has overridden yet has no row: add an empty one (no change to the game) so the edit itself
        // is an update checked against the editor's own rules, like any other
        if (!existing.has(group))
          await system.createOne(
            { group, overrides: {}, change_reason: '（設定編輯器建立空白群組列）' },
            { emitEvents: false },
          );
        try {
          await cfg.updateOne(group, { overrides, change_reason });
        } catch (e) {
          if (e?.status === 403 || e?.code === 'FORBIDDEN' || /狀態不允許/.test(e?.message ?? ''))
            throw refuse(`你的角色不能修改「${group}」群組的設定（高風險設定由 Owner 修改，發布時需雙人核准）。`);
          throw e;
        }
      }
    };
    const db = context?.database;
    if (db?.transaction) await db.transaction(write);
    else await write(db);
    return storedPayload(payload);
  });

  // ---------------------------------------------------------------- browser CSV import of drafts (KI-QB-01)
  // The API checks the pasted sheet; the rows are created with the editor's own permissions in one transaction, so
  // an import is whole or nothing and an editor can only create what they could create by hand. Drafts only.
  action('ka_question_imports.items.create', async ({ key, payload }, { accountability, database }) => {
    const imports = await svc('ka_question_imports');
    const finish = (status, report, ids = null) =>
      imports.updateOne(key, { status, report, created_questions: ids }, { emitEvents: false }).catch(() => null);
    if (
      payload?.csv_file ||
      payload?.launch_catalog ||
      payload?.pack_zip ||
      payload?.launch_survival ||
      payload?.survival_off?.length
    )
      return importBankFile(key, payload, accountability, finish);
    try {
      const schema = await getSchema();
      // image questions: the pictures of the chosen folder, by file name, with the sha256 of their bytes
      const pictures = await folderPictures(payload?.image_folder, schema, accountability);
      if (pictures.problems.length) return await finish('failed', importReport(null, null, pictures.problems));
      const r = await signedFetch(env, 'POST', '/internal/question-drafts/check', {
        csv: String(payload?.csv ?? ''),
        images: Object.fromEntries([...pictures.files].map(([name, f]) => [name, f.sha256])),
      });
      if (!r.ok) return await finish('failed', `檢查服務沒有回應：${r.error?.message ?? r.status}`);
      if (!r.data.ok) return await finish('failed', importReport(r.data, null));
      const against = r.data.questions
        .map((q) => [q.key, writingProblem(q.prompt, q.mc?.options, q.mc?.correctIndex)])
        .filter(([, problem]) => problem);
      if (against.length)
        return await finish(
          'failed',
          importReport(
            r.data,
            null,
            against.map(([k, problem]) => `${k}：${problem}`),
          ),
        );
      const topics = await new ItemsService('ka_topics', { schema }).readByQuery({ limit: -1, fields: ['id', 'slug'] });
      const prompts = r.data.questions.filter((q) => !isImagePrompt(q)).map((q) => q.prompt.trim());
      const existing = prompts.length
        ? await new ItemsService('ka_prompts', { schema }).readByQuery({
            limit: -1,
            fields: ['text'],
            filter: { text: { _in: prompts } },
          })
        : [];
      const { problems, plan } = planDraftImport(
        r.data.questions,
        new Map(topics.map((t) => [t.slug, t.id])),
        new Set(existing.map((p) => p.text)),
        await existingImageIndex(r.data.questions, schema, topics),
        new Map([...pictures.files].map(([name, f]) => [name, f.id])),
      );
      if (problems.length) return await finish('failed', importReport(r.data, null, problems));
      const createdMedia = [];
      const ids = await database.transaction(async (trx) => {
        const as = (c) => new ItemsService(c, { schema, accountability, knex: trx });
        const [qs, ps, vs, os] = ['ka_questions', 'ka_prompts', 'ka_variants', 'ka_options'].map(as);
        const ms = as('ka_media');
        const out = [];
        for (const item of plan) {
          const question = await qs.createOne(item.question);
          // the picture is processed and stored after the commit (processRow below), as for a hand-made row
          const media = item.media ? await ms.createOne(item.media, { emitEvents: false }) : null;
          if (media) createdMedia.push(media);
          const prompt = await ps.createOne({ ...item.prompt, ...(media ? { media } : {}), question });
          for (const v of item.variants) {
            const variant = await vs.createOne({ ...v.row, question, prompt });
            for (const o of v.options) await os.createOne({ ...o, variant });
          }
          out.push(question);
        }
        return out;
      });
      for (const id of createdMedia) await run('media', processRow(id, accountability));
      // previews are written by the system after the commit (the importing role may not write those fields)
      await questionEditor
        .refresh(ids)
        .catch((e) => logger.warn(`ka-publish question previews after import not filled: ${e?.message ?? e}`));
      // ADR 0038: with flags.aiQuestionsLive on, AI text questions are approved by the system right away (the importing
      // role cannot approve) and go live with the next published release. Image questions stay drafts.
      const live = await approveAiImports(r.data.questions, ids, schema);
      await finish('imported', importReport(r.data, ids.length) + live.note, ids);
    } catch (e) {
      await finish('failed', `匯入失敗，沒有建立任何題目：${e?.message ?? e}`);
    }
  });

  // imports under way: they keep the CMS awake (hasWork), because thousands of pictures take longer than its idle time
  let imports = 0;

  /**
   * ADR 0039: a whole bank from one uploaded CSV, approved on the Owner's own order. Only an administrator or the Owner
   * can fill csv_file (no other policy lists the field). Runs after the request; the row's report shows the progress.
   */
  async function importBankFile(key, payload, accountability, finish) {
    imports++;
    try {
      if (!accountability?.admin && (await modeOf(await staffIdOfUser(accountability?.user))).role !== 'OWNER')
        return await finish('failed', '整個題庫檔只有 Owner 可以匯入。');
      const pack = payload.pack_zip ? await importPack(payload.pack_zip, accountability, finish) : '';
      const survival =
        payload.launch_survival || payload.survival_off?.length
          ? await launchSurvival(payload, accountability, finish)
          : '';
      const art = [pack, survival].filter(Boolean).join('\n\n');
      if (!payload.csv_file)
        return await finish(
          'imported',
          [art, payload.launch_catalog ? await launchCatalog() : ''].filter(Boolean).join('\n\n'),
        );
      if (!(await aiLiveNow()))
        return await finish('failed', '請先在「設定」打開 flags.aiQuestionsLive（AI 題目可以上架），再匯入。');
      const editedBy = await staffIdOf(accountability);
      const storePicture = (bytes) =>
        editedBy
          ? signedFetch(env, 'POST', '/internal/media', { editedBy, dataBase64: bytes.toString('base64') })
          : { ok: false, error: { message: unlinkedMessage('上傳媒體') } };
      const result = await importBank(
        (await uploadedBytes(payload.csv_file)).toString('utf8'),
        // every readable choice question may be ranked; flags.aiQuestionsRanked is the one switch for all of them
        { ranked: true, retireExisting: payload.retire_existing === true },
        {
          database,
          topics: officialTopics,
          check: (csv, images) => signedFetch(env, 'POST', '/internal/question-drafts/check', { csv, images }),
          storePicture,
          shrinker: () => {
            const sharp = directusSharp();
            return (bytes) => shrinkPicture(sharp, bytes);
          },
          previews: { prompt: promptPreview, answer: answerPreview },
          progress: (text) => finish('running', text),
        },
      );
      const failed = result.problems.length > 0;
      const launched = !failed && payload.launch_catalog ? `\n\n${await launchCatalog()}` : '';
      await finish(failed ? 'failed' : 'imported', (art ? `${art}\n\n` : '') + bankReport(result) + launched);
    } catch (e) {
      logger.error(`ka-publish bank import: ${e?.stack ?? e}`);
      await finish(
        'failed',
        `匯入中斷：${String(e?.message ?? e)
          .split(' - ')
          .at(-1)
          .slice(0, 300)}\n再匯入同一個檔案就會接著做，已經有的題目會自動略過。`,
      );
    } finally {
      imports--;
    }
  }

  async function uploadedBytes(fileId) {
    const { stream } = await new services.AssetsService({ schema: await getSchema() }).getAsset(fileId);
    const chunks = [];
    for await (const c of stream) chunks.push(c);
    return Buffer.concat(chunks);
  }

  /**
   * 圖檔包 or 逛三園題庫包. A zip with a manifest.json holds art (art-pack.js): every picture of the zip becomes a draft asset version, rendered by the usual queue. The
   * key in a file's description makes a repeat harmless: a version made from the same master is left alone.
   */
  async function importPack(fileId, accountability, finish) {
    const zip = readZip(await uploadedBytes(fileId));
    if (!zip.has('manifest.json')) return importSurvivalPack(zip, accountability);
    return packReport(await importArt(zip, accountability, finish));
  }

  async function importArt(zip, accountability, finish = async () => null) {
    const { items, problems } = readArtPack(zip);
    if (problems.length) throw new Error(`圖檔包有問題，沒有匯入：${problems.slice(0, 5).join('；')}`);
    const schema = await getSchema();
    const files = new services.FilesService({ schema });
    const assets = new ItemsService('ka_cosmetic_assets', { schema, accountability });
    const report = { created: 0, skipped: 0 };
    for (const [i, item] of items.entries()) {
      if (i % 10 === 0) await finish('running', `圖檔包：${i} / ${items.length}`);
      const have = async (key) =>
        (await files.readByQuery({ limit: 1, fields: ['id'], filter: { description: { _eq: key } } }))[0]?.id ?? null;
      const store = async (f) =>
        (await have(f.key)) ??
        (await files.uploadOne(Readable.from([f.bytes]), {
          storage: String(env.STORAGE_LOCATIONS ?? 'local')
            .split(',')[0]
            .trim(),
          filename_download: f.name,
          title: `${item.row.asset_id}.${f.id}`,
          type: f.name.endsWith('.png') ? 'image/png' : 'image/webp',
          description: f.key,
        }));
      const source = await store(item.source);
      const same = await assets.readByQuery({
        limit: 1,
        fields: ['id'],
        filter: { asset_id: { _eq: item.row.asset_id }, source: { _eq: source } },
      });
      if (same.length) {
        report.skipped++;
        continue;
      }
      const extra = [];
      for (const e of item.extras) extra.push({ id: e.id, file: await store(e) });
      await assets.createOne({ ...item.row, source, ...(extra.length ? { extra_sources: extra } : {}) });
      report.created++;
    }
    return report;
  }

  /** 逛三園題庫包 (survival-draft.js): all categories of the zip, or none when one of them has a problem. */
  async function importSurvivalPack(files, accountability) {
    const schema = await getSchema();
    const drafts = new ItemsService('ka_survival_drafts', { schema, accountability });
    const latest = new Map();
    for (const row of await drafts.readByQuery({ limit: -1, sort: ['revision'] })) latest.set(row.slug, row);
    const { rows, problems, same } = survivalPackRows(files, latest);
    if (problems.length) throw new Error(`題庫包有問題，沒有匯入：${problems.slice(0, 5).join('；')}`);
    if (!rows.length && !same) throw new Error('壓縮檔裡沒有逛三園主題');
    await database.transaction(async (trx) => {
      const as = new ItemsService('ka_survival_drafts', { schema, accountability, knex: trx });
      for (const row of rows) await as.createOne(row);
    });
    const answers = rows.reduce((n, row) => n + row.total, 0);
    return `逛三園題庫包：存入 ${rows.length} 個主題草稿、${answers} 個答案${same ? `，${same} 個沒有變動、已略過` : ''}。`;
  }

  /**
   * 逛三園主題全部上架／下架 (ADR 0042): the newest saved revision of every category goes to the game database, without a
   * content release. 下架主題 wins over the tick. A call the API refuses is repeated one by one, so one bad category
   * does not hold back the rest.
   */
  async function launchSurvival(payload, accountability, finish) {
    const staffId = await staffIdOf(accountability);
    if (!staffId) throw new Error('你的帳號還沒有連結員工身分，不能上架逛三園主題');
    const rows = await new ItemsService('ka_survival_drafts', { schema: await getSchema() }).readByQuery({ limit: -1 });
    const newest = newestDrafts(rows);
    const off = findCategories(payload.survival_off, newest);
    const report = {
      published: 0,
      unchanged: 0,
      answers: 0,
      open: true,
      retired: [],
      problems: off.unknown.map((e) => `找不到主題「${e}」`),
    };
    const send = (list) =>
      signedFetch(env, 'POST', '/internal/admin/survival/banks/publish', { staffId, banks: list.map((r) => r.bank) });
    const count = (r, list) => {
      report.published += r.data.published.length;
      report.unchanged += r.data.unchanged.length;
      report.answers += list.reduce((n, row) => n + row.total, 0);
      report.open &&= r.data.open;
    };
    if (payload.launch_survival) {
      const list = [...newest.values()].filter((r) => !off.ids.includes(r.slug));
      for (const [i, some] of batches(list).entries()) {
        await finish('running', `逛三園上架：${i * BANKS_PER_CALL} / ${list.length}`);
        const r = await send(some);
        if (r.ok) {
          count(r, some);
          continue;
        }
        if (r.status !== 400) throw new Error(`遊戲伺服器沒有接受逛三園主題：${r.error?.message ?? r.status}`);
        for (const row of some) {
          const one = await send([row]);
          if (one.ok) count(one, [row]);
          else report.problems.push(`${row.name}：${one.error?.message ?? one.status}`);
        }
      }
    }
    if (off.ids.length) {
      const r = await signedFetch(env, 'POST', '/internal/admin/survival/banks/retire', { staffId, ids: off.ids });
      if (!r.ok) throw new Error(`下架沒有成功：${r.error?.message ?? r.status}`);
      report.retired = r.data.retired.map((id) => newest.get(id)?.name ?? id);
    }
    return survivalReport(report);
  }

  // A 全部上架 that met pictures still being rendered finishes by itself once the last one is done, so the Owner ticks
  // it once. Only the newest such row counts, and only while its report still says that it waits.
  const waitingLaunch = async () => {
    const row = await database('ka_question_imports')
      .where({ launch_catalog: true, status: 'imported' })
      .orderBy('date_created', 'desc')
      .first('id', 'report', 'date_created');
    return launchWaits(row, Date.now()) ? row : null;
  };
  const rendering = async () => {
    const [{ n }] = await database('ka_cosmetic_assets')
      .where({ status: 'draft' })
      .whereIn('job_status', ['queued', 'processing'])
      .count({ n: '*' });
    return Number(n) > 0;
  };
  const hasWork = async () => imports > 0 || releasing > 0 || (await rendering()) || (await waitingLaunch()) !== null;
  async function finishLaunch() {
    const row = await waitingLaunch();
    if (!row || (await rendering())) return;
    const report = `圖片都產生完，系統已自動裝上。\n${await launchCatalog()}`;
    await (await svc('ka_question_imports')).updateOne(row.id, { report }, { emitEvents: false });
  }

  /** 全部上架 (launch.js): runs as the system after importBankFile checked that the Owner asked for it. */
  async function launchCatalog() {
    const schema = await getSchema();
    const items = (c) => new ItemsService(c, { schema });
    const all = async (c) => (schema.collections[c] ? await items(c).readByQuery({ limit: -1 }) : []);
    const approve = async (c, ids) => {
      for (const id of ids) await items(c).updateOne(id, { status: 'approved' });
      return ids.length;
    };
    // without the schema files next to the hook the names and prices stay as they are; everything else still launches
    const seeds = await readFile(new URL('../schema/seed-items.json', import.meta.url), 'utf8').then(
      (t) => JSON.parse(t).items,
      () => [],
    );
    const relabelled = relabelShop(
      await all('ka_shop_items'),
      seeds.filter((s) => s.collection === 'ka_shop_items').map((s) => s.item),
    );
    for (const { id, patch } of relabelled) await items('ka_shop_items').updateOne(id, patch);
    // pictures that came in a 造型圖檔包 and are rendered: approve them and put them on their shop items
    const assets = await all('ka_cosmetic_assets');
    const sources = await new services.FilesService({ schema }).readByQuery({
      limit: -1,
      fields: ['id', 'description'],
      filter: { id: { _in: [...new Set(assets.map((a) => a.source).filter(Boolean))] } },
    });
    const art = linkArt(assets, await all('ka_shop_items'), new Map(sources.map((f) => [f.id, f.description])));
    await approve('ka_cosmetic_assets', art.approve);
    for (const l of art.link) await items('ka_shop_items').updateOne(l.item, { asset_version: l.version });
    const shopRows = await all('ka_shop_items');
    const shop = launchShop(shopRows, new Set(BUNDLED_ART));
    for (const id of shop.retire) await items('ka_shop_items').updateOne(id, { status: 'retired' });
    const ready = new Set([...shopRows.filter((r) => r.status === 'approved').map((r) => r.id), ...shop.approve]);
    const products = launchProducts(await all('ka_store_products'), ready);
    const drafts = async (c) => (await all(c)).filter((r) => r.status === 'draft').map((r) => r.id);
    const report = {
      items: await approve('ka_shop_items', shop.approve),
      relabelled: relabelled.length,
      art,
      retired: shop.retire.length,
      waiting: shop.waiting,
      products: await approve('ka_store_products', products.approve),
      productsWaiting: products.waiting.length,
      achievements: await approve('ka_achievements', await drafts('ka_achievements')),
      missions: await approve('ka_missions', await drafts('ka_missions')),
      flags: [],
    };
    const row = (await all('ka_config')).find((r) => r.group === 'flags');
    report.flags = LAUNCH_FLAGS.filter((f) => row?.overrides?.[f] !== true);
    if (report.flags.length) {
      const overrides = { ...(row?.overrides ?? {}), ...Object.fromEntries(report.flags.map((f) => [f, true])) };
      const change_reason = 'Owner 全部上架（題目匯入頁）';
      if (row) await items('ka_config').updateOne('flags', { overrides, change_reason });
      else await items('ka_config').createOne({ group: 'flags', overrides, change_reason });
    }
    return launchReport(report);
  }

  /**
   * ADR 0038: approve the AI text questions of a finished import when flags.aiQuestionsLive is on. Runs as the system
   * (the importer's role can only create drafts) through the normal update path, so the origin and review checks still
   * apply; the structure was checked by the import's validator. A failure leaves the rows as drafts and says so in the
   * report; the import itself stands.
   */
  async function approveAiImports(questions, ids, schema) {
    if (!(await aiLiveNow())) return { approved: 0, note: '' };
    const pick = ids.filter((_, i) => questions[i]?.origin === 'AI_DRAFT' && !isImagePrompt(questions[i]));
    if (!pick.length) return { approved: 0, note: '' };
    try {
      await new ItemsService('ka_questions', { schema }).updateMany(pick, {
        status: 'approved',
        reviewer: AI_AUTO_REVIEWER,
        verified_at: new Date().toISOString(),
      });
      return {
        approved: pick.length,
        note: `\n已自動上架 ${pick.length} 題 AI 題目（下次發布後玩家才看得到；主題標籤有 duel 的會進極限攻防排位）。`,
      };
    } catch (e) {
      logger.warn(`ka-publish AI auto-approval failed: ${e?.message ?? e}`);
      return { approved: 0, note: `\nAI 題目自動上架失敗，題目保留為草稿：${e?.message ?? e}` };
    }
  }

  /** Pictures of an import's folder: file name → { id, sha256 of the original bytes }. */
  async function folderPictures(folder, schema, accountability) {
    const files = new Map();
    if (!folder) return { files, problems: [] };
    const problems = [];
    const rows = await new ItemsService('directus_files', { schema, accountability }).readByQuery({
      limit: -1,
      fields: ['id', 'filename_download', 'type', 'filesize'],
      filter: { folder: { _eq: folder } },
    });
    const assets = new services.AssetsService({ schema });
    for (const f of rows) {
      if (!/^image\/(jpeg|png|webp)$/.test(f.type ?? '')) continue;
      if (files.has(f.filename_download)) {
        problems.push(`資料夾裡有兩張圖片都叫 ${f.filename_download}，請改名後再匯入`);
        continue;
      }
      if (Number(f.filesize) > 20 * 1024 * 1024) {
        problems.push(`${f.filename_download} 超過 20 MB，請縮小後再上傳`);
        continue;
      }
      const { stream } = await assets.getAsset(f.id);
      const hash = createHash('sha256');
      for await (const c of stream) hash.update(c);
      files.set(f.filename_download, { id: f.id, sha256: hash.digest('hex') });
    }
    if (!files.size) problems.push('選的資料夾裡沒有 JPG、PNG 或 WebP 圖片');
    return { files, problems };
  }

  /**
   * The image questions already in the CMS that an import is checked against (drafts.js emptyImageIndex): those that
   * use one of the import's pictures, and those whose typed answer is one of the import's answers. Retired questions
   * count too: a retired fact is not made again under another family.
   */
  async function existingImageIndex(questions, schema, topics) {
    const index = emptyImageIndex();
    const images = questions.filter(isImagePrompt);
    if (!images.length) return index;
    const read = (c, query) => new ItemsService(c, { schema }).readByQuery({ limit: -1, ...query });
    const shas = [...new Set(images.map((q) => q.media?.sha256).filter(Boolean))];
    const answers = [...new Set(images.map((q) => q.text?.canonical).filter(Boolean))];
    // image prompts reached through the pictures, and typed variants reached through the answers
    const media = shas.length
      ? await read('ka_media', { fields: ['id', 'source_sha256'], filter: { source_sha256: { _in: shas } } })
      : [];
    const byAnswerVariants = answers.length
      ? await read('ka_variants', {
          fields: ['prompt', 'canonical'],
          filter: { _and: [{ answer_mode: { _eq: 'TEXT_ENTRY' } }, { canonical: { _in: answers } }] },
        })
      : [];
    const promptFilter = [
      ...(media.length ? [{ media: { _in: media.map((m) => m.id) } }] : []),
      ...(byAnswerVariants.length ? [{ id: { _in: [...new Set(byAnswerVariants.map((v) => v.prompt))] } }] : []),
    ];
    if (!promptFilter.length) return index;
    const prompts = (
      await read('ka_prompts', { fields: ['id', 'question', 'media', 'type'], filter: { _or: promptFilter } })
    ).filter((p) => p.type === 'IMAGE' || p.type === 'IMAGE_TEXT');
    if (!prompts.length) return index;
    const mediaRows = await read('ka_media', {
      fields: ['id', 'source_sha256'],
      filter: { id: { _in: [...new Set(prompts.map((p) => p.media).filter(Boolean))] } },
    });
    const shaOf = new Map(mediaRows.map((m) => [String(m.id), m.source_sha256]));
    const variants = await read('ka_variants', {
      fields: ['prompt', 'canonical'],
      filter: { _and: [{ answer_mode: { _eq: 'TEXT_ENTRY' } }, { prompt: { _in: prompts.map((p) => p.id) } }] },
    });
    const questionRows = await read('ka_questions', {
      fields: ['id', 'topics', 'fact_family_id'],
      filter: { id: { _in: [...new Set(prompts.map((p) => p.question))] } },
    });
    const slugOf = new Map(topics.map((t) => [String(t.id), t.slug]));
    const questionById = new Map(questionRows.map((q) => [String(q.id), q]));
    const add = (map, key, value) => {
      if (!map.has(key)) map.set(key, new Set());
      map.get(key).add(value);
    };
    for (const v of variants) {
      const p = prompts.find((x) => String(x.id) === String(v.prompt));
      const q = p && questionById.get(String(p.question));
      if (!q || !v.canonical) continue;
      const slugs = (q.topics ?? []).map((t) => slugOf.get(String(t))).filter(Boolean);
      const sha = shaOf.get(String(p.media));
      if (sha) index.keys.add(imageQuestionKey(sha, v.canonical, slugs));
      for (const slug of slugs) {
        add(index.byAnswer, imageAnswerKey(slug, v.canonical), String(q.fact_family_id));
        if (sha) add(index.byPicture, imagePictureKey(sha, slug), normalizedAnswer(v.canonical));
      }
    }
    return index;
  }

  /**
   * Turn deactivated QuizMan collections back on (see setup.js inactiveCollections). Directus refuses when the licence
   * has no room: those stay off and the log names them with the licence's limit, so the Owner can see why a menu item
   * opens as "page not found". One failure never stops the others or the rest of the setup.
   */
  async function reactivateCollections(names) {
    if (!names.length) return;
    const cs = new services.CollectionsService({ schema: await getSchema() });
    const back = [];
    const refused = [];
    for (const name of names) {
      try {
        await cs.updateOne(name, { meta: { status: 'active' } });
        back.push(name);
      } catch (e) {
        refused.push(`${name}（${e?.message ?? e}）`);
      }
    }
    if (back.length) logger.warn(`ka-publish setup: turned deactivated collections back on: ${back.join(', ')}`);
    if (refused.length)
      logger.error(
        `ka-publish setup: collections are deactivated and the licence does not allow turning them back on, so they open as "page not found" in the CMS: ${refused.join('; ')}. Check Settings → License (status and the collections limit).`,
      );
  }

  // Setup problems also go to 權限檢查報告 (ka_cms_access_reports), so they can be read in the CMS and from the CMS
  // database without the container logs. Best effort: a report that cannot be written is only logged.
  async function recordSetupProblems(lines) {
    try {
      await (
        await svc('ka_cms_access_reports')
      ).createOne({
        versions: 'setup',
        critical: lines.length,
        warnings: 0,
        changes: 0,
        summary: ['後台表格設定的問題（其餘步驟照常完成）：', ...lines].join('\n').slice(0, 8000),
      });
    } catch (e) {
      logger.warn(`ka-publish setup report not written: ${e?.message ?? e}`);
    }
  }

  // A presentation field saved without the `alias` special is invisible to Directus (src/setup.js aliasRepairs):
  // add it in place, then save the field once through the service so the CMS drops its cached schema.
  async function repairAliasFields(collections) {
    for (const r of aliasRepairs(collections)) {
      const n = await database('directus_fields')
        .where({ collection: r.collection, field: r.field, special: r.stored })
        .update({ special: r.wanted });
      if (!n) continue;
      logger.warn(`ka-publish setup: ${r.collection}.${r.field} special ${r.stored} → ${r.wanted}`);
      await new services.FieldsService({ schema: await getSchema({ bypassCache: true }) })
        .updateField(r.collection, { field: r.field, meta: { special: r.wanted.split(',') } })
        .catch((e) =>
          logger.warn(`ka-publish setup: ${r.collection}.${r.field} cache refresh failed: ${e?.message ?? e}`),
        );
    }
  }

  async function setupTables() {
    const load = async (name) => {
      try {
        return JSON.parse(await readFile(new URL(`../schema/${name}`, import.meta.url), 'utf8'));
      } catch (e) {
        if (e?.code === 'ENOENT') return null;
        throw e;
      }
    };
    const collections = await load('collections.json');
    if (!collections) {
      logger.warn('ka-publish table setup skipped: schema/collections.json is not next to the hook');
      return;
    }
    const dashboards = await load('dashboards.json');
    const seeds = await load('seed-items.json');
    // first of all: Directus refuses to read a deactivated collection, so every later step would fail on it. Existing
    // collections come back before new ones are created, so a licence with room for only some keeps those with data.
    const metaNow = Object.fromEntries(
      (await new services.CollectionsService({ schema: await getSchema() }).readByQuery()).map((c) => [
        c.collection,
        c.meta ?? {},
      ]),
    );
    await reactivateCollections(inactiveCollections(collections, metaNow));
    await repairAliasFields(collections);
    let current = await readCurrentWithServices(services, getSchema, collections, seeds);
    // the question foreign keys cannot be added while rows point at a question, prompt or variant that is gone
    if (await questionEditor.cleanOrphans(current.relations))
      current = await readCurrentWithServices(services, getSchema, collections, seeds);
    const ops = planSetup({ collections, dashboards, seeds }, current);
    if (!ops.length) logger.info('ka-publish table setup: nothing to add');
    else {
      const { applied, skipped, failed } = await applySetup(ops, serviceRunner(services, getSchema), (line) =>
        logger.info(`ka-publish setup ${line}`),
      );
      logger.info(`ka-publish table setup: ${applied} changes applied`);
      const problems = [
        ...(skipped.length
          ? [
              `資料表沒有建立（Directus 授權的資料表數量已滿）：${skipped.join(', ')}。請到 Settings → License 看方案與上限。`,
            ]
          : []),
        ...failed.map((f) => `表格設定步驟失敗：${f.step}｜${f.message}`),
      ];
      if (problems.length) {
        logger.error(`ka-publish setup problems: ${problems.join(' / ')}`);
        await recordSetupProblems(problems);
      }
    }
    // the 所屬主題 dropdown first: the preview backfill below can take minutes on a quarter CPU
    await questionEditor
      .syncTopicChoices()
      .catch((e) => logger.warn(`ka-publish topic choices not set: ${e?.message ?? e}`));
    // previews for questions made before prompt_preview / answer_preview existed (own failure, never blocks setup)
    await questionEditor
      .backfill()
      .catch((e) => logger.warn(`ka-publish question previews not filled: ${e?.message ?? e}`));
  }

  async function setupNavigation() {
    let nav;
    try {
      nav = JSON.parse(await readFile(new URL('../schema/navigation.json', import.meta.url), 'utf8'));
    } catch (e) {
      if (e?.code === 'ENOENT')
        return logger.warn('ka-publish navigation skipped: schema/navigation.json is not next to the hook');
      throw e;
    }
    const ops = planNavigation(nav, await readNavigationWithServices(services, getSchema));
    if (!ops.length) return logger.info('ka-publish navigation: nothing to change');
    const run = navigationRunner(services, getSchema);
    for (const o of ops) {
      await run(o);
      logger.info(`ka-publish navigation ${describeNavigationOp(o)}`);
    }
    logger.info(`ka-publish navigation: ${ops.length} changes applied`);
  }

  // Directus makes no index for a relation, so opening one question read every prompt, variant and option in the bank
  async function indexQuestions() {
    try {
      for (const [table, column] of QUESTION_INDEXES)
        await database.raw(`CREATE INDEX IF NOT EXISTS ${table}_${column}_index ON ${table} (${column})`);
    } catch (e) {
      logger.warn(`ka-publish question indexes stopped, tried again on the next start: ${e?.message ?? e}`);
    }
  }

  // over-long question prompts get their shorter wording once (src/question-rewrites.js); own failure, never blocks setup
  async function shortenQuestions() {
    try {
      const n = await applyRewrites(database, questionRewrites);
      if (n) logger.info(`ka-publish question rewrites: ${n} prompts shortened`);
    } catch (e) {
      logger.warn(`ka-publish question rewrites stopped, continued on the next start: ${e?.message ?? e}`);
    }
  }

  // the columns a list shows before anyone has arranged it (src/list-defaults.js); an arrangement is never replaced
  async function setupLists() {
    const presets = new services.PresetsService({ schema: await getSchema() });
    const shared = await presets.readByQuery({
      limit: -1,
      fields: ['collection', 'bookmark'],
      filter: { user: { _null: true }, role: { _null: true } },
    });
    const missing = missingListDefaults(shared);
    for (const collection of missing) await presets.createOne(listDefaults(collection));
    // 設定總覽 in the menu opens the settings page for everyone, whatever list view they had before
    await presets.updateByQuery(
      {
        filter: {
          collection: { _eq: FIELDS_COLLECTION },
          _or: [{ layout: { _null: true } }, { layout: { _neq: SETTINGS_LAYOUT } }],
        },
        limit: -1,
      },
      { layout: SETTINGS_LAYOUT },
    );
    if (missing.length) logger.info(`ka-publish lists: default columns set for ${missing.join(', ')}`);
  }

  async function setupAccess() {
    const dir = new URL('../schema/access/', import.meta.url);
    let names;
    try {
      names = migrationFiles(await readdir(dir));
    } catch (e) {
      if (e?.code === 'ENOENT')
        return logger.warn('ka-publish access setup skipped: schema/access is not next to the hook');
      throw e;
    }
    const migrations = [];
    for (const n of names) migrations.push(JSON.parse(await readFile(new URL(n, dir), 'utf8')));
    const items = async (c) => new ItemsService(c, { schema: await getSchema() });
    const repair = String(env.KA_ACCESS_REPAIR ?? 'invariants') === 'all' ? 'all' : 'invariants';
    const run = accessRunner(services, getSchema, items);
    // KA_ACCESS_RULES: native (licence with custom permission rules), hook (guard.js enforces them) or auto (default):
    // try native and fall back to hook the first time Directus refuses a rule. Either way every rule is enforced.
    const wanted = String(env.KA_ACCESS_RULES ?? 'auto');
    const attempt = async (rules) => {
      const applied = await (
        await items('ka_cms_migrations')
      ).readByQuery({ limit: -1, fields: ['version', 'checksum'] });
      const current = await readAccessWithServices(services, getSchema);
      const plan = planAccess({ migrations, applied, current, repair, rules });
      for (const o of plan.ops) await run(o);
      return plan;
    };
    let ops, report;
    try {
      ({ ops, report } = await attempt(wanted === 'hook' ? 'hook' : 'native'));
      accessRules = wanted === 'hook' ? 'hook' : 'native';
    } catch (e) {
      if (wanted !== 'auto' || !isRuleRestriction(e)) throw e;
      logger.warn('ka-publish access: Directus refused a custom permission rule (licence); the hook enforces them');
      ({ ops, report } = await attempt('hook'));
      accessRules = 'hook';
    }
    guard.refresh();
    logger.info(`ka-publish access rules: ${accessRules}`);
    const text = reportText(report);
    for (const line of text.split('\n')) logger[report.critical.length ? 'warn' : 'info'](`ka-publish access ${line}`);
    // keep a row only when something happened, so a quiet restart leaves no noise
    if (ops.length || report.critical.length || report.warnings.length)
      await (
        await items('ka_cms_access_reports')
      ).createOne({
        versions: report.versions.join(', '),
        critical: report.critical.length,
        warnings: report.warnings.length,
        changes: ops.length,
        summary: text,
      });
  }
  const svc = async (collection) => new ItemsService(collection, { schema: await getSchema() }); // system context, read-only use

  /**
   * ADR 0038: flags.aiQuestionsLive as the CMS config holds it now (the next release carries the same value). Read in
   * system context. Fails closed: when the config cannot be read (no ka_config collection, as on a CMS kept under the
   * Core collection cap, or any read error) the switch counts as off, so question saves keep the HUMAN-only rule
   * instead of being refused.
   */
  async function aiLiveNow() {
    try {
      const rows = await new ItemsService('ka_config', { schema: await getSchema() }).readByQuery({
        limit: 1,
        fields: ['overrides'],
        filter: { group: { _eq: 'flags' } },
      });
      return aiQuestionsLive({ flags: rows[0]?.overrides });
    } catch (e) {
      logger.warn(`ka-publish flags.aiQuestionsLive unreadable, treated as off: ${e?.message ?? e}`);
      return false;
    }
  }

  // ---------------------------------------------------------------- permission guard (src/guard.js)
  // Enforces every declared access rule that Directus is not holding itself (no licence for custom rules).
  let accessRules = 'unknown';
  const guard = mountGuard({
    filter,
    services,
    getSchema,
    logger,
    refuse,
    loadDeclared: async () => {
      const dir = new URL('../schema/access/', import.meta.url);
      let names = [];
      try {
        names = migrationFiles(await readdir(dir));
      } catch (e) {
        if (e?.code !== 'ENOENT') throw e;
      }
      const all = [];
      for (const n of names) all.push(JSON.parse(await readFile(new URL(n, dir), 'utf8')));
      const applied = new Set(
        (await (await svc('ka_cms_migrations')).readByQuery({ limit: -1, fields: ['version'] }).catch(() => [])).map(
          (r) => r.version,
        ),
      );
      return foldMigrations(all.filter((m) => applied.has(m.version))).policies;
    },
  });

  async function readAll(name, filter) {
    return (await svc(name)).readByQuery({ limit: -1, ...(filter ? { filter } : {}) });
  }

  // The bank's tables, straight from the database. Read through Directus, every question also collects the ids of its
  // prompts, variants and options: seven more queries, and most of the time and memory of a release. Ordered by id as
  // Directus orders them, so the content hash stays the same.
  const readBank = async () => {
    const all = (table, columns) => database(table).select(columns).orderBy('id');
    return {
      questions: await all('ka_questions', QUESTION_COLUMNS).where({ status: 'approved' }),
      prompts: await all('ka_prompts', ['id', 'question', 'type', 'text', 'media', 'instruction_key']),
      variants: await all('ka_variants', [
        ...['id', 'question', 'prompt', 'answer_mode', 'difficulty', 'ranked_eligible', 'canonical', 'aliases'],
        ...['negatives', 'profile', 'category_label', 'length_hint'],
      ]),
      options: await all('ka_options', ['id', 'variant', 'option_key', 'text', 'correct']),
      media: await all('ka_media', [
        ...['id', 'thumb', 'object_key', 'sha256', 'mime', 'width', 'height', 'bytes', 'alt', 'rights_ref', 'status'],
      ]).where({ status: 'approved' }),
    };
  };

  // ---------------------------------------------------------------- publish on approval
  // The config overrides (one ka_config row per group; the API rejects unknown groups/keys) and the manifest for a
  // release. createdAt comes from the server-stamped date_created so a re-sent release hashes identically.
  async function releaseContent(rel, approvals) {
    const cfg = {};
    for (const row of await readAll('ka_config')) {
      if (!CFG_GROUPS.includes(row.group)) {
        logger.warn(`ka-publish: ignoring unknown ka_config group ${row.group}`);
        continue;
      }
      if (row.overrides && Object.keys(row.overrides).length) cfg[row.group] = row.overrides;
    }
    // a CMS that has not run access migration 0022 yet has no store products of its own
    const products = await readAll('ka_store_products').catch(() => []);
    const config = withStoreProducts(cfg, products);
    const shopItems = await readAll('ka_shop_items');
    // a CMS that has not created ka_cosmetic_assets yet has no art to send; once any item links a version, a read
    // failure stops the publish instead of sending the item without its art
    const cosmeticAssets = await readAll('ka_cosmetic_assets').catch((e) => {
      if (shopItems.some((s) => s.asset_version)) throw e;
      logger.warn(`ka-publish: cosmetic assets not read: ${e?.message ?? e}`);
      return [];
    });
    const cms = {
      topics: await readAll('ka_topics'),
      ...(await readBank()),
      shopItems,
      cosmeticAssets,
      skus: storeSkusOf(await readAll('ka_store_skus'), products),
      announcements: await readAll('ka_announcements'),
      offers: await readAll('ka_official_offers'),
      // operations-ready catalogs: a CMS that has not run access migration 0016 yet has none to send
      achievements: await readAll('ka_achievements').catch(() => []),
      missions: await readAll('ka_missions').catch(() => []),
      cfg: config,
    };
    const manifest = buildManifest(cms, { ...rel, approvals, now: Date.parse(rel.date_created) });
    return { cfg: config, manifest, tooLong: tooLongQuestions(cms) };
  }

  // The operating mode and the staff role come from the API (the Owner's stored choice, else OPERATING_MODE on the API
  // Worker), never from the CMS. Fail closed: an unreachable API or an unknown mode reads as UNKNOWN with no role, and
  // every step that depends on the mode refuses (owner.js MODE_UNKNOWN_TEXT); it never falls back to another mode.
  async function modeOf(staffId) {
    const r = await signedFetch(env, 'GET', `/internal/admin/mode?staffId=${encodeURIComponent(staffId ?? '')}`);
    const known = r.ok && (r.data?.mode === 'SINGLE_OWNER' || r.data?.mode === 'MULTI_APPROVER');
    return known ? { mode: r.data.mode, role: r.data.role ?? null } : { mode: 'UNKNOWN', role: null };
  }

  // The last published release's config, to tell which groups this release changes.
  async function lastPublishedConfig(exceptId) {
    const rows = await (
      await svc('ka_releases')
    ).readByQuery({
      filter: { status: { _eq: 'published' }, id: { _neq: exceptId } },
      sort: ['-date_created'],
      limit: 1,
      fields: ['config_snapshot'],
    });
    return rows[0]?.config_snapshot ?? null;
  }

  // Putting 25,000 questions together takes minutes on a quarter CPU, longer than a browser waits for its answer. So
  // saving 送審中 only marks the release; the work follows after the answer, and the release says how it went.
  const REVIEW_CLEARED = { review_started_at: null, review_hash: null, confirm_phrase: null, solo_preview: null };
  const backToDraft = (why) => ({
    ...REVIEW_CLEARED,
    status: 'draft',
    review_text: `${releaseText.reviewFailed}\n${why}`,
  });
  let releasing = 0;
  async function reviewRelease(id) {
    releasing++;
    try {
      const running = { ...REVIEW_CLEARED, review_text: releaseText.reviewRunning };
      await (await svc('ka_releases')).updateOne(id, running, { emitEvents: false });
      await stampReview(id);
    } catch (e) {
      logger.error(`ka-publish release review: ${e?.stack ?? e}`);
      const why = String(e?.message ?? e).slice(0, 300);
      await (await svc('ka_releases')).updateOne(id, backToDraft(why), { emitEvents: false });
    } finally {
      releasing--;
    }
  }

  // Sending a release to review stamps what the review is about: the content hash, the preview the Owner confirms
  // and the 6-character confirmation phrase. Any later edit changes the hash and the confirmation no longer applies.
  async function stampReview(id) {
    const releases = await svc('ka_releases');
    const rel = await releases.readOne(id);
    if (rel.status !== 'in_review' || !rel.date_created) return;
    const { cfg, manifest, tooLong } = await releaseContent(rel, []);
    const hash = contentHash(manifest);
    const validation = await validateRelease(manifest);
    // ASSET-11: art that cannot go out sends the release back to the draft, with the reason
    // so does anything else the publish would refuse: better here than after the Owner confirmed it
    const problem = artSubmitProblem(validation, manifest) ?? refusedContent(validation);
    if (problem) {
      await releases.updateOne(id, backToDraft(problem), { emitEvents: false });
      return;
    }
    const art = artPreview(validation, manifest);
    const preview = releasePreview(manifest, changedGroups(cfg, await lastPublishedConfig(id)), art, tooLong);
    // the version this release replaces: read from the game now, compared again when it publishes
    const now = rel.activate ? await signedFetch(env, 'GET', '/internal/releases') : null;
    // taken back to the draft while this ran: that form has no review
    if ((await releases.readOne(id, { fields: ['status'] })).status !== 'in_review') return;
    await releases.updateOne(
      id,
      {
        ...(now?.ok ? { expected_active: now.data.active } : {}),
        review_started_at: new Date().toISOString(),
        review_hash: hash,
        solo_preview: preview,
        review_text: reviewText(preview, {
          current: now?.ok ? now.data.active : null,
          groupNames: Object.fromEntries([...(await configFields()).values()].map((f) => [f.group, f.groupLabel])),
        }),
        confirm_phrase: releasePhrase(id, hash),
      },
      { emitEvents: false },
    );
  }
  // Serialize automatic numbering in PostgreSQL after Directus has authorized the draft insert.
  // The row lock also prevents overwriting an admin edit made while this action was queued.
  async function numberDraft(id) {
    await database.transaction(async (trx) => {
      await trx.raw("SELECT pg_advisory_xact_lock(hashtext('quizman:ka_releases:seq'))");
      const row = await trx('ka_releases').where({ id }).forUpdate().first('id', 'release_id', 'seq', 'status');
      if (row?.status !== 'draft') return;
      const last = row.seq == null ? await trx('ka_releases').max({ seq: 'seq' }).first() : null;
      const patch = draftNumberPatch(row, last?.seq);
      if (Object.keys(patch).length) await trx('ka_releases').where({ id }).update(patch);
    });
  }
  action('ka_releases.items.create', ({ key, payload }) => {
    if (payload?.status === 'in_review') return run('release review', reviewRelease(key));
    if (!payload?.release_id || payload?.seq == null) return run('release numbering', numberDraft(key));
  });

  // The API's dry run of a manifest (/internal/releases/validate). Returns { ok:false } when the API cannot be asked.
  async function validateRelease(manifest) {
    try {
      return await sendRelease(manifest, (body) => signedFetch(env, 'POST', '/internal/releases/validate', body), {
        storePart: (questions) => signedFetch(env, 'POST', '/internal/releases/parts', { questions }),
      });
    } catch (e) {
      logger.warn(`ka-publish: release validate failed: ${e?.message ?? e}`);
      return { ok: false };
    }
  }
  filter('ka_releases.items.create', async (payload) => {
    if (payload?.status && !['draft', 'in_review'].includes(payload.status))
      throw refuse(releaseText.invalidInitialStatus);
    if (payload?.status !== 'in_review') return payload;
    if (!payload.release_id || payload.seq == null) throw refuse(releaseText.saveDraftFirst);
    return payload;
  });
  filter('ka_releases.items.update', async (payload, meta) => {
    if (['published', 'failed'].includes(payload?.status)) throw refuse(releaseText.managedStatus);
    if (payload?.status !== 'in_review') return payload;
    const releases = await svc('ka_releases');
    for (const id of meta?.keys ?? []) {
      const rel = { ...(await releases.readOne(id, { fields: ['release_id', 'seq'] })), ...payload };
      if (!rel.release_id || rel.seq == null) throw refuse(releaseText.saveDraftFirst);
    }
    return payload;
  });

  const failedRelease = (error) => ({
    status: 'failed',
    publish_result: { error },
    result_text: publishReport({ error }),
  });
  const topicNames = async () =>
    new Map((await database('ka_topics').select('slug', 'name')).map((t) => [t.slug, t.name]));

  action('ka_releases.items.update', async ({ keys, payload }) => {
    if (payload?.status === 'in_review') {
      for (const id of keys) await run('release review', reviewRelease(id));
      return;
    }
    if (payload?.status !== 'approved') return;
    for (const id of keys) {
      releasing++;
      try {
        const releases = await svc('ka_releases');
        await releases.updateOne(id, { result_text: releaseText.publishing }, { emitEvents: false });
        await publishRelease(id);
      } catch (e) {
        logger.error(`ka-publish publish: ${e?.stack ?? e}`);
        const why = `${releaseText.publishStopped}${String(e?.message ?? e).slice(0, 300)}`;
        await (await svc('ka_releases')).updateOne(id, failedRelease(why), { emitEvents: false });
      } finally {
        releasing--;
      }
    }
  });

  async function publishRelease(id) {
    const releases = await svc('ka_releases');
    const rel = await releases.readOne(id);
    // approvers come from server-stamped ka_release_approvals.user_created, never from a form field
    const rows = await readAll('ka_release_approvals', { release: { _eq: id } });
    const approvals = rows
      .filter((a) => (a.kind ?? 'APPROVAL') === 'APPROVAL')
      .map((a) => a.user_created)
      .filter(Boolean)
      .sort();
    rel.approvals = approvals;
    if (!rel.user_created || !rel.date_created) {
      await releases.updateOne(id, failedRelease(releaseText.missingCreatorOrDate), { emitEvents: false });
      return;
    }
    const { cfg, manifest } = await releaseContent(rel, approvals);
    const ownerConfirmed = rows.some((a) => a.kind === 'OWNER_CONFIRM');
    const { mode } = ownerConfirmed ? await modeOf(await staffIdOfUser(rel.user_created)) : { mode: 'MULTI_APPROVER' };
    // art that changes for owners needs the high-risk path (ASSET-11): two approvals, or an Owner confirmation that
    // was made with the authenticator code. Owner counts can grow after review, so it is checked again here.
    const validation = usesArt(manifest) ? await validateRelease(manifest) : null;
    const art = validation ? artPreview(validation, manifest) : undefined;
    const artProblem =
      artSubmitProblem(validation, manifest) ??
      (art?.highRisk && ownerConfirmed && !rel.solo_preview?.highRisk ? releaseText.artRiskChanged : null);
    if (artProblem) {
      await releases.updateOne(id, failedRelease(artProblem), { emitEvents: false });
      return;
    }
    const currentHash = contentHash(manifest);
    const problem = publishProblem({
      release: rel,
      approvals: rows,
      cfgGroups: art?.highRisk ? [...Object.keys(cfg), 'cosmetics'] : Object.keys(cfg),
      minApprovals: Number(env.KA_PUBLISH_REQUIRED_APPROVALS ?? 1),
      mode,
      currentHash,
    });
    if (problem) {
      await releases.updateOne(id, failedRelease(problem), { emitEvents: false });
      return;
    }
    manifest.approvedBy = releaseSigners(rel, rows, mode, currentHash);
    const manifestHash = canonicalHash(manifest);
    const r = await sendRelease(
      manifest,
      (body) =>
        signedFetch(env, 'POST', '/internal/releases/publish', {
          ...body,
          manifestHash,
          actor: String(rel.user_updated ?? rel.user_created ?? 'cms'),
          ...(rel.activate ? { activate: { expectedActive: rel.expected_active ?? null } } : {}),
        }),
      { storePart: (questions) => signedFetch(env, 'POST', '/internal/releases/parts', { questions }) },
    );
    await releases.updateOne(
      id,
      {
        status: r.ok ? 'published' : 'failed',
        manifest_hash: manifestHash,
        publish_result: r.ok ? r.data : r.error,
        result_text: publishReport(r.ok ? r.data : (r.error ?? {}), {
          topicNames: await topicNames(),
          activated: !!rel.activate,
        }),
        ...(r.ok ? { config_snapshot: cfg } : {}),
      },
      { emitEvents: false },
    );
    logger.info(`ka-publish ${rel.release_id}: ${r.ok ? 'published' : 'failed'} (${r.status})`);
  }

  // ---------------------------------------------------------------- confirmations made by the Owner alone
  // The form carries a 6-character phrase and, for high-risk steps, an authenticator code. The code is checked here
  // against the user's own Directus two-factor secret, never stored, and accepted once. What the filter decided is
  // handed to the action through this map; a row the action never stamped counts as nothing (fail-safe).
  const pending = new Map();
  const otpOnce = otpReplayGuard();
  async function checkOtp(context, otp) {
    if (otp === undefined || otp === null || otp === '') return false;
    if (!OTP_FORMAT.test(String(otp))) throw refuse('驗證碼是驗證器 App 上的 6 位數字。');
    const user = context.accountability.user;
    let good;
    try {
      good = await new services.TFAService({
        knex: context.database,
        schema: context.schema ?? (await getSchema()),
      }).verifyOTP(user, String(otp));
    } catch {
      throw refuse('這個帳號還沒有啟用兩步驟驗證（TFA），請先在個人設定啟用驗證器 App。');
    }
    if (!good) throw refuse('驗證碼不正確或已過期，請輸入驗證器 App 上目前的 6 位數字。');
    if (!otpOnce(user, String(otp))) throw refuse('這組驗證碼剛用過，請等下一組驗證碼出現再試。');
    return true;
  }

  filter('ka_release_approvals.items.create', async (payload, meta, context) => {
    const user = context?.accountability?.user;
    if (!user) return payload;
    const otp = payload.otp;
    delete payload.otp;
    const rel = await (await svc('ka_releases')).readOne(payload.release).catch(() => null);
    if (!rel) throw refuse('找不到這個發布。');
    if (rel.status !== 'in_review') throw refuse(releaseText.reviewBeforeApproval);
    if (rel.user_created !== user) {
      delete payload.confirm_phrase;
      pending.set(`approval:${user}:${rel.id}`, { kind: 'APPROVAL' });
      return payload;
    }
    // the creator: only an Owner confirmation in SINGLE_OWNER mode, for exactly the reviewed content
    const { mode, role } = await modeOf(await staffIdOf(context.accountability));
    const base = { release: rel, mode, role, phrase: payload.confirm_phrase, now: Date.now() };
    // The authenticator code comes first: putting a 10,000-question release together takes over a minute, and the code
    // lives 30 seconds. Everything that can be told without the content is refused before the code is used up.
    const early = releaseConfirmProblem({ ...base, currentHash: rel.review_hash, otpVerified: true });
    if (early) throw refuse(early);
    const otpVerified = rel.solo_preview?.highRisk ? await checkOtp(context, otp) : false;
    const reauthAt = otpVerified ? new Date().toISOString() : null;
    if (rel.solo_preview?.highRisk && !otpVerified)
      throw refuse(releaseConfirmProblem({ ...base, currentHash: rel.review_hash, otpVerified }));
    // The Owner confirms the content that was reviewed. The publish puts it together again and stops when anything
    // changed since (publishProblem), so the answer here does not have to wait for 25,000 questions.
    const problem = releaseConfirmProblem({ ...base, currentHash: rel.review_hash, otpVerified });
    if (problem) throw refuse(problem);
    pending.set(`approval:${user}:${rel.id}`, {
      kind: 'OWNER_CONFIRM',
      confirmed_hash: rel.review_hash,
      reauth_at: reauthAt,
    });
    return payload;
  });
  action('ka_release_approvals.items.create', async ({ key, payload }, { accountability }) => {
    const k = `approval:${accountability?.user}:${payload?.release}`;
    const stamp = pending.get(k);
    pending.delete(k);
    if (stamp) await (await svc('ka_release_approvals')).updateOne(key, stamp, { emitEvents: false });
    // the Owner's own confirmation is the decision: the release goes out without a second visit to the form
    if (stamp?.kind === 'OWNER_CONFIRM')
      await (await svc('ka_releases')).updateOne(payload.release, { status: 'approved' });
  });

  filter('ops_owner_confirmations.items.create', async (payload, meta, context) => {
    const user = context?.accountability?.user;
    if (!user) return payload;
    const otp = payload.otp;
    delete payload.otp;
    const verified = payload.decision === 'CONFIRM' ? await checkOtp(context, otp) : false;
    pending.set(`owner:${user}:${payload.api_request_id}`, verified ? new Date().toISOString() : null);
    return payload;
  });
  action('ops_owner_confirmations.items.create', async ({ key, payload }, { accountability }) => {
    const rows = await svc('ops_owner_confirmations');
    const k = `owner:${accountability?.user}:${payload.api_request_id}`;
    const reauthAt = pending.get(k) ?? null;
    pending.delete(k);
    const staffId = await staffIdOf(accountability);
    if (!staffId) {
      await rows.updateOne(
        key,
        { api_status: 'REJECTED', api_result: { error: 'CMS user is not linked to a staff id' } },
        { emitEvents: false },
      );
      return;
    }
    const r = await signedFetch(env, 'POST', `/internal/admin/actions/${payload.api_request_id}/owner`, {
      owner: staffId,
      decision: payload.decision,
      ...(payload.phrase ? { phrase: String(payload.phrase).slice(0, 32) } : {}),
      ...(reauthAt ? { reauth: { method: 'TOTP', at: reauthAt } } : {}),
    });
    await rows.updateOne(
      key,
      {
        reauth_at: reauthAt,
        api_status: r.ok ? r.data.status : 'ERROR',
        api_result: r.ok ? (r.data.result ?? r.data) : r.error,
      },
      { emitEvents: false },
    );
    await mirrorRequest(payload.api_request_id, r);
  });

  // ---------------------------------------------------------------- operating mode (V8 §7, Owner)
  // The Owner switches between 單人營運 (SINGLE_OWNER, the default) and 多人審批 (MULTI_APPROVER). The authenticator
  // code is checked here against the Owner's own Directus two-factor secret and never stored; the API checks the role,
  // the code's freshness and the reason again, stores the choice and audits it. Anything else is refused.
  filter('ops_operating_mode_changes.items.create', async (payload, meta, context) => {
    const user = context?.accountability?.user;
    if (!user) return payload;
    const otp = payload.otp;
    delete payload.otp;
    if (payload.mode !== 'SINGLE_OWNER' && payload.mode !== 'MULTI_APPROVER')
      throw refuse('營運模式只能是「單人營運」或「多人審批」。');
    const { mode, role } = await modeOf(await staffIdOf(context.accountability));
    if (mode === 'UNKNOWN') throw refuse(MODE_UNKNOWN_TEXT);
    if (role !== 'OWNER') throw refuse('只有 Owner 可以切換營運模式。');
    if (!(await checkOtp(context, otp))) throw refuse('切換營運模式需要輸入驗證器 App 上的 6 位數字驗證碼。');
    pending.set(`mode:${user}`, new Date().toISOString());
    return payload;
  });
  action('ops_operating_mode_changes.items.create', async ({ key, payload }, { accountability }) => {
    const rows = await svc('ops_operating_mode_changes');
    const reauthAt = pending.get(`mode:${accountability?.user}`) ?? null;
    pending.delete(`mode:${accountability?.user}`);
    const staffId = await staffIdOf(accountability);
    const done = (api_status, api_result) =>
      rows.updateOne(key, { reauth_at: reauthAt, api_status, api_result }, { emitEvents: false });
    if (!staffId) return done('REJECTED', { error: 'CMS user is not linked to a staff id' });
    if (!reauthAt) return done('REJECTED', { error: 'no verified authenticator code' });
    const r = await signedFetch(env, 'POST', '/internal/admin/mode', {
      owner: staffId,
      mode: payload.mode,
      reason: String(payload.reason ?? '').slice(0, 500),
      reauth: { method: 'TOTP', at: reauthAt },
    });
    await done(r.ok ? 'APPLIED' : 'REJECTED', r.ok ? r.data : r.error);
    logger.info(`ka-publish operating mode: ${r.ok ? `set to ${payload.mode}` : 'refused'} (${r.status})`);
  });

  // ---------------------------------------------------------------- rollback to an earlier release (Owner)
  // Points the game back at an earlier published (VERIFIED) release. The API checks the active release did not change
  // in between (compare-and-set), records the move in active_release_history and the audit log.
  action('ka_release_rollbacks.items.create', async ({ key, payload }, { accountability }) => {
    const rows = await svc('ka_release_rollbacks');
    const staffId = await staffIdOf(accountability);
    const done = (api_status, api_result) => rows.updateOne(key, { api_status, api_result }, { emitEvents: false });
    if (!staffId) return done('REJECTED', { error: 'CMS user is not linked to a staff id' });
    const { mode, role } = await modeOf(staffId);
    if (mode === 'UNKNOWN') return done('REJECTED', { error: MODE_UNKNOWN_TEXT });
    if (role !== 'OWNER') return done('REJECTED', { error: '只有 Owner 可以回滾發布。' });
    const list = await signedFetch(env, 'GET', '/internal/releases');
    if (!list.ok) return done('ERROR', list.error);
    if (list.data.active === payload.release_id) return done('REJECTED', { error: '這個發布已經是目前使用中的版本。' });
    const r = await signedFetch(env, 'POST', '/internal/releases/activate', {
      releaseId: String(payload.release_id),
      expectedActive: list.data.active,
      reason: String(payload.reason ?? '').slice(0, 500),
      actor: String(staffId).slice(0, 64),
    });
    await done(r.ok ? 'DONE' : 'ERROR', r.ok ? { from: list.data.active, to: r.data.active } : r.error);
  });

  // ---------------------------------------------------------------- Apple verification self-test (Owner, ADR 0030)
  // Read-only diagnostic: the API changes nothing. Online runs are limited by the API (6 per 10 minutes).
  action(`${SELFTEST_COLLECTION}.items.create`, async ({ key, payload }, { accountability }) => {
    const rows = await svc(SELFTEST_COLLECTION);
    const done = (patch) => rows.updateOne(key, patch, { emitEvents: false });
    const staffId = await staffIdOf(accountability);
    if (!staffId)
      return done({ api_status: 'REJECTED', api_result: { error: 'CMS user is not linked to a staff id' } });
    const { mode, role } = await modeOf(staffId);
    if (mode === 'UNKNOWN') return done({ api_status: 'REJECTED', api_result: { error: MODE_UNKNOWN_TEXT } });
    if (role !== 'OWNER')
      return done({ api_status: 'REJECTED', api_result: { error: '只有 Owner 可以執行 Apple 自檢。' } });
    const started = performance.now();
    let r;
    try {
      r = await signedFetch(env, 'GET', selftestPath(payload?.online === true), undefined, AbortSignal.timeout(30_000));
    } catch (e) {
      r = { ok: false, status: 0, error: { code: e?.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK' } };
    }
    await done(selftestResult(r, performance.now() - started));
    logger.info(`ka-publish apple self-test: ${r.ok ? 'answered' : 'failed'} (${r.status})`);
  });

  // ---------------------------------------------------------------- admin actions
  // The requester and approver ids come from the logged-in Directus user's linked staff id, never from a form field.
  async function staffIdOfUser(user) {
    const users = await svc('directus_users');
    const me = user
      ? await users.readOne(user, { fields: ['ka_staff_id'] }).catch((e) => {
          logger.warn(`ka-publish staff lookup failed: ${e?.message ?? e}`);
          return null;
        })
      : null;
    return me?.ka_staff_id ?? null;
  }
  const staffIdOf = (accountability) => staffIdOfUser(accountability?.user);

  // mirror the API request's new status onto its ops_admin_requests row
  async function mirrorRequest(apiRequestId, r) {
    if (!r.ok) return;
    const requests = await svc('ops_admin_requests');
    const [req] = await requests.readByQuery({ filter: { api_request_id: { _eq: apiRequestId } }, limit: 1 });
    if (!req) return;
    await requests.updateOne(
      req.id,
      { api_status: r.data.status, api_result: r.data.result ?? req.api_result },
      { emitEvents: false },
    );
    if (String(req.action).startsWith('mail_')) await syncMail(req.target_id);
    if (String(req.action).startsWith('redeem_')) await syncRedeem(req.target_id);
    await markRevocation(req.action, req.params, r.data.status, r.data.result);
  }

  // show a revocation's outcome (when, and what storage did) on the asset version row it came from
  async function markRevocation(actionName, params, status, result) {
    const patch = revocationPatch(actionName, status, result);
    if (!patch || !params?.cms_asset) return;
    const assets = await svc('ka_cosmetic_assets');
    await assets.updateOne(params.cms_asset, patch, { emitEvents: false }).catch((e) => {
      logger.warn(`ka-publish revocation mirror failed: ${e?.message ?? e}`);
    });
  }

  // A clawback, and a large reward payout, need the requester's authenticator code when proposed. The code is checked
  // here, never stored, and only the time of the check reaches the API.
  filter('ops_admin_requests.items.create', async (payload, meta, context) => {
    const user = context?.accountability?.user;
    if (!user) return payload;
    const otp = payload.otp;
    delete payload.otp;
    // ASSET-13: the Owner names the asset version row; the API knows the version by its derived id
    if (REVOCATION_ACTIONS.includes(payload.action)) {
      const assets = await svc('ka_cosmetic_assets');
      const row = await assets.readOne(payload.target_id).catch(() => null);
      const t = revocationTarget(row);
      if (t.problem) throw refuse(t.problem);
      payload.params = { ...(payload.params ?? {}), cms_asset: row.id };
      payload.target_id = t.targetId;
    }
    const verified = await checkOtp(context, otp);
    if (verified) pending.set(`request:${user}:${payload.action}:${payload.target_id}`, new Date().toISOString());
    return payload;
  });
  action('ops_admin_requests.items.create', async ({ key, payload }, { accountability }) => {
    const k = `request:${accountability?.user}:${payload.action}:${payload.target_id}`;
    const reauthAt = pending.get(k) ?? null;
    pending.delete(k);
    const requests = await svc('ops_admin_requests');
    const staffId = await staffIdOf(accountability);
    if (!staffId) {
      await requests.updateOne(
        key,
        { api_status: 'REJECTED', api_result: { error: 'CMS user is not linked to a staff id' } },
        { emitEvents: false },
      );
      return;
    }
    const r = await signedFetch(env, 'POST', '/internal/admin/actions', {
      action: payload.action,
      targetId: payload.target_id,
      reason: payload.reason,
      params: payload.params ?? {},
      requestedBy: staffId,
      idempotencyKey: `cms-${key}`.slice(0, 64),
      ...(reauthAt ? { reauth: { method: 'TOTP', at: reauthAt } } : {}),
    });
    const solo = r.ok && r.data.status === 'AWAITING_CONFIRMATION' ? r.data.result : null;
    const shown = r.ok && r.data.status === 'PENDING' ? r.data.result : null;
    await requests.updateOne(
      key,
      {
        api_request_id: r.data?.requestId ?? null,
        api_status: r.ok ? r.data.status : 'ERROR',
        api_result: r.ok ? r.data.result : r.error,
        // single owner: what the Owner checks and types back before the action runs
        api_preview: solo?.preview ?? shown?.preview ?? null,
        api_confirm_phrase: solo?.confirmPhrase ?? null,
        api_not_before: solo?.notBefore ?? shown?.notBefore ?? null,
        api_confirm_by: solo?.confirmBy ?? null,
      },
      { emitEvents: false },
    );
    if (String(payload.action).startsWith('mail_')) await syncMail(payload.target_id);
    if (r.ok) await markRevocation(payload.action, payload.params, r.data.status, r.data.result);
  });

  action('ops_admin_decisions.items.create', async ({ key, payload }, { accountability }) => {
    const decisions = await svc('ops_admin_decisions');
    const staffId = await staffIdOf(accountability);
    if (!staffId) {
      await decisions.updateOne(
        key,
        { api_status: 'REJECTED', api_result: { error: 'CMS user is not linked to a staff id' } },
        { emitEvents: false },
      );
      return;
    }
    const r = await signedFetch(env, 'POST', `/internal/admin/actions/${payload.api_request_id}/decisions`, {
      approver: staffId,
      decision: payload.decision,
      ...(payload.note ? { note: String(payload.note).slice(0, 500) } : {}),
    });
    await decisions.updateOne(
      key,
      { api_status: r.ok ? r.data.status : 'ERROR', api_result: r.ok ? (r.data.result ?? r.data) : r.error },
      { emitEvents: false },
    );
    await mirrorRequest(payload.api_request_id, r);
  });

  // ---------------------------------------------------------------- official mail drafts
  // Saving a campaign sends it to the API as a DRAFT. Publishing is only the admin action mail_publish.
  async function sendDraft(id, accountability) {
    const campaigns = await svc('ka_mail_campaigns');
    const staffId = await staffIdOf(accountability);
    const m = await campaigns.readOne(id);
    if (!staffId) {
      await campaigns.updateOne(
        id,
        { api_status: 'ERROR', api_result: { error: 'CMS user is not linked to a staff id' } },
        { emitEvents: false },
      );
      return;
    }
    const r = await signedFetch(env, 'POST', '/internal/mail/drafts', mailDraftBody(m, staffId));
    await campaigns.updateOne(
      id,
      {
        // a refused edit (e.g. the campaign is already published) keeps the last known status
        api_status: r.ok ? r.data.status : (m.api_status ?? 'ERROR'),
        api_revision: r.ok ? r.data.revision : m.api_revision,
        api_result: r.ok ? r.data : r.error,
      },
      { emitEvents: false },
    );
    // the preview: who the draft reaches now and the most it can pay, before anyone requests mail_publish
    if (r.ok) await syncMail(id).catch(() => null);
  }

  // V2 targeting and budget fields are checked before the row is written (src/mail.js); the API checks them again
  async function mailSave(payload, keys) {
    const rows = await svc(MAIL_COLLECTION);
    for (const id of keys.length ? keys : [null]) {
      const problems = mailProblems({ ...(id ? await rows.readOne(id) : {}), ...payload });
      if (problems.length) throw refuse(`信件無法儲存：${problems.join('；')}`);
    }
    return payload;
  }
  filter(`${MAIL_COLLECTION}.items.create`, (payload) => mailSave(payload, []));
  filter(`${MAIL_COLLECTION}.items.update`, (payload, meta) => mailSave(payload, meta?.keys ?? []));

  action('ka_mail_campaigns.items.create', ({ key }, { accountability }) => sendDraft(key, accountability));
  action('ka_mail_campaigns.items.update', async ({ keys }, { accountability }) => {
    for (const id of keys) await sendDraft(id, accountability);
  });

  async function syncMail(id) {
    const r = await signedFetch(env, 'GET', `/internal/mail/campaigns/${id}`);
    if (!r.ok) return;
    const campaigns = await svc('ka_mail_campaigns');
    const { status, revision, ...stats } = r.data;
    await campaigns
      .updateOne(
        id,
        { api_status: status, api_revision: revision, api_stats: stats, api_report: mailReportSummary(stats) },
        { emitEvents: false },
      )
      .catch(() => null);
  }

  schedule('*/5 * * * *', async () => {
    const live = await readAll('ka_mail_campaigns', { api_status: { _eq: 'PUBLISHED' } }).catch(() => []);
    for (const m of live.slice(0, 50)) await syncMail(m.id).catch(() => null);
  });

  // ---------------------------------------------------------------- custom redemption campaigns (src/redemption.js)
  // Saving sends the draft to the API before Directus writes the row; a refused draft is not saved. The typed public
  // code is removed from the payload here, so it never reaches the table, revisions or activity.
  async function redeemSave(payload, keys, accountability) {
    const { clean, publicCode } = splitPayload(payload);
    const staffId = await staffIdOf(accountability);
    if (!staffId) throw forbid(unlinkedMessage('編輯兌換碼活動'));
    const campaigns = await svc(REDEEM_COLLECTION);
    // a new row gets its id here so the API draft and the CMS row share it
    if (!keys.length && !clean.id) clean.id = randomUUID();
    for (const id of keys.length ? keys : [clean.id]) {
      const current = keys.length ? await campaigns.readOne(id) : {};
      const r = await signedFetch(
        env,
        'POST',
        '/internal/redeem/drafts',
        draftFromRow({ ...current, ...clean, id }, staffId, publicCode),
      );
      if (!r.ok) throw refuse(refusalText(r.error));
    }
    // api_* fields are written by the actions below in system context; editors cannot set them
    return clean;
  }
  filter(`${REDEEM_COLLECTION}.items.create`, (payload, meta, { accountability }) =>
    redeemSave(payload, [], accountability),
  );
  filter(`${REDEEM_COLLECTION}.items.update`, (payload, meta, { accountability }) =>
    redeemSave(payload, meta?.keys ?? [], accountability),
  );
  action(`${REDEEM_COLLECTION}.items.create`, ({ key }) => syncRedeem(key).catch(() => null));
  action(`${REDEEM_COLLECTION}.items.update`, async ({ keys }) => {
    for (const id of keys ?? []) await syncRedeem(id).catch(() => null);
  });

  // ---------------------------------------------------------------- 好友集結大作戰 referral campaigns (src/referral.js)
  // Same flow as redemption: the API validates and stores the draft before Directus writes the row; status changes and
  // review decisions are admin actions (referral_*), and the api_* fields are stamped below in system context.
  async function referralSave(payload, keys, accountability) {
    const clean = cleanReferralPayload(payload);
    const staffId = await staffIdOf(accountability);
    if (!staffId) throw forbid(unlinkedMessage('編輯邀請活動'));
    const campaigns = await svc(REFERRAL_COLLECTION);
    if (!keys.length && !clean.id) clean.id = randomUUID();
    for (const id of keys.length ? keys : [clean.id]) {
      const current = keys.length ? await campaigns.readOne(id) : {};
      const r = await signedFetch(
        env,
        'POST',
        '/internal/referral/drafts',
        referralDraftFromRow({ ...current, ...clean, id }, staffId),
      );
      if (!r.ok) throw refuse(referralRefusalText(r.error));
    }
    return clean;
  }
  filter(`${REFERRAL_COLLECTION}.items.create`, (payload, meta, { accountability }) =>
    referralSave(payload, [], accountability),
  );
  filter(`${REFERRAL_COLLECTION}.items.update`, (payload, meta, { accountability }) =>
    referralSave(payload, meta?.keys ?? [], accountability),
  );
  async function syncReferral(id) {
    const r = await signedFetch(env, 'GET', `/internal/referral/campaigns/${id}`);
    if (!r.ok) return;
    const { status, revision, ...stats } = r.data;
    const reviews = stats.openReviews > 0 ? await signedFetch(env, 'GET', '/internal/referral/reviews') : null;
    await (
      await svc(REFERRAL_COLLECTION)
    )
      .updateOne(
        id,
        {
          api_status: status,
          api_revision: revision,
          api_stats: stats,
          api_report: referralReportSummary(stats),
          api_reviews: reviews?.ok ? reviews.data.cases : [],
        },
        { emitEvents: false },
      )
      .catch(() => null);
  }
  action(`${REFERRAL_COLLECTION}.items.create`, ({ key }) => syncReferral(key).catch(() => null));
  action(`${REFERRAL_COLLECTION}.items.update`, async ({ keys }) => {
    for (const id of keys ?? []) await syncReferral(id).catch(() => null);
  });
  schedule('*/5 * * * *', async () => {
    const live = await readAll(REFERRAL_COLLECTION, { api_status: { _in: ['ACTIVE', 'SUSPENDED'] } }).catch(() => []);
    for (const m of live.slice(0, 10)) await syncReferral(m.id).catch(() => null);
  });

  // ---------------------------------------------------------------- 推播通知 push notifications (src/push.js, ADR 0049)
  // The API holds what is sent; these two tables are its editor. Rows created by setup carry no accountability and are
  // only drafts of a system that is still switched off: saving the switches sends every row along.
  async function sendPushRule(row, staffId) {
    const r = await signedFetch(env, 'POST', '/internal/push/rules', { rule: pushRuleFromRow(row), staffId });
    if (!r.ok) throw refuse(`「${row.title ?? ''}」${pushRefusalText(r.error)}`);
  }
  async function pushEditor(accountability) {
    const staffId = await staffIdOf(accountability);
    if (!staffId) throw forbid(unlinkedMessage('編輯推播通知'));
    return staffId;
  }
  async function pushRuleSave(payload, keys, accountability) {
    if (!accountability) return payload;
    const clean = cleanPushPayload(payload);
    const staffId = await pushEditor(accountability);
    if (!keys.length && !clean.id) clean.id = randomUUID();
    const rows = await svc(PUSH_RULES);
    for (const id of keys.length ? keys : [clean.id])
      await sendPushRule({ ...(keys.length ? await rows.readOne(id) : {}), ...clean, id }, staffId);
    return clean;
  }
  filter(`${PUSH_RULES}.items.create`, (payload, _meta, { accountability }) =>
    pushRuleSave(payload, [], accountability),
  );
  filter(`${PUSH_RULES}.items.update`, (payload, meta, { accountability }) =>
    pushRuleSave(payload, meta?.keys ?? [], accountability),
  );
  filter(`${PUSH_RULES}.items.delete`, async (keys, _meta, { accountability }) => {
    if (!accountability) return keys;
    // setup would bring these back at the next start, switched on again
    if (keys.some((id) => PUSH_BUILT_IN.test(String(id))))
      throw refuse('內建的三則通知不能刪除，不想送的話把「啟用」關掉就好。');
    const staffId = await pushEditor(accountability);
    for (const id of keys) {
      const r = await signedFetch(env, 'POST', `/internal/push/rules/${id}/delete`, { staffId });
      if (!r.ok) throw refuse(pushRefusalText(r.error).replace('沒有存檔', '沒有刪除'));
    }
    return keys;
  });
  filter(`${PUSH_SETTINGS}.items.update`, async (payload, _meta, { accountability }) => {
    if (!accountability) return payload;
    const clean = cleanPushPayload(payload);
    const staffId = await pushEditor(accountability);
    const current = await (await svc(PUSH_SETTINGS)).readOne(PUSH_SETTINGS_ID);
    const settings = pushSettingsFromRow({ ...current, ...clean });
    const save = async () => {
      const r = await signedFetch(env, 'POST', '/internal/push/settings', { settings, staffId });
      if (!r.ok) throw refuse(pushRefusalText(r.error));
    };
    // off is off before anything else; on only once every notification has reached the API
    if (!settings.enabled) await save();
    else {
      await signedFetch(env, 'POST', '/internal/push/settings', { settings: { ...settings, enabled: false }, staffId });
      for (const row of await readAll(PUSH_RULES)) await sendPushRule(row, staffId);
      await save();
    }
    return clean;
  });

  async function syncPush() {
    const r = await signedFetch(env, 'GET', '/internal/push/report');
    if (!r.ok) return;
    await (
      await svc(PUSH_SETTINGS)
    ).updateOne(PUSH_SETTINGS_ID, { api_report: pushSettingsReport(r.data) }, { emitEvents: false });
    const known = new Map(r.data.rules.map((x) => [x.pushId, x]));
    const rows = await svc(PUSH_RULES);
    for (const row of await readAll(PUSH_RULES)) {
      const rule = known.get(row.id) ?? { sent: 0, opened: 0, failed: 0, nextAt: null };
      const stamp = pushRowStamp(rule, row, r.data.settings);
      if (Object.entries(stamp).some(([k, v]) => row[k] !== v))
        await rows.updateOne(row.id, stamp, { emitEvents: false });
    }
  }
  const afterPushSave = async (ids, { accountability }) => {
    for (const id of ids ?? []) {
      const rows = await svc(PUSH_RULES);
      const row = await rows.readOne(id);
      const code = String(row.test_code ?? '').trim();
      if (!code) continue;
      // cleared first, so a slow answer cannot send it twice
      await rows.updateOne(id, { test_code: null, api_test: '寄送中…' }, { emitEvents: false });
      const staffId = await staffIdOf(accountability);
      const r = await signedFetch(env, 'POST', `/internal/push/rules/${id}/test`, { friendCode: code, staffId });
      await rows.updateOne(id, { api_test: pushTestText(r, code) }, { emitEvents: false });
    }
    await syncPush();
  };
  action(`${PUSH_RULES}.items.create`, ({ key }, ctx) =>
    ctx.accountability ? run('push save', afterPushSave([key], ctx)) : undefined,
  );
  action(`${PUSH_RULES}.items.update`, ({ keys }, ctx) => run('push save', afterPushSave(keys, ctx)));
  action(`${PUSH_SETTINGS}.items.update`, () => run('push sync', syncPush()));
  schedule('*/5 * * * *', () => run('push sync', syncPush()));

  // ---------------------------------------------------------------- announcements V2 (src/announcements.js)
  async function announcementSave(payload, keys) {
    const rows = await svc(ANNOUNCEMENT_COLLECTION);
    for (const id of keys.length ? keys : [null]) {
      const merged = { ...(id ? await rows.readOne(id) : {}), ...payload };
      const problems = announcementProblems(merged);
      if (problems.length) throw refuse(`公告無法儲存：${problems.join('；')}`);
      if (keys.length <= 1) payload.audience_summary = audienceSummary(merged);
    }
    return payload;
  }
  filter(`${ANNOUNCEMENT_COLLECTION}.items.create`, (payload) => announcementSave(payload, []));
  filter(`${ANNOUNCEMENT_COLLECTION}.items.update`, (payload, meta) => announcementSave(payload, meta?.keys ?? []));

  async function syncRedeem(id) {
    const r = await signedFetch(env, 'GET', `/internal/redeem/campaigns/${id}`);
    if (!r.ok) return;
    const { status, revision, ...stats } = r.data;
    await (await svc(REDEEM_COLLECTION))
      .updateOne(
        id,
        { api_status: status, api_revision: revision, api_stats: stats, api_report: redeemReportSummary(stats) },
        { emitEvents: false },
      )
      .catch(() => null);
  }
  schedule('*/5 * * * *', async () => {
    const live = await readAll(REDEEM_COLLECTION, { api_status: { _in: ['ACTIVE', 'PAUSED'] } }).catch(() => []);
    for (const m of live.slice(0, 50)) await syncRedeem(m.id).catch(() => null);
  });

  // ---------------------------------------------------------------- media pipeline (NEW-TOPIC-02, src/media.js)
  async function renderWebp(fileId, transformationParams) {
    const assets = new services.AssetsService({ schema: await getSchema() });
    const { stream } = await assets.getAsset(fileId, transformationParams ? { transformationParams } : undefined);
    const chunks = [];
    for await (const c of stream) chunks.push(c);
    return Buffer.concat(chunks);
  }

  async function processRow(id, accountability) {
    const media = await svc('ka_media');
    const row = await media.readOne(id);
    if (!row?.source || row.kind === 'thumb') return;
    const fail = (msg) => media.updateOne(id, { status: 'pending', process_note: msg }, { emitEvents: false });
    const staffId = await staffIdOf(accountability);
    if (!staffId) return fail(unlinkedMessage('上傳媒體'));
    const files = new services.FilesService({ schema: await getSchema() });
    const file = await files.readOne(row.source).catch(() => null);
    const r = await processMedia({
      kind: row.kind ?? 'image',
      file,
      render: renderWebp,
      upload: (bytes) =>
        signedFetch(env, 'POST', '/internal/media', {
          editedBy: staffId,
          dataBase64: Buffer.from(bytes).toString('base64'),
        }),
    }).catch((e) => ({ error: `處理失敗：${e?.message ?? e}` }));
    if (r.error) return fail(r.error);
    const main = r.results.cover ?? r.results.image;
    // the original's own hash tells two image questions apart (CSV import duplicate check)
    const original = await renderWebp(row.source, undefined).catch(() => null);
    const sourceSha = original ? createHash('sha256').update(original).digest('hex') : null;
    await media.updateOne(
      id,
      {
        ...rowFields(main, sizeNote(main, r.results.cover ? 'cover' : 'image')),
        ...(sourceSha ? { source_sha256: sourceSha } : {}),
      },
      { emitEvents: false },
    );
    const t = r.results.thumb;
    if (!t) return;
    const thumb = {
      ...rowFields(t, `${sizeNote(t, 'thumb')}（由封面自動產生，核准狀態跟著封面）`),
      kind: 'thumb',
      alt: row.alt,
      rights_ref: row.rights_ref,
    };
    if (row.thumb) await media.updateOne(row.thumb, thumb, { emitEvents: false });
    else {
      const thumbId = await media.createOne(thumb, { emitEvents: false });
      await media.updateOne(id, { thumb: thumbId }, { emitEvents: false });
    }
  }

  // a cover's thumbnail is derived from it, so it follows the cover's review status, alt text and rights record
  async function mirrorThumb(id) {
    const media = await svc('ka_media');
    const row = await media.readOne(id);
    if (row?.thumb)
      await media.updateOne(
        row.thumb,
        { status: row.status, alt: row.alt, rights_ref: row.rights_ref },
        { emitEvents: false },
      );
  }

  const run = (what, p) => p.catch((e) => logger.warn(`ka-publish ${what}: ${e?.message ?? e}`));
  action('ka_media.items.create', ({ key, payload }, { accountability }) =>
    payload?.source ? run('media', processRow(key, accountability)) : undefined,
  );
  action('ka_media.items.update', async ({ keys, payload }, { accountability }) => {
    const redo = ['source', 'kind'].some((f) => f in (payload ?? {}));
    const mirror = ['status', 'alt', 'rights_ref'].some((f) => f in (payload ?? {}));
    for (const id of keys) {
      if (redo) await run('media', processRow(id, accountability));
      if (mirror) await run('media', mirrorThumb(id));
    }
  });
  // moving the focal point or cropping in Directus's image editor changes the file: render the rows that use it again
  action('files.update', async ({ keys }, { accountability }) => {
    const rows = await readAll('ka_media', { source: { _in: keys } }).catch(() => []);
    for (const row of rows) await run('media', processRow(row.id, accountability));
  });

  // ---------------------------------------------------------------- cosmetic asset versions (ASSET-06/07/08)
  // src/cosmetic-assets.js holds the rules; this wires them to Directus. The job runner renders each registry variant
  // with Directus's asset service and stores it through the signed /internal/media route (purpose `cosmetic`), so the
  // CMS never holds a bucket credential. One job at a time per container; leases let several containers share the
  // queue (docs/COSMETIC_ASSETS.md).
  const COSMETIC = 'ka_cosmetic_assets';
  const runnerId = `${hostname()}-${randomUUID().slice(0, 8)}`;
  const cosmeticItems = async (context) =>
    new ItemsService(COSMETIC, { schema: context?.schema ?? (await getSchema()) });

  // Filters only check (a role cannot be given the job fields, so the hook stamps them afterwards in system context,
  // like every other hook-written field); the actions stamp the version number and queue the job.
  filter(`${COSMETIC}.items.create`, async (payload, meta, context) => {
    const next = { status: 'draft', ...payload };
    const idProblem = assetIdProblem(next);
    if (idProblem) throw refuse(idProblem);
    const same = await (
      await cosmeticItems(context)
    ).readByQuery({
      limit: -1,
      fields: ['type'],
      filter: { asset_id: { _eq: next.asset_id } },
    });
    if (same.some((r) => r.type !== next.type)) throw refuse('這個素材代碼已經用在另一種類型');
    const problem = cosmeticSaveProblem(null, next, Object.keys(payload));
    if (problem) throw refuse(problem);
    if (next.source && !(await staffIdOf(context?.accountability))) throw forbid(unlinkedMessage('上傳素材'));
    return { ...payload, render: defaultRender(next.type, payload.render) };
  });

  filter(`${COSMETIC}.items.update`, async (payload, meta, context) => {
    const keys = meta?.keys ?? [];
    const changed = Object.keys(payload);
    const rows = keys.length ? await (await cosmeticItems(context)).readMany(keys) : [];
    let jobs = 0;
    for (const row of rows) {
      const next = { ...row, ...payload };
      const problem = cosmeticSaveProblem(row, next, changed);
      if (problem) throw refuse(keys.length > 1 ? `${row.asset_id} v${row.version}：${problem}` : problem);
      if (needsJob(row, next, changed)) jobs++;
    }
    if (!jobs) return payload;
    // each job needs its own id: re-render one version at a time
    if (keys.length > 1) throw refuse('換圖、改顯示參數或重新處理一次只能選一個素材版本');
    if (!(await staffIdOf(context?.accountability))) throw forbid(unlinkedMessage('上傳素材'));
    return payload;
  });

  filter(`${COSMETIC}.items.delete`, async (keys, meta, context) => {
    const ids = Array.isArray(keys) ? keys : (meta?.keys ?? []);
    const rows = ids.length ? await (await cosmeticItems(context)).readMany(ids, { fields: ['id', 'status'] }) : [];
    const shop = new ItemsService('ka_shop_items', { schema: context?.schema ?? (await getSchema()) });
    for (const row of rows) {
      const used = await shop.readByQuery({ limit: -1, fields: ['id'], filter: { asset_version: { _eq: row.id } } });
      const problem = deleteProblem(row, used.length);
      if (problem) throw refuse(problem);
    }
    return keys;
  });

  async function stampCosmetic(id, changed, accountability) {
    const items = await svc(COSMETIC);
    const row = await items.readOne(id);
    if (!row) return false;
    const patch = {};
    if (row.version == null) {
      const same = await items.readByQuery({
        limit: -1,
        fields: ['version'],
        filter: { asset_id: { _eq: row.asset_id }, id: { _neq: id } },
      });
      patch.version = nextVersion(same.map((r) => r.version));
    }
    const isNew = row.version == null;
    if (needsJob(isNew ? null : row, row, changed))
      Object.assign(patch, queuedJob(randomUUID(), await staffIdOf(accountability)));
    else if (isNew) Object.assign(patch, { job_status: null, process_note: '請上傳原始圖檔' });
    else if (row.reprocess) patch.reprocess = false;
    if (Object.keys(patch).length) await items.updateOne(id, patch, { emitEvents: false });
    return patch.job_status === 'queued';
  }

  // ASSET-08: a shop item points at an approved version of its own type and takes its asset id; retiring stamps the
  // time it went off sale (owners keep it; the manifest lists it with availableTo so nobody else can buy it)
  const shopItemSave = async (payload, keys, context) => {
    if (!['asset_version', 'type'].some((f) => f in payload)) return payload;
    const schema = context?.schema ?? (await getSchema());
    const shop = new ItemsService('ka_shop_items', { schema });
    const rows = keys.length
      ? await shop.readMany(keys, { fields: ['id', 'type', 'status', 'asset_version'] })
      : [null];
    const versions = new ItemsService(COSMETIC, { schema });
    let out = payload;
    for (const prev of rows) {
      const next = { ...(prev ?? {}), ...payload };
      const version = next.asset_version
        ? await versions.readOne(next.asset_version, { fields: ['id', 'asset_id', 'type', 'status'] }).catch(() => null)
        : null;
      const r = shopItemAssetPatch(prev, { ...next, status: prev?.status }, version, null);
      if (r.problem) throw refuse(r.problem);
      if (r.patch.asset_id) out = { ...out, asset_id: r.patch.asset_id };
    }
    return out;
  };
  filter('ka_shop_items.items.create', (payload, meta, context) => shopItemSave(payload, [], context));
  filter('ka_shop_items.items.update', (payload, meta, context) => shopItemSave(payload, meta?.keys ?? [], context));
  async function stampRetired(keys) {
    const shop = await svc('ka_shop_items');
    const now = new Date().toISOString();
    for (const row of await shop.readMany(keys, { fields: ['id', 'status', 'retired_at'] })) {
      const { patch } = shopItemAssetPatch(
        { status: row.retired_at ? 'retired' : null },
        { status: row.status },
        null,
        now,
      );
      if ('retired_at' in patch) await shop.updateOne(row.id, { retired_at: patch.retired_at }, { emitEvents: false });
    }
  }
  // A released achievement only changes under a new version (services/api releases.ts), so an edit takes the next one.
  action('ka_achievements.items.update', async ({ keys, payload }) => {
    if (!needsNewVersion(payload)) return;
    const achievements = await svc('ka_achievements');
    for (const id of keys) {
      const row = await achievements.readOne(id, { fields: ['version'] });
      await achievements.updateOne(id, { version: (row.version ?? 1) + 1 }, { emitEvents: false });
    }
  });

  action('ka_shop_items.items.create', ({ key, payload }) =>
    payload?.status === 'retired' ? run('shop item', stampRetired([key])) : undefined,
  );
  action('ka_shop_items.items.update', ({ keys, payload }) =>
    'status' in (payload ?? {}) ? run('shop item', stampRetired(keys)) : undefined,
  );

  // store products: the same checks on every save, so a release never fails on a row the form accepted
  const storeProductSave = async (payload, keys, context) => {
    const schema = context?.schema ?? (await getSchema());
    const products = new ItemsService('ka_store_products', { schema });
    const known = new Set(
      (await new ItemsService('ka_shop_items', { schema }).readByQuery({ limit: -1, fields: ['id'] })).map((r) => r.id),
    );
    for (const prev of keys.length ? await products.readMany(keys) : [null]) {
      const problem = storeProductProblem(prev, { ...(prev ?? {}), ...payload }, known);
      if (problem) throw refuse(problem);
    }
    return payload;
  };
  filter('ka_store_products.items.create', (payload, meta, context) => storeProductSave(payload, [], context));
  filter('ka_store_products.items.update', (payload, meta, context) =>
    storeProductSave(payload, meta?.keys ?? [], context),
  );

  const cosmeticBudgets = async () =>
    (await readAll('ka_config', { group: { _eq: 'cosmetics' } }).catch(() => []))[0]?.overrides?.budgets ?? {};
  const cosmeticStore = sqlJobStore(async (sql, params) => (await database.raw(sql, params)).rows ?? []);
  const cosmeticRunner = createRunner(async () =>
    runOnce({
      store: cosmeticStore,
      owner: runnerId,
      now: Date.now,
      budgets: await cosmeticBudgets(),
      render: (fileId, params) => (params ? renderWebp(fileId, params) : renderWebp(fileId)),
      upload: (bytes, type, variant, staffId) =>
        signedFetch(
          env,
          'POST',
          '/internal/media',
          {
            editedBy: staffId,
            dataBase64: Buffer.from(bytes).toString('base64'),
            purpose: 'cosmetic',
            type,
            variant,
          },
          AbortSignal.timeout(60_000),
        ),
      sourceBytes: async (fileId) =>
        (
          await new services.FilesService({ schema: await getSchema() })
            .readOne(fileId, { fields: ['filesize'] })
            .catch(() => null)
        )?.filesize ?? null,
    }).then((r) => {
      if (r.outcome !== 'idle') logger.info(`ka-publish cosmetic job ${r.id}: ${r.outcome}`);
      return r;
    }),
  );
  const kickCosmetic = () => run('cosmetic', cosmeticRunner.kick());
  const afterCosmeticSave = (ids, payload, accountability) =>
    run(
      'cosmetic',
      (async () => {
        let queued = false;
        for (const id of ids) queued = (await stampCosmetic(id, Object.keys(payload ?? {}), accountability)) || queued;
        if (queued) kickCosmetic();
      })(),
    );
  action(`${COSMETIC}.items.create`, ({ key, payload }, { accountability }) =>
    afterCosmeticSave([key], payload, accountability),
  );
  action(`${COSMETIC}.items.update`, ({ keys, payload }, { accountability }) =>
    afterCosmeticSave(keys, payload, accountability),
  );
  // queued retries, reclaimed leases after a restart, and jobs queued while another container was busy
  schedule('* * * * *', () => (cosmeticRunner.busy() ? undefined : kickCosmetic()));
  schedule('*/5 * * * *', () => run('launch', finishLaunch()));

  // ---------------------------------------------------------------- topic analytics projection (src/analytics.js)
  // Read-only copies of the API's admin analytics for Insights dashboards and drill-down. Synthetic development runs
  // are included only when KA_ANALYTICS_INCLUDE_SYNTHETIC=true, which the API refuses outside local development.
  const synth = () => (env.KA_ANALYTICS_INCLUDE_SYNTHETIC === 'true' ? '&includeSynthetic=true' : '');

  async function knownIds(name, ids) {
    const want = [...new Set(ids.filter(Boolean))];
    const have = new Set();
    for (let i = 0; i < want.length; i += 500) {
      const found = await (
        await svc(name)
      ).readByQuery({ filter: { id: { _in: want.slice(i, i + 500) } }, fields: ['id'], limit: -1 });
      for (const row of found) have.add(row.id);
    }
    return have;
  }

  // upsert this sync's rows, then drop rows an earlier sync left behind
  async function replaceRows(name, all, syncedAt) {
    const known = {
      topics: await knownIds(
        'ka_topics',
        all.map((r) => r.topic),
      ),
      questions: await knownIds(
        'ka_questions',
        all.map((r) => r.question),
      ),
    };
    const rows = linkKnown(all, known);
    const s = await svc(name);
    for (let i = 0; i < rows.length; i += 500) await s.upsertMany(rows.slice(i, i + 500), { emitEvents: false });
    await s.deleteByQuery({ filter: { synced_at: { _neq: syncedAt } }, limit: -1 }, { emitEvents: false });
  }

  async function syncLiveOps() {
    const r = await signedFetch(env, 'GET', '/internal/analytics/liveops');
    if (!r.ok) throw new Error('live ops snapshot unavailable');
    const { generatedAt, rows } = r.data;
    await replaceRows(
      'ana_liveops',
      rows.map((row) => ({ ...row, synced_at: generatedAt })),
      generatedAt,
    );
  }
  schedule('3,13,23,33,43,53 * * * *', () => run('live ops sync', syncLiveOps()));
  init('app.after', () => {
    setTimeout(() => run('live ops sync', syncLiveOps()), 25000).unref?.();
  });

  // daily, weekly and monthly active players (API migration 0051); aggregates only, no player ids
  async function syncActivity() {
    const r = await signedFetch(env, 'GET', '/internal/analytics/activity?days=120');
    // before the API migration the route answers FEATURE_UNAVAILABLE: keep the panels empty, do not fail the hook
    if (!r.ok && r.error?.code === 'FEATURE_UNAVAILABLE') return;
    if (!r.ok) throw new Error(`activity: ${r.error?.code ?? r.status}`);
    const rows = activityRows(r.data, r.data.generatedAt);
    const s = await svc(ACTIVITY_COLLECTION);
    for (let i = 0; i < rows.length; i += 500) await s.upsertMany(rows.slice(i, i + 500), { emitEvents: false });
    await s.deleteByQuery({ filter: { synced_at: { _neq: r.data.generatedAt } }, limit: -1 }, { emitEvents: false });
  }
  schedule('5,35 * * * *', () => run('activity sync', syncActivity()));
  init('app.after', () => {
    setTimeout(() => run('activity sync', syncActivity()), 30000).unref?.();
  });

  // the four operator dashboards (V8 §4, docs/DASHBOARDS.md): figures read from the game database, aggregates only.
  // Both projections are replaced whole on each sync, so a figure the API stops sending does not linger.
  async function syncDashboards() {
    const r = await signedFetch(env, 'GET', '/internal/analytics/dashboards');
    if (!r.ok) throw new Error(`dashboards: ${r.error?.code ?? r.status}`);
    const at = r.data.generatedAt;
    const kpis = kpiRows(r.data, at);
    const economy = economyRows(r.data, at);
    for (const [collection, rows] of [
      [KPI_COLLECTION, kpis],
      [ECONOMY_COLLECTION, economy],
    ]) {
      const s = await svc(collection);
      for (let i = 0; i < rows.length; i += 500) await s.upsertMany(rows.slice(i, i + 500), { emitEvents: false });
      await s.deleteByQuery({ filter: { synced_at: { _neq: at } }, limit: -1 }, { emitEvents: false });
    }
  }
  schedule('9,39 * * * *', () => run('dashboards sync', syncDashboards()));
  init('app.after', () => {
    setTimeout(() => run('dashboards sync', syncDashboards()), 35000).unref?.();
  });

  // native purchases (IAP-07, docs/IAP_03_07.md): the purchase ledger with held transactions, the store notification
  // inbox and the Sandbox testers, read-only. Each collection is replaced whole from one API answer.
  async function syncIapOverview() {
    const r = await signedFetch(env, 'GET', '/internal/iap/overview');
    if (!r.ok) throw new Error(`iap overview: ${r.error?.code ?? r.status}`);
    const at = r.data.generatedAt;
    for (const [collection, rows] of [
      [TRANSACTIONS_COLLECTION, transactionRows(r.data, at)],
      [NOTIFICATIONS_COLLECTION, notificationRows(r.data, at)],
      [TESTERS_COLLECTION, testerRows(r.data, at)],
    ]) {
      const s = await svc(collection);
      for (let i = 0; i < rows.length; i += 500) await s.upsertMany(rows.slice(i, i + 500), { emitEvents: false });
      await s.deleteByQuery({ filter: { synced_at: { _neq: at } }, limit: -1 }, { emitEvents: false });
    }
  }
  schedule('4,19,34,49 * * * *', () => run('iap overview sync', syncIapOverview()));
  init('app.after', () => {
    setTimeout(() => run('iap overview sync', syncIapOverview()), 45000).unref?.();
  });

  // cosmetic usage (ASSET-10): owners, equippers, on-sale state and releases per item and per asset version, counts
  // only, so the Owner sees what a swap or a revocation touches. The item projection is replaced whole; a version row's
  // read-only `usage` is written only when its figures change.
  async function syncCosmeticUsage() {
    const r = await signedFetch(env, 'GET', '/internal/analytics/cosmetics');
    if (!r.ok) throw new Error(`cosmetic usage: ${r.error?.code ?? r.status}`);
    const at = r.data.generatedAt;
    const rows = usageRows(r.data, at);
    const s = await svc(USAGE_COLLECTION);
    for (let i = 0; i < rows.length; i += 500) await s.upsertMany(rows.slice(i, i + 500), { emitEvents: false });
    await s.deleteByQuery({ filter: { synced_at: { _neq: at } }, limit: -1 }, { emitEvents: false });
    const assets = await svc('ka_cosmetic_assets');
    const current = await assets.readByQuery({ fields: ['id', 'asset_id', 'version', 'usage'], limit: -1 });
    for (const p of usagePatches(current, r.data, at))
      await assets.updateOne(p.id, { usage: p.usage }, { emitEvents: false });
  }
  schedule('14,44 * * * *', () => run('cosmetic usage sync', syncCosmeticUsage()));
  init('app.after', () => {
    setTimeout(() => run('cosmetic usage sync', syncCosmeticUsage()), 40000).unref?.();
  });

  let lastSnapshot = null;
  async function syncAnalytics() {
    const r = await signedFetch(env, 'GET', `/internal/analytics/snapshot?v=1${synth()}`);
    if (!r.ok) throw new Error(`snapshot: ${r.error?.code ?? r.status}`);
    lastSnapshot = r.data;
    await replaceRows('ana_topic_stats', snapshotRows(r.data), r.data.generatedAt);
    await replaceRows('ana_topic_trend', trendRows(r.data), r.data.generatedAt);
    return r.data;
  }

  async function syncQuestions() {
    const snap = lastSnapshot ?? (await syncAnalytics());
    const syncedAt = new Date().toISOString();
    const rows = [];
    for (const w of snap.windows.filter((x) => x.window === 'D30' || x.window === 'D90')) {
      const played = w.rows.filter(
        (x) => x.topicId && x.answerMode === 'ALL' && x.difficulty === 'ALL' && x.started > 0,
      );
      for (const t of played) {
        const q = await signedFetch(
          env,
          'GET',
          `/internal/analytics/topics/${t.topicId}/questions?from=${w.from}&to=${w.to}${synth()}`,
        );
        if (q.ok) rows.push(...questionRows(w.window, t.topicId, q.data.rows, syncedAt));
      }
    }
    await replaceRows('ana_question_stats', rows, syncedAt);
  }

  schedule('*/10 * * * *', () => run('analytics sync', syncAnalytics()));
  schedule('7 * * * *', () => run('question analytics sync', syncQuestions()));
  // after a deploy or restart, fill the dashboard now instead of at the next 10-minute mark
  init('app.after', () => {
    setTimeout(() => run('analytics sync', syncAnalytics().then(syncQuestions)), 15_000).unref?.();
  });

  // custom reports: any date range and filter, with CSV files
  async function saveCsv(name, text) {
    const files = new services.FilesService({ schema: await getSchema() });
    return files.uploadOne(Readable.from([Buffer.from(text, 'utf8')]), {
      title: name,
      filename_download: `${name}.csv`,
      type: 'text/csv',
      storage: String(env.STORAGE_LOCATIONS ?? 'local')
        .split(',')[0]
        .trim(),
    });
  }

  async function runReport(id, isCurrent) {
    const reports = await svc('ana_reports');
    const r = await reports.readOne(id);
    if (!isCurrent()) return;
    const update = (values) => isCurrent() && reports.updateOne(id, values, { emitEvents: false });
    await update({
      status: 'PENDING',
      error: null,
      summary: null,
      topics_csv: null,
      trend_csv: null,
      questions_csv: null,
      generated_at: null,
    });
    if (!isCurrent()) return;
    const q = reportQuery(r) + synth();
    let res;
    try {
      res = await signedFetch(env, 'GET', `/internal/analytics/topics?${q}`, undefined, AbortSignal.timeout(20_000));
    } catch {
      await update({ status: 'ERROR', error: 'Analytics summary request failed' });
      return;
    }
    if (!isCurrent()) return;
    const rows = res.data?.rows;
    const validRows =
      Array.isArray(rows) &&
      rows.every(
        (row) =>
          row &&
          (row.topicId === null || typeof row.topicId === 'string') &&
          typeof row.answerMode === 'string' &&
          typeof row.difficulty === 'string',
      );
    if (!res.ok || !validRows) {
      await update({
        status: 'ERROR',
        error: res.ok
          ? 'Analytics summary returned an unexpected response'
          : (res.error?.message ?? `HTTP ${res.status}`),
      });
      return;
    }

    // Validate all requested exports before writing any file; an all-topic report never requests per-question CSV.
    let topicsCsv, trendCsv, questionsCsv;
    try {
      topicsCsv = await reportCsv(env, `/internal/analytics/topics?${q}&format=csv`, 'Topics');
      if (!isCurrent()) return;
      trendCsv = await reportCsv(env, `/internal/analytics/trend?${q}&period=day&format=csv`, 'Trend');
      if (!isCurrent()) return;
      questionsCsv = r.topic
        ? await reportCsv(env, `/internal/analytics/topics/${r.topic}/questions?${q}&format=csv`, 'Questions')
        : '';
    } catch (error) {
      await update({ status: 'ERROR', error: error.message });
      return;
    }
    if (!isCurrent()) return;
    const stamp = `${r.from_day}_${r.to_day}`.replace(/[^0-9_-]/g, '');
    let files;
    try {
      const topics = topicsCsv ? await saveCsv(`topics_${stamp}`, topicsCsv) : null;
      if (!isCurrent()) return;
      const trend = trendCsv ? await saveCsv(`trend_${stamp}`, trendCsv) : null;
      if (!isCurrent()) return;
      const questions = questionsCsv ? await saveCsv(`questions_${stamp}`, questionsCsv) : null;
      files = { topics_csv: topics, trend_csv: trend, questions_csv: questions };
    } catch {
      // Do not attach a partially uploaded report or delete storage objects here.
      await update({ status: 'ERROR', error: 'Could not save the analytics CSV files' });
      return;
    }
    const total =
      rows.find(
        (x) =>
          (r.topic ? x.topicId === r.topic : x.topicId === null) && x.answerMode === 'ALL' && x.difficulty === 'ALL',
      ) ?? null;
    const pctOf = (x) => (x?.rate === null || x?.rate === undefined ? null : Math.round(x.rate * 1000) / 10);
    await update({
      status: 'DONE',
      ...files,
      summary: total && {
        players: total.players,
        started: total.started,
        completed: total.completed,
        passRate: pctOf(total.passRate),
        threeStarRate: pctOf(total.threeStarRate),
        accuracy: pctOf(total.accuracy),
        note: pctOf(total.passRate) === null ? '樣本不足：比率需至少 20 場完成' : null,
      },
      generated_at: new Date().toISOString(),
    });
  }
  // Serialize writes per report in this hook process. A newer edit supersedes pending work, not other reports.
  // A separate Directus instance does not share this queue.
  const reportQueue = new Map();
  function queueReport(id) {
    const key = String(id);
    const previous = reportQueue.get(key) ?? Promise.resolve();
    const isCurrent = () => reportQueue.get(key) === next;
    const next = previous
      .then(() => {
        if (isCurrent()) return run('analytics report', runReport(id, isCurrent));
      })
      .finally(() => {
        if (isCurrent()) reportQueue.delete(key);
      });
    reportQueue.set(key, next);
    return next;
  }
  action('ana_reports.items.create', ({ key }) => queueReport(key));
  action('ana_reports.items.update', async ({ keys }) => {
    for (const id of keys) await queueReport(id);
  });

  // ---------------------------------------------------------------- question reports (錯題回報)
  filter(`${REPORTS_COLLECTION}.items.update`, async (payload, meta) => {
    if (payload?.decision === undefined) return payload;
    const reports = await svc(REPORTS_COLLECTION);
    for (const id of meta?.keys ?? [])
      if ((await reports.readOne(id)).status !== 'OPEN') throw refuse('這筆回報已經處理過，不能再改結果。');
    return payload;
  });
  action(`${REPORTS_COLLECTION}.items.update`, async ({ keys, payload }, { accountability }) => {
    if (payload?.decision !== 'VALID' && payload?.decision !== 'INVALID') return;
    const reports = await svc(REPORTS_COLLECTION);
    const staffId = await staffIdOf(accountability);
    for (const id of keys) {
      const row = await reports.readOne(id);
      const r = staffId
        ? await signedFetch(env, 'POST', `/internal/ops/question-reports/${id}/decide`, {
            decision: payload.decision,
            staffId,
            ...(row.reply?.trim() ? { reply: row.reply.trim().slice(0, 500) } : {}),
          })
        : { ok: false, error: { message: '這個 CMS 帳號還沒有連結員工編號' } };
      await reports.updateOne(
        id,
        { result: outcomeText(r), ...(r.ok ? { status: r.data.status } : { decision: null }) },
        { emitEvents: false },
      );
    }
  });
  async function saveReports(ids) {
    for (let i = 0; i < ids.length; i += 200) {
      const r = await signedFetch(env, 'POST', '/internal/ops/question-reports', { ids: ids.slice(i, i + 200) });
      if (!r.ok) throw new Error(`question reports: ${r.error?.message ?? r.status}`);
      const wanted = [...new Set(r.data.rows.map((x) => x.questionId))];
      const known = new Set(
        wanted.length ? (await database('ka_questions').whereIn('id', wanted).select('id')).map((q) => q.id) : [],
      );
      const reports = await svc(REPORTS_COLLECTION);
      for (const x of r.data.rows) {
        const exists = await reports.readOne(x.reportId).catch(() => null);
        if (exists) await reports.updateOne(x.reportId, reportRow(x, known), { emitEvents: false });
        else await reports.createOne(reportRow(x, known), { emitEvents: false });
      }
    }
  }

  // ---------------------------------------------------------------- player reports (玩家檢舉)
  filter(`${PLAYER_REPORTS_COLLECTION}.items.update`, async (payload, meta) => {
    if (payload?.decision === undefined) return payload;
    const reports = await svc(PLAYER_REPORTS_COLLECTION);
    for (const id of meta?.keys ?? [])
      if ((await reports.readOne(id)).status !== 'OPEN') throw refuse('這筆檢舉已經處理過，不能再改結果。');
    return payload;
  });
  action(`${PLAYER_REPORTS_COLLECTION}.items.update`, async ({ keys, payload }, { accountability }) => {
    if (!PLAYER_DECISIONS.includes(payload?.decision)) return;
    const reports = await svc(PLAYER_REPORTS_COLLECTION);
    const staffId = await staffIdOf(accountability);
    for (const id of keys) {
      const r = staffId
        ? await signedFetch(env, 'POST', `/internal/ops/player-reports/${id}/decide`, {
            decision: payload.decision,
            staffId,
          })
        : { ok: false, error: { message: '這個 CMS 帳號還沒有連結員工編號' } };
      await reports.updateOne(
        id,
        { result: playerOutcomeText(r), ...(r.ok ? { status: r.data.status } : { decision: null }) },
        { emitEvents: false },
      );
    }
  });
  async function savePlayerReports(ids) {
    for (let i = 0; i < ids.length; i += 200) {
      const r = await signedFetch(env, 'POST', '/internal/ops/player-reports', { ids: ids.slice(i, i + 200) });
      if (!r.ok) throw new Error(`player reports: ${r.error?.message ?? r.status}`);
      const reports = await svc(PLAYER_REPORTS_COLLECTION);
      for (const x of r.data.rows) {
        const exists = await reports.readOne(x.reportId).catch(() => null);
        if (exists) await reports.updateOne(x.reportId, playerReportRow(x, false), { emitEvents: false });
        else await reports.createOne(playerReportRow(x, true), { emitEvents: false });
      }
    }
  }

  // ---------------------------------------------------------------- ops projection pull (minimal PII, tombstones)
  schedule('*/1 * * * *', () =>
    pullProjection().catch((e) => logger.warn(`ka-publish projection pull skipped: ${e?.message ?? e}`)),
  );

  async function pullProjection() {
    const target = { player: 'ops_players', match: 'ops_matches', purchase: 'ops_purchases', report: 'ops_reports' };
    // resume from the highest cursor already applied in any projection collection
    let after = 0;
    for (const coll of Object.values(target)) {
      const top = await (await svc(coll)).readByQuery({ sort: ['-cursor'], limit: 1, fields: ['cursor'] });
      after = Math.max(after, Number(top[0]?.cursor ?? 0));
    }
    for (let i = 0; i < 10; i++) {
      const r = await signedFetch(env, 'GET', `/internal/ops/projection?after=${after}`);
      if (!r.ok || !r.data.rows.length) break;
      for (const row of r.data.rows) {
        const coll = target[row.entity];
        if (!coll) continue;
        const s = await svc(coll);
        const item = {
          id: row.entity_id,
          payload: row.op === 'TOMBSTONE' ? {} : row.payload,
          tombstoned: row.op === 'TOMBSTONE',
          cursor: row.cursor,
        };
        const exists = await s.readOne(row.entity_id).catch(() => null);
        if (exists) await s.updateOne(row.entity_id, item, { emitEvents: false });
        else await s.createOne(item, { emitEvents: false });
      }
      after = r.data.nextCursor;
    }
    // one row per match would grow for ever; the game database keeps the record, the CMS only the recent ones
    const [oldest] = await database('ops_matches')
      .orderBy('cursor', 'desc')
      .offset(MATCH_ROWS_KEPT)
      .limit(1)
      .pluck('cursor');
    if (oldest) await database('ops_matches').where('cursor', '<=', oldest).delete();
    // work rows for the question reports that have none yet; also catches one a failed read left behind
    const open = await database('ops_reports as r')
      .leftJoin(`${REPORTS_COLLECTION} as q`, database.raw('q.id::text = r.id'))
      .whereNull('q.id')
      .where('r.tombstoned', false)
      .whereRaw(`r.payload::jsonb ->> 'targetType' = 'QUESTION'`)
      .limit(400)
      .pluck('r.id');
    if (open.length) await saveReports(open);
    const players = await database('ops_reports as r')
      .leftJoin(`${PLAYER_REPORTS_COLLECTION} as q`, database.raw('q.id::text = r.id'))
      .whereNull('q.id')
      .where('r.tombstoned', false)
      .whereRaw(`r.payload::jsonb ->> 'targetType' in ('NICKNAME', 'PLAYER_BEHAVIOR')`)
      .limit(400)
      .pluck('r.id');
    if (players.length) await savePlayerReports(players);
    // Every row up to `after` is now stored here (or is a kind this projection does not keep). The API deletes rows
    // at or below the acknowledged cursor 14 days later, so acknowledge only after the writes above (DBL-06).
    if (after > 0) {
      const ack = await signedFetch(env, 'POST', '/internal/ops/projection/ack', {
        consumer: 'directus',
        cursor: after,
      });
      if (!ack.ok) logger.warn(`ka-publish projection ack failed: ${ack.error?.message ?? ack.status}`);
    }
  }
};
