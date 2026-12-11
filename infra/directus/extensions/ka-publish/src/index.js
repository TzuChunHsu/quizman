// Directus hook: release publishing, admin-action forwarding, official mail drafts, the media pipeline, the topic
// analytics projection and the ops projection pull (plan §06, §07.3, T08-*, NEW-MAIL-*, NEW-TOPIC-02, NEW-ANALYTICS-*).
// The CMS never touches the game DB: everything goes through the signed /internal API.
import {
  approvalProblem,
  buildManifest,
  canonicalJson,
  originProblem,
  reviewProblem,
  sha256,
  signRequest,
} from './manifest.js';
import { importReport, planDraftImport } from './drafts.js';
import { configAfterSave, configProblem } from './config.js';
import { linkKnown, questionRows, reportQuery, snapshotRows, trendRows } from './analytics.js';
import { processMedia, rowFields, sizeNote } from './media.js';
import { Readable } from 'node:stream';
import { readdir, readFile } from 'node:fs/promises';
import { applySetup, planSetup, readCurrentWithServices, serviceRunner } from './setup.js';
import {
  accessRunner,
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
];

async function signedFetch(env, method, path, body) {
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
  });
  const json = await res.json().catch(() => null);
  return { ok: res.ok && !json?.error, status: res.status, data: json?.data, error: json?.error };
}

// CSV and other non-JSON answers (signed the same way)
async function signedText(env, path) {
  const ts = Date.now();
  const res = await fetch(`${env.KA_API_URL}${path}`, {
    headers: {
      'X-KA-Timestamp': String(ts),
      'X-KA-Signature': signRequest(env.KA_PUBLISH_SIGNING_SECRET, 'GET', path, '', ts),
    },
  });
  return { ok: res.ok, text: await res.text() };
}

