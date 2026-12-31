/**
 * Back-office & platform safety (T01-04, T01-07, T08-03/04, T02A-04): signed internal calls, release publish
 * idempotency / seq / CAS / rollback, staff approvals, kill switches, RLS and append-only enforcement.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '@ka/shared';
import { processDeletions } from '../src/jobs/tasks';
import { recordFactExposuresTx } from '../src/services/exposure-v2';
import { ACCOUNT_RESTORE_MS, requestDeletion } from '../src/services/profiles';
import { syntheticPublishBody } from '../src/dev/synthetic';
import { clearConfigCache } from '../src/services/config-provider';
import { SECRETS, call, idemKey, setup, signedCall, token, uid, type Harness } from './helpers';

let h: Harness;
const owner = uid();
const ops1 = uid();
const ops2 = uid();
const support = uid();

beforeAll(async () => {
  h = await setup('ops');
  await h.admin`INSERT INTO ops.staff (user_id, role) VALUES (${owner}, 'OWNER'), (${ops1}, 'OPS'), (${ops2}, 'OPS'), (${support}, 'SUPPORT')`;
});
afterAll(async () => h?.close());

describe('internal signatures', () => {
  it('rejects unsigned, mis-signed and stale requests', async () => {
    const r1 = await h.app.request('/internal/releases', { method: 'GET' });
    expect(r1.status).toBe(401);
    const r2 = await signedCall(h, 'GET', '/internal/releases', undefined, 'wrong');
    expect(r2.status).toBe(401);
    const t = h.clock.t;
    h.clock.t = t + 10 * 60_000; // signature produced 10 min "ago" relative to the server clock
    const { signRequest } = await import('@ka/shared');
    const sig = await signRequest(SECRETS.publishSigning, 'GET', '/internal/releases', '', t);
    const r3 = await h.app.request('/internal/releases', {
      headers: { 'X-KA-Timestamp': String(t), 'X-KA-Signature': sig },
    });
    expect(r3.status).toBe(401);
    h.clock.t = t;
  });
});

describe('release publishing', () => {
  it('publishes, replays, rejects different manifest / stale seq, CAS-activates and rolls back', async () => {
    const b1 = await syntheticPublishBody({ releaseId: 'r-ops-1', seq: 1 }, { expectedActive: null });
    const p1 = await signedCall(h, 'POST', '/internal/releases/publish', b1, SECRETS.publishSigning);
    expect(p1.status, JSON.stringify(p1.body.error)).toBe(201);
    expect(
      (await signedCall(h, 'POST', '/internal/releases/publish', b1, SECRETS.publishSigning)).body.data.replayed,
    ).toBe(true);

    const other = await syntheticPublishBody({ releaseId: 'r-ops-1', seq: 1, seed: 'different' }, undefined);
    expect(
      (await signedCall(h, 'POST', '/internal/releases/publish', other, SECRETS.publishSigning)).body.error?.code,
    ).toBe('CONFLICT');

    const b2 = await syntheticPublishBody({ releaseId: 'r-ops-2', seq: 2 }, { expectedActive: 'r-ops-1' });
    expect((await signedCall(h, 'POST', '/internal/releases/publish', b2, SECRETS.publishSigning)).status).toBe(201);
    const stale = await syntheticPublishBody({ releaseId: 'r-ops-0', seq: 1, seed: 'x' }, undefined);
    expect(
      (await signedCall(h, 'POST', '/internal/releases/publish', stale, SECRETS.publishSigning)).body.error?.code,
    ).toBe('CONFLICT');

    // invalid manifest (MC with two correct options) is rejected and nothing changes
    const bad = await syntheticPublishBody({ releaseId: 'r-ops-3', seq: 3 }, { expectedActive: 'r-ops-2' });
    (bad.manifest.questions[0]!.variants[0] as any).options[1].correct = true;
    const { sha256, canonicalJson } = await import('@ka/shared');
    bad.manifestHash = await sha256(canonicalJson(bad.manifest));
    const rej = await signedCall(h, 'POST', '/internal/releases/publish', bad, SECRETS.publishSigning);
    expect(rej.body.error?.code).toBe('VALIDATION_FAILED');

    const cas = await signedCall(
      h,
      'POST',
      '/internal/releases/activate',
      { releaseId: 'r-ops-1', expectedActive: 'r-ops-1', reason: 'rollback test', actor: 'owner' },
      SECRETS.publishSigning,
    );
    expect(cas.body.error?.code).toBe('CONFLICT');
    const rb = await signedCall(
      h,
      'POST',
      '/internal/releases/activate',
      { releaseId: 'r-ops-1', expectedActive: 'r-ops-2', reason: 'rollback test', actor: 'owner' },
      SECRETS.publishSigning,
    );
    expect(rb.status).toBe(200);
    const list = await signedCall(h, 'GET', '/internal/releases', undefined, SECRETS.publishSigning);
    expect(list.body.data.active).toBe('r-ops-1');
    clearConfigCache();
  });
});

describe('admin actions', () => {
  const act = (body: Record<string, unknown>) =>
    signedCall(
      h,
      'POST',
      '/internal/admin/actions',
      { params: {}, idempotencyKey: idemKey('adm'), ...body },
      SECRETS.publishSigning,
    );

  it('enforces roles, approvals (approver ≠ requester) and amount limits', async () => {
    const player = uid();
    await call(h, 'GET', '/v1/me', { token: await token(h, player) });
    expect(
      (
        await act({
          action: 'coin_compensation',
          targetId: player,
          reason: 'outage comp',
          params: { amount: 100 },
          requestedBy: uid(),
        })
      ).body.error?.code,
    ).toBe('FORBIDDEN');
    expect(
      (
        await act({
          action: 'coin_compensation',
          targetId: player,
          reason: 'outage comp',
          params: { amount: 999999 },
          requestedBy: support,
        })
      ).body.error?.code,
    ).toBe('VALIDATION_FAILED');
    expect(
      (await act({ action: 'ban', targetId: player, reason: 'cheating', params: { days: 3 }, requestedBy: support }))
        .body.error?.code,
    ).toBe('FORBIDDEN');

    const req = await act({
      action: 'coin_compensation',
      targetId: player,
      reason: 'outage comp',
      params: { amount: 100 },
      requestedBy: ops1,
    });
    expect(req.body.data.status).toBe('PENDING');
    const id = req.body.data.requestId;
    const self = await signedCall(
      h,
      'POST',
      `/internal/admin/actions/${id}/decisions`,
      { approver: ops1, decision: 'APPROVE' },
      SECRETS.publishSigning,
    );
    expect(self.body.error?.code).toBe('FORBIDDEN');
    const bySupport = await signedCall(
      h,
      'POST',
      `/internal/admin/actions/${id}/decisions`,
      { approver: support, decision: 'APPROVE' },
      SECRETS.publishSigning,
    );
    expect(bySupport.body.error?.code).toBe('FORBIDDEN');
    const ok = await signedCall(
      h,
      'POST',
      `/internal/admin/actions/${id}/decisions`,
      { approver: ops2, decision: 'APPROVE' },
      SECRETS.publishSigning,
    );
    expect(ok.body.data.status).toBe('EXECUTED');
    const me = await call(h, 'GET', '/v1/me', { token: await token(h, player) });
    expect(me.body.data.wallet.coins).toBe(100);
    const audit = await h.admin`SELECT action FROM ops.audit_log WHERE request_id = ${id} ORDER BY id`;
    expect(audit.map((a) => a.action)).toEqual([
      'request:coin_compensation',
      'approve:coin_compensation',
      'execute:coin_compensation',
    ]);
  });

  it('small credit compensation executes immediately; kill switch disables ranked', async () => {
    const player = uid();
    await call(h, 'GET', '/v1/me', { token: await token(h, player) });
    const c = await act({
      action: 'credit_compensation',
      targetId: player,
      reason: 'support ticket',
      params: { amount: 2 },
      requestedBy: support,
    });
    expect(c.body.data.status).toBe('EXECUTED');
    const credits = await call(h, 'GET', '/v1/credits', { token: await token(h, player) });
    expect(credits.body.data.reserve).toBe(2);

    const f = await act({
      action: 'set_flag',
      targetId: 'ranked',
      reason: 'incident drill',
      params: { enabled: false, ttlMinutes: 30 },
      requestedBy: ops1,
    });
    expect(f.body.data.status).toBe('EXECUTED');
    const q = await call(h, 'POST', '/v1/matchmaking/tickets', {
      token: await token(h, player),
      body: { answerMode: 'MULTIPLE_CHOICE' },
    });
    expect(q.body.error?.code).toBe('MODE_DISABLED');
  });

  it('a banned player can read but not play', async () => {
    const player = uid();
    const tok = await token(h, player);
    await call(h, 'GET', '/v1/me', { token: tok });
    const b = await act({
      action: 'ban',
      targetId: player,
      reason: 'cheating evidence',
      params: { days: 3 },
      requestedBy: ops1,
    });
    await signedCall(
      h,
      'POST',
      `/internal/admin/actions/${b.body.data.requestId}/decisions`,
      { approver: owner, decision: 'APPROVE' },
      SECRETS.publishSigning,
    );
    expect((await call(h, 'GET', '/v1/me', { token: tok })).status).toBe(200);
    const q = await call(h, 'POST', '/v1/solo/entry-quotes', {
      token: tok,
      body: { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' },
    });
    expect(q.body.error?.code).toBe('BANNED');
  });
});

describe('ops projection (config.ops)', () => {
  it('feeds the CMS with cursor paging and tombstones on account deletion', async () => {
    const player = uid();
    const tok = await token(h, player);
    await call(h, 'GET', '/v1/me', { token: tok });
    await call(h, 'POST', '/v1/me/nickname', { token: tok, idem: idemKey(), body: { nickname: '測試玩家' } });
    const del = await call(h, 'POST', '/v1/me/delete', { token: tok, body: { confirm: 'DELETE' } });
    expect(del.status, JSON.stringify(del.body.error)).toBe(200);
    const p1 = await signedCall(
      h,
      'GET',
      '/internal/ops/projection?after=0&limit=1',
      undefined,
      SECRETS.publishSigning,
    );
    expect(p1.status, JSON.stringify(p1.body.error)).toBe(200);
    expect(p1.body.data.rows).toHaveLength(1);
    const all = await signedCall(h, 'GET', `/internal/ops/projection?after=0`, undefined, SECRETS.publishSigning);
    const mine = all.body.data.rows.filter((r: any) => r.entity_id === player);
    expect(mine.map((r: any) => r.op)).toEqual(['UPSERT', 'TOMBSTONE']);
    expect(JSON.stringify(all.body.data.rows)).not.toMatch(/@/); // no emails in the feed
    // deleted accounts can no longer authenticate into the game API
    expect((await call(h, 'GET', '/v1/me', { token: tok })).status).toBe(401);
  });
});

it('erases deleted player exposure and refuses delayed bitmap writes without touching another player', async () => {
  const players = [uid(), uid()];
  const family = uid();
  const cfg = { ...DEFAULT_CONFIG, flags: { ...DEFAULT_CONFIG.flags, longTermExposure: true } };
  for (const player of players) {
    await call(h, 'GET', '/v1/me', { token: await token(h, player) });
    await h.admin`INSERT INTO game.question_exposures
      (user_id, context_id, question_index, question_id, fact_family_id, answer_mode, difficulty)
      VALUES (${player}, ${uid()}, 0, ${uid()}, ${family}, 'MULTIPLE_CHOICE', 'EASY')`;
    await h.api.begin((tx) => recordFactExposuresTx(tx, cfg, [{ user_id: player, fact_family_id: family }]));
  }
  const [deleted, active] = players as [string, string];
  expect(await h.admin`SELECT user_id FROM game.player_long_term_exposures WHERE user_id = ${deleted}`).toHaveLength(1);
  await h.api.begin((tx) => requestDeletion(tx, deleted, h.clock.now()));
  expect((await processDeletions(h.api, h.clock.now() + ACCOUNT_RESTORE_MS)).completed).toBeGreaterThan(0);
  expect(await h.admin`SELECT user_id FROM game.question_exposures WHERE user_id = ANY(${players}::uuid[])`).toEqual([
    { user_id: active },
  ]);
  await h.api.begin((tx) => recordFactExposuresTx(tx, cfg, [{ user_id: deleted, fact_family_id: uid() }]));
  expect(
    await h.admin`SELECT user_id FROM game.player_long_term_exposures WHERE user_id = ANY(${players}::uuid[])`,
  ).toEqual([{ user_id: active }]);
});

describe('database least privilege', () => {
  it('anon/authenticated cannot read game data; ka_api cannot rewrite ledgers or audit', async () => {
    await expect(
      h.admin.begin(async (tx) => {
        await tx`SET LOCAL ROLE anon`;
        await tx`SELECT * FROM economy.wallets`;
      }),
    ).rejects.toThrow(/permission denied/);
    await expect(
      h.admin.begin(async (tx) => {
        await tx`SET LOCAL ROLE authenticated`;
        await tx`SELECT * FROM game.profiles`;
      }),
    ).rejects.toThrow(/permission denied/);
    await expect(h.api`UPDATE economy.ledger SET delta = delta + 1`).rejects.toThrow(/permission denied/);
    await expect(h.api`DELETE FROM ops.audit_log`).rejects.toThrow(/permission denied/);
    await expect(h.api`INSERT INTO ops.staff (user_id, role) VALUES (${uid()}, 'OWNER')`).rejects.toThrow(
      /permission denied/,
    );
    await expect(h.api`CREATE TABLE game.x (id int)`).rejects.toThrow(/permission denied/);
  });

  it('every table in content/game/economy/ops/analytics has forced RLS, a policy and no anon/authenticated/PUBLIC grant', async () => {
    const tables = await h.admin<{ name: string; rls: boolean; forced: boolean; policies: number }[]>`
      SELECT n.nspname || '.' || c.relname AS name, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
        (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policies
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname IN ('content', 'game', 'economy', 'ops', 'analytics') AND c.relkind IN ('r', 'p') ORDER BY 1`;
    expect(tables.length).toBeGreaterThan(40);
    expect(tables.filter((t) => !t.rls || !t.forced || t.policies === 0).map((t) => t.name)).toEqual([]);
    const grants = await h.admin<{ name: string; grantee: string }[]>`
      SELECT table_schema || '.' || table_name AS name, grantee FROM information_schema.role_table_grants
      WHERE table_schema IN ('content', 'game', 'economy', 'ops', 'analytics') AND grantee IN ('anon', 'authenticated', 'PUBLIC')`;
    expect(grants).toEqual([]);
    // the tables 0018 fixed still work for the API role
    await h.api`SELECT count(*) FROM game.player_stats`;
    await h.api`SELECT count(*) FROM economy.early_refunds`;
    await h.api`SELECT count(*) FROM analytics.topic_runs`;
  });

  it('tokens with service_role or wrong role are rejected', async () => {
    const r = await call(h, 'GET', '/v1/me', { token: await token(h, uid(), { role: 'service_role' }) });
    expect(r.status).toBe(401);
  });
});

describe('rate limiting', () => {
  it('allows `limit` hits per window, then RATE_LIMITED with retryAfter; next window resets', async () => {
    const { rateLimit } = await import('../src/lib/ratelimit');
    const actor = uid();
    const t0 = 1_800_000_000_000; // aligned to a 60 s window
    for (let i = 0; i < 20; i++) await rateLimit(h.api, actor, 'room.join', 20, 60_000, t0 + i);
    await expect(rateLimit(h.api, actor, 'room.join', 20, 60_000, t0 + 500)).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      details: { retryAfterMs: 59_500 },
    });
    // other buckets and other users are independent
    await rateLimit(h.api, actor, 'report', 20, 60_000, t0 + 500);
    await rateLimit(h.api, uid(), 'room.join', 20, 60_000, t0 + 500);
    // a new window starts from zero
    await rateLimit(h.api, actor, 'room.join', 20, 60_000, t0 + 60_000);
  });
});

describe('request body size (B11)', () => {
  it('refuses an oversized player or webhook body before parsing it, and accepts a normal one', async () => {
    const tok = await token(h, uid());
    const big = { note: 'x'.repeat(20 * 1024) };
    const tooBig = await call(h, 'POST', '/v1/reports', { token: tok, body: big });
    expect(tooBig.status).toBe(400);
    expect(tooBig.body.error).toMatchObject({ code: 'VALIDATION_FAILED', details: { maxBytes: 16 * 1024 } });
    const hook = await h.app.request('/webhooks/apple', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ signedPayload: { pad: 'x'.repeat(70 * 1024) } }),
    });
    expect(hook.status).toBe(400);
    // an ordinary request on the same route still goes through to validation
    const normal = await call(h, 'PATCH', '/v1/me/settings', { token: tok, body: { textScale: 1.2 } });
    expect(normal.status).toBe(200);
  });
});
