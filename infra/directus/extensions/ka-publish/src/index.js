// Directus hook: release publishing, admin-action forwarding and ops projection pull (plan §06, §07.3, T08-*).
// The CMS never touches the game DB: everything goes through the signed /internal API.
import { approvalProblem, buildManifest, canonicalJson, sha256, signRequest } from './manifest.js';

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
  action('ops_admin_requests.items.create', async ({ key, payload, accountability }) => {
    const users = await svc('directus_users');
    const me = accountability?.user
      ? await users.readOne(accountability.user, { fields: ['ka_staff_id'] }).catch(() => null)
      : null;
    const requests = await svc('ops_admin_requests');
    if (!me?.ka_staff_id) {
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
      requestedBy: me.ka_staff_id,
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