export default ({ action, filter, init, schedule }, { services, getSchema, env, logger }) => {
  const { ItemsService } = services;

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
        .catch((e) => logger.error(`ka-publish setup failed: ${e?.message ?? e}`));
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
  const saveProblem = (next) => originProblem(next) ?? reviewProblem(next);
  filter('ka_questions.items.create', (payload) => {
    const problem = saveProblem(payload);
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
    for (const row of rows) {
      const problem = saveProblem({ ...row, ...payload });
      if (problem) throw refuse(problem);
    }
    return payload;
  });

  // ---------------------------------------------------------------- config check on save (KI-CMS-01)
  // A ka_config save is checked by the API's resolver first, so an out-of-range value is refused in the form with
  // its path. If the API cannot be reached the save goes through (the publish step checks again) and is logged.
  const checkConfig = async (payload, keys, context) => {
    if (!('overrides' in payload)) return payload;
    const rows = await new ItemsService('ka_config', { schema: context?.schema ?? (await getSchema()) }).readByQuery({
      limit: -1,
      fields: ['group', 'overrides'],
    });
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

  // ---------------------------------------------------------------- browser CSV import of drafts (KI-QB-01)
  // The API checks the pasted sheet; the rows are created with the editor's own permissions in one transaction, so
  // an import is whole or nothing and an editor can only create what they could create by hand. Drafts only.
  action('ka_question_imports.items.create', async ({ key, payload }, { accountability, database }) => {
    const imports = await svc('ka_question_imports');
    const finish = (status, report, ids = null) =>
      imports.updateOne(key, { status, report, created_questions: ids }, { emitEvents: false }).catch(() => null);
    try {
      const r = await signedFetch(env, 'POST', '/internal/question-drafts/check', { csv: String(payload?.csv ?? '') });
      if (!r.ok) return await finish('failed', `檢查服務沒有回應：${r.error?.message ?? r.status}`);
      if (!r.data.ok) return await finish('failed', importReport(r.data, null));
      const schema = await getSchema();
      const topics = await new ItemsService('ka_topics', { schema }).readByQuery({ limit: -1, fields: ['id', 'slug'] });
      const prompts = r.data.questions.map((q) => q.prompt.trim());
      const existing = await new ItemsService('ka_prompts', { schema }).readByQuery({
        limit: -1,
        fields: ['text'],
        filter: { text: { _in: prompts } },
      });
      const { problems, plan } = planDraftImport(
        r.data.questions,
        new Map(topics.map((t) => [t.slug, t.id])),
        new Set(existing.map((p) => p.text)),
      );
      if (problems.length) return await finish('failed', importReport(r.data, null, problems));
      const ids = await database.transaction(async (trx) => {
        const as = (c) => new ItemsService(c, { schema, accountability, knex: trx });
        const [qs, ps, vs, os] = ['ka_questions', 'ka_prompts', 'ka_variants', 'ka_options'].map(as);
        const out = [];
        for (const item of plan) {
          const question = await qs.createOne(item.question);
          const prompt = await ps.createOne({ ...item.prompt, question });
          for (const v of item.variants) {
            const variant = await vs.createOne({ ...v.row, question, prompt });
            for (const o of v.options) await os.createOne({ ...o, variant });
          }
          out.push(question);
        }
        return out;
      });
      await finish('imported', importReport(r.data, ids.length), ids);
    } catch (e) {
      await finish('failed', `匯入失敗，沒有建立任何題目：${e?.message ?? e}`);
    }
  });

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
    const current = await readCurrentWithServices(services, getSchema, collections);
    const ops = planSetup({ collections, dashboards }, current);
    if (!ops.length) {
      logger.info('ka-publish table setup: nothing to add');
      return;
    }
    const n = await applySetup(ops, serviceRunner(services, getSchema), (line) =>
      logger.info(`ka-publish setup ${line}`),
    );
    logger.info(`ka-publish table setup: ${n} changes applied`);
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
    const applied = await (
      await items('ka_cms_migrations')
    ).readByQuery({ limit: -1, fields: ['version', 'checksum'] });
    const current = await readAccessWithServices(services, getSchema);
    const repair = String(env.KA_ACCESS_REPAIR ?? 'invariants') === 'all' ? 'all' : 'invariants';
    const { ops, report } = planAccess({ migrations, applied, current, repair });
    const run = accessRunner(services, getSchema, items);
    for (const o of ops) await run(o);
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

  async function readAll(name, filter) {
    return (await svc(name)).readByQuery({ limit: -1, ...(filter ? { filter } : {}) });
  }

  // ---------------------------------------------------------------- publish on approval
  action('ka_releases.items.update', async ({ keys, payload }) => {
    if (payload?.status !== 'approved') return;
    const releases = await svc('ka_releases');
    for (const id of keys) {
      const rel = await releases.readOne(id);
      // one ka_config row per config group (group = primary key); the API rejects unknown groups/keys
      const cfg = {};
      for (const row of await readAll('ka_config')) {
        if (!CFG_GROUPS.includes(row.group)) {
          logger.warn(`ka-publish: ignoring unknown ka_config group ${row.group}`);
          continue;
        }
        if (row.overrides && Object.keys(row.overrides).length) cfg[row.group] = row.overrides;
      }
      // approvers come from server-stamped ka_release_approvals.user_created, never from a form field
      const approvals = (await readAll('ka_release_approvals', { release: { _eq: id } }))
        .map((a) => a.user_created)
        .filter(Boolean)
        .sort();
      rel.approvals = approvals;
      if (!rel.user_created || !rel.date_created) {
        await releases.updateOne(
          id,
          { status: 'failed', publish_result: { error: 'release has no server-stamped creator/date' } },
          { emitEvents: false },
        );
        continue;
      }
      const problem = approvalProblem(rel, Object.keys(cfg), Number(env.KA_PUBLISH_REQUIRED_APPROVALS ?? 1));
      if (problem) {
        await releases.updateOne(id, { status: 'failed', publish_result: { error: problem } }, { emitEvents: false });
        continue;
      }
      const manifest = buildManifest(
        {
          topics: await readAll('ka_topics'),
          questions: await readAll('ka_questions'),
          prompts: await readAll('ka_prompts'),
          variants: await readAll('ka_variants'),
          options: await readAll('ka_options'),
          media: await readAll('ka_media'),
          shopItems: await readAll('ka_shop_items'),
          skus: await readAll('ka_store_skus'),
          announcements: await readAll('ka_announcements'),
          offers: await readAll('ka_official_offers'),
          cfg,
        },
        // createdAt comes from the server-stamped date_created so a re-sent release hashes identically (replay-safe)
        { ...rel, approvals: rel.approvals ?? [], now: Date.parse(rel.date_created) },
      );
      const manifestHash = sha256(canonicalJson(manifest));
      const r = await signedFetch(env, 'POST', '/internal/releases/publish', {
        manifest,
        manifestHash,
        actor: String(rel.user_updated ?? rel.user_created ?? 'cms'),
        ...(rel.activate ? { activate: { expectedActive: rel.expected_active ?? null } } : {}),
      });
      await releases.updateOne(
        id,
        { status: r.ok ? 'published' : 'failed', manifest_hash: manifestHash, publish_result: r.ok ? r.data : r.error },
        { emitEvents: false },
      );
      logger.info(`ka-publish ${rel.release_id}: ${r.ok ? 'published' : 'failed'} (${r.status})`);
    }
  });

  // ---------------------------------------------------------------- admin actions
  // The requester and approver ids come from the logged-in Directus user's linked staff id, never from a form field.
  async function staffIdOf(accountability) {
    const users = await svc('directus_users');
    const me = accountability?.user
      ? await users.readOne(accountability.user, { fields: ['ka_staff_id'] }).catch((e) => {
          logger.warn(`ka-publish staff lookup failed: ${e?.message ?? e}`);
          return null;
        })
      : null;
    return me?.ka_staff_id ?? null;
  }

  action('ops_admin_requests.items.create', async ({ key, payload }, { accountability }) => {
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
    });
    await requests.updateOne(
      key,
      {
        api_request_id: r.data?.requestId ?? null,
        api_status: r.ok ? r.data.status : 'ERROR',
        api_result: r.ok ? r.data.result : r.error,
      },
      { emitEvents: false },
    );
    if (String(payload.action).startsWith('mail_')) await syncMail(payload.target_id);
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
    // mirror the request's new status onto its ops_admin_requests row
    const requests = await svc('ops_admin_requests');
    const [req] = await requests.readByQuery({ filter: { api_request_id: { _eq: payload.api_request_id } }, limit: 1 });
    if (req && r.ok) {
      await requests.updateOne(
        req.id,
        { api_status: r.data.status, api_result: r.data.result ?? req.api_result },
        { emitEvents: false },
      );
      if (String(req.action).startsWith('mail_')) await syncMail(req.target_id);
    }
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
    const iso = (v) => (v ? new Date(v).toISOString() : null);
    const r = await signedFetch(env, 'POST', '/internal/mail/drafts', {
      campaignId: m.id,
      kind: m.kind,
      title: m.title,
      body: m.body,
      coins: Number(m.coins ?? 0),
      credits: Number(m.credits ?? 0),
      audience: m.audience,
      recipients: Array.isArray(m.recipients) ? m.recipients : [],
      audienceCutoff: iso(m.audience_cutoff),
      startsAt: iso(m.starts_at),
      expiresAt: iso(m.expires_at),
      editedBy: staffId,
    });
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
  }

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
      .updateOne(id, { api_status: status, api_revision: revision, api_stats: stats }, { emitEvents: false })
      .catch(() => null);
  }

  schedule('*/5 * * * *', async () => {
    const live = await readAll('ka_mail_campaigns', { api_status: { _eq: 'PUBLISHED' } }).catch(() => []);
    for (const m of live.slice(0, 50)) await syncMail(m.id).catch(() => null);
  });

  // ---------------------------------------------------------------- media pipeline (NEW-TOPIC-02, src/media.js)
  async function renderWebp(fileId, transformationParams) {
    const assets = new services.AssetsService({ schema: await getSchema() });
    const { stream } = await assets.getAsset(fileId, { transformationParams });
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
    if (!staffId) return fail('這個 CMS 帳號沒有連結 staff id，不能上傳媒體。');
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
    await media.updateOne(id, rowFields(main, sizeNote(main)), { emitEvents: false });
    const t = r.results.thumb;
    if (!t) return;
    const thumb = {
      ...rowFields(t, `${sizeNote(t)}（由封面自動產生，核准狀態跟著封面）`),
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

  async function runReport(id) {
    const reports = await svc('ana_reports');
    const r = await reports.readOne(id);
    await reports.updateOne(id, { status: 'PENDING', error: null }, { emitEvents: false });
    const q = reportQuery(r) + synth();
    const res = await signedFetch(env, 'GET', `/internal/analytics/topics?${q}`);
    if (!res.ok) {
      await reports.updateOne(
        id,
        { status: 'ERROR', error: res.error?.message ?? `HTTP ${res.status}` },
        { emitEvents: false },
      );
      return;
    }
    const stamp = `${r.from_day}_${r.to_day}`.replace(/[^0-9_-]/g, '');
    const topicsCsv = await signedText(env, `/internal/analytics/topics?${q}&format=csv`);
    const trendCsv = await signedText(env, `/internal/analytics/trend?${q}&period=day&format=csv`);
    const questionsCsv = r.topic
      ? await signedText(env, `/internal/analytics/topics/${r.topic}/questions?${q}&format=csv`)
      : null;
    const total =
      res.data.rows.find(
        (x) =>
          (r.topic ? x.topicId === r.topic : x.topicId === null) && x.answerMode === 'ALL' && x.difficulty === 'ALL',
      ) ?? null;
    const pctOf = (x) => (x?.rate === null || x?.rate === undefined ? null : Math.round(x.rate * 1000) / 10);
    await reports.updateOne(
      id,
      {
        status: 'DONE',
        summary: total && {
          players: total.players,
          started: total.started,
          completed: total.completed,
          passRate: pctOf(total.passRate),
          threeStarRate: pctOf(total.threeStarRate),
          accuracy: pctOf(total.accuracy),
          note: pctOf(total.passRate) === null ? '樣本不足：比率需至少 20 場完成' : null,
        },
        topics_csv: topicsCsv.ok && topicsCsv.text ? await saveCsv(`topics_${stamp}`, topicsCsv.text) : null,
        trend_csv: trendCsv.ok && trendCsv.text ? await saveCsv(`trend_${stamp}`, trendCsv.text) : null,
        questions_csv:
          questionsCsv?.ok && questionsCsv.text ? await saveCsv(`questions_${stamp}`, questionsCsv.text) : null,
        generated_at: new Date().toISOString(),
      },
      { emitEvents: false },
    );
  }
  action('ana_reports.items.create', ({ key }) => run('analytics report', runReport(key)));
  action('ana_reports.items.update', async ({ keys }) => {
    for (const id of keys) await run('analytics report', runReport(id));
  });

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
  }
};
