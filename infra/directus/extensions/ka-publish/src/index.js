// Directus hook: release publishing, admin-action forwarding, official mail drafts, the media pipeline and the ops
// projection pull (plan §06, §07.3, T08-*, NEW-MAIL-*, NEW-TOPIC-02).
// The CMS never touches the game DB: everything goes through the signed /internal API.
import { approvalProblem, buildManifest, canonicalJson, sha256, signRequest } from './manifest.js';
import { processMedia, rowFields, sizeNote } from './media.js';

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

export default ({ action, schedule }, { services, getSchema, env, logger }) => {
  const { ItemsService } = services;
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
