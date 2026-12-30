import { afterAll, beforeAll, expect, it } from 'vitest';
import { softReset } from '@ka/game-engine';
import { DEFAULT_CONFIG, GameConfigSchema } from '@ka/shared';
import { loadActiveConfig } from '../src/services/config-provider';
import { recentExposure } from '../src/services/plans';
import { rateLimit } from '../src/lib/ratelimit';
import {
  EXPOSURE_KEEP_GLOBAL,
  EXPOSURE_KEEP_TOPIC,
  PRUNE_BATCH,
  PRUNE_MAX_BATCHES,
  pruneEphemeral,
  rolloverSeason,
  runScheduled,
} from '../src/jobs/tasks';
import { connect } from '@ka/db';
import { startWireProxy } from '../bench/wire-proxy';
import { ADMIN_URL, publishSynthetic, setup, type Harness } from './helpers';

const DAY = 86_400_000;
let h: Harness;
const logs: { level: string; msg: string }[] = [];
const log = (level: 'info' | 'warn' | 'error', msg: string) => void logs.push({ level, msg });

beforeAll(async () => {
  h = await setup('scheduler');
  await publishSynthetic(h, { releaseId: 'sched-1', seq: 1 });
});
afterAll(async () => h?.close());

it('drains a cleanup backlog in bounded batches and keeps rows that are still live', async () => {
  const now = h.clock.now();
  const old = new Date(now - 2 * DAY);
  const fresh = new Date(now);
  const backlog = PRUNE_BATCH * PRUNE_MAX_BATCHES + 1234;
  await h.admin`
    INSERT INTO ops.rate_limits (actor, bucket, window_start, hits)
    SELECT 'u' || g, 'answer', ${old}, 1 FROM generate_series(1, ${backlog}) g`;
  await h.admin`INSERT INTO ops.rate_limits (actor, bucket, window_start, hits) VALUES ('live', 'answer', ${fresh}, 1)`;
  const first = await pruneEphemeral(h.api, now);
  // one tick removes at most PRUNE_BATCH * PRUNE_MAX_BATCHES rows per table, never the whole backlog in one go
  expect(first.rateLimits).toBe(PRUNE_BATCH * PRUNE_MAX_BATCHES);
  const second = await pruneEphemeral(h.api, now);
  expect(second.rateLimits).toBe(1234);
  const [left] = await h.admin<{ n: number }[]>`SELECT count(*)::int AS n FROM ops.rate_limits`;
  expect(left!.n).toBe(1);
});

it('carries every rated player into the next season with the soft reset, in one transaction', async () => {
  const created = await rolloverSeason(h.api, h.clock.now());
  expect(created.action).toBe('created');
  const [season] = await h.admin<
    { season_id: string; ends_at: Date }[]
  >`SELECT season_id, ends_at FROM game.seasons WHERE status = 'ACTIVE'`;
  const players = 12_345;
  await h.admin`
    INSERT INTO game.profiles (user_id, nickname, public_alias)
    SELECT ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'p' || g, 'a' || g FROM generate_series(1, ${players}) g`;
  await h.admin`
    INSERT INTO game.ratings (season_id, answer_mode, user_id, rating, games)
    SELECT ${season!.season_id}, m, ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid,
           600 + (g * 37) % 1800, CASE WHEN g % 10 = 0 THEN 0 ELSE 3 END
    FROM generate_series(1, ${players}) g, unnest(ARRAY['MULTIPLE_CHOICE', 'TEXT_ENTRY']) m`;
  h.clock.t = season!.ends_at.getTime() + 60_000;
  const rolled = await rolloverSeason(h.api, h.clock.now());
  expect(rolled.action).toBe('rolled');
  const { seasonId, carried } = rolled as { seasonId: string; carried: number };
  const expected = await h.admin<{ answer_mode: string; user_id: string; rating: number }[]>`
    SELECT answer_mode, user_id, rating FROM game.ratings WHERE season_id = ${season!.season_id} AND (games > 0 OR rating <> 1000)`;
  expect(carried).toBe(expected.length);
  const { config } = await loadActiveConfig(h.api, h.clock.now());
  const next = new Map(
    (
      await h.admin<{ answer_mode: string; user_id: string; rating: number }[]>`
        SELECT answer_mode, user_id, rating FROM game.ratings WHERE season_id = ${seasonId}`
    ).map((r) => [`${r.answer_mode}/${r.user_id}`, r.rating]),
  );
  expect(next.size).toBe(expected.length);
  for (const r of expected) expect(next.get(`${r.answer_mode}/${r.user_id}`)).toBe(softReset(config.rating, r.rating));
  // a second tick in the same season changes nothing
  expect((await rolloverSeason(h.api, h.clock.now())).action).toBe('none');
});

it('never stacks ticks, records each step, and skips steps past the budget', async () => {
  const now = h.clock.now();
  // another tick holds the lease: this one does nothing
  await h.admin`INSERT INTO ops.job_runs (name, lease_until, lease_holder) VALUES ('scheduler', ${new Date(now + 60_000)},
    gen_random_uuid()) ON CONFLICT (name) DO UPDATE SET lease_until = EXCLUDED.lease_until, lease_holder = EXCLUDED.lease_holder`;
  expect(await runScheduled(h.api, now, log)).toEqual({ skipped: 'lease_busy' });
  expect(logs.some((l) => l.level === 'warn' && l.msg.includes('lease'))).toBe(true);

  // the lease ran out (crashed tick): the next tick takes it, runs, records and frees it
  const later = now + 120_000;
  const res = await runScheduled(h.api, later, log);
  expect(res).toHaveProperty('prune');
  const rows = await h.admin<{ name: string; last_status: string; lease_until: Date | null }[]>`
    SELECT name, last_status, lease_until FROM ops.job_runs ORDER BY name`;
  const byName = new Map(rows.map((r) => [r.name, r]));
  expect(byName.get('scheduler')).toMatchObject({ last_status: 'OK', lease_until: null });
  for (const step of ['prune', 'runPurge', 'lifecycle', 'analytics']) expect(byName.get(step)?.last_status).toBe('OK');
  // nothing waits for these, so they did not run at all
  for (const step of ['sweepRuns', 'expire', 'season', 'deletions']) expect(byName.has(step)).toBe(false);

  // a tick that has used up its budget postpones the remaining steps and says so
  let t = 0;
  const slow = await runScheduled(h.api, later + 31 * 60_000, log, { budgetMs: 150, clock: () => (t += 100) });
  expect(slow).toMatchObject({ prune: expect.anything(), runPurge: { skipped: 'budget' } });
  const [prune] = await h.admin<
    { last_status: string }[]
  >`SELECT last_status FROM ops.job_runs WHERE name = 'runPurge'`;
  expect(prune!.last_status).toBe('SKIPPED');
  expect(logs.some((l) => l.msg === 'scheduled tick over budget')).toBe(true);
});

it('does almost nothing in a minute without work, and each step in its own time', async () => {
  const url = new URL(ADMIN_URL);
  const proxy = await startWireProxy({ targetHost: url.hostname, targetPort: Number(url.port || 5432) });
  const [{ db } = { db: '' }] = await h.admin<{ db: string }[]>`SELECT current_database() AS db`;
  url.hostname = '127.0.0.1';
  url.port = String(proxy.port);
  url.pathname = `/${db}`;
  const sql = connect({ url: url.toString() });
  const start = h.clock.now() + 3 * 3_600_000;
  const tick = async (minute: number) => {
    proxy.reset();
    const ran = Object.keys(await runScheduled(sql, start + minute * 60_000, log));
    return { ran, statements: proxy.snapshot().statements };
  };
  try {
    expect((await tick(0)).ran).toEqual(expect.arrayContaining(['prune', 'historyPurge', 'activity', 'ledgerPurge']));
    // the lease, the plan and the record
    expect(await tick(1)).toEqual({ ran: [], statements: 3 });
    expect((await tick(5)).ran).toEqual(['referral', 'analytics']);
    expect((await tick(10)).ran).toEqual(['prune', 'runPurge', 'historyPurge', 'referral', 'analytics']);
    // a room that ran out is closed in the very next minute
    await h.admin`
      INSERT INTO game.rooms (room_id, code, host_user_id, answer_mode, settings, status, release_id, config_hash, invite_hash, invite_expires_at, expires_at)
      SELECT gen_random_uuid(), 'SCHEDX', user_id, 'MULTIPLE_CHOICE', '{}', 'OPEN', 'sched-1', 'x', 'x', ${new Date(start + 10.5 * 60_000)}, ${new Date(start + 10.5 * 60_000)}
      FROM game.profiles LIMIT 1`;
    expect((await tick(11)).ran).toEqual(['expire']);
    expect((await tick(12)).ran).toEqual([]);
    // a step that failed is tried again at once, also when its work is gone by then
    await h.admin`UPDATE ops.job_runs SET last_status = 'ERROR', consecutive_failures = 1 WHERE name = 'expire'`;
    expect((await tick(13)).ran).toEqual(['expire']);
    expect(await h.admin`SELECT consecutive_failures FROM ops.job_runs WHERE name = 'expire'`).toEqual([
      { consecutive_failures: 0 },
    ]);
  } finally {
    await sql.end();
    await proxy.close();
  }
});

it('drains saved deletion notices through the injected transport and retains non-ACKs', async () => {
  const now = h.clock.now() + 180_000;
  const stamp = new Date(now);
  const user = '00000000-0000-4000-8000-900000000001';
  const lock = '00000000-0000-4000-8000-900000000002';
  const room = '00000000-0000-4000-8000-900000000003';
  await h.admin`INSERT INTO ops.account_deletion_realtime_outbox
    (user_id, lock_id, target_kind, target_ref, queued_at, retry_at)
    VALUES (${user}, ${lock}, 'QUEUE', 'TEXT_ENTRY', ${stamp}, ${stamp}),
           (${user}, ${lock}, 'ROOM', ${room}, ${stamp}, ${stamp})`;
  const result = await runScheduled(h.api, now, log, {
    revokeRealtimeAccount: async (notice) => ({
      ...notice,
      status: notice.kind === 'QUEUE' ? 'REVOKED' : 'OLDER_WORKER',
    }),
  });
  expect(result).toHaveProperty('realtimeDeletions', { claimed: 2, acknowledged: 1 });
  expect(
    await h.admin`SELECT target_kind, attempts FROM ops.account_deletion_realtime_outbox WHERE user_id = ${user}`,
  ).toEqual([{ target_kind: 'ROOM', attempts: 1 }]);
});

const exposureRows = (user: string, rows: { at: number; topic?: string }[]) =>
  rows.map((r, i) => ({
    user_id: user,
    context_id: crypto.randomUUID(),
    question_index: i,
    question_id: crypto.randomUUID(),
    fact_family_id: crypto.randomUUID(),
    topic_id: r.topic ?? null,
    answer_mode: 'MULTIPLE_CHOICE',
    difficulty: 'EASY',
    exposed_at: new Date(r.at),
  }));

it('keeps a fixed count of exposures per player and per topic cell, whatever their age, never past 90 days', async () => {
  const now = h.clock.now();
  const { config } = await loadActiveConfig(h.api, now);
  expect(config.pool.recentGlobal).toBe(50);
  expect(config.pool.recentPerTopic).toBe(30);
  const HOUR = 3_600_000;
  const topic = crypto.randomUUID();
  const [a, b, c, d, e] = [1, 2, 3, 4, 5].map(() => crypto.randomUUID()) as [string, string, string, string, string];
  const rows = [
    // a: 250 rows inside one day: the newest 200 stay, 50 go even though they are recent (fixed count, not age)
    ...exposureRows(
      a,
      Array.from({ length: 250 }, (_, i) => ({ at: now - i * 60_000 })),
    ),
    // b: 210 untopiced rows (newest 200 kept) and 120 older rows of one topic cell (newest 100 kept)
    ...exposureRows(b, [
      ...Array.from({ length: 210 }, (_, i) => ({ at: now - i * HOUR })),
      ...Array.from({ length: 120 }, (_, i) => ({ at: now - 20 * DAY - i * 60_000, topic })),
    ]),
    // c: a player who stopped 60 days ago with 5 rows: all of them are still read, all kept
    ...exposureRows(
      c,
      Array.from({ length: 5 }, (_, i) => ({ at: now - 60 * DAY - i * 60_000 })),
    ),
    // e: a player who stopped 100 days ago: past 90 days, so removed exactly as the old flat rule did
    ...exposureRows(
      e,
      Array.from({ length: 5 }, (_, i) => ({ at: now - 100 * DAY - i * 60_000 })),
    ),
    // d: 70 rows: under every bound, kept
    ...exposureRows(
      d,
      Array.from({ length: 70 }, (_, i) => ({ at: now - i * HOUR })),
    ),
  ];
  await h.admin`INSERT INTO game.question_exposures ${h.admin(rows)}`;
  const scope = { topicId: topic, answerMode: 'MULTIPLE_CHOICE' as const, difficulty: 'EASY' as const };
  // equivalence for the config in force AND for the largest config the schema allows (an Owner may raise it later)
  const widest = {
    ...config,
    pool: { ...config.pool, recentGlobal: EXPOSURE_KEEP_GLOBAL, recentPerTopic: EXPOSURE_KEEP_TOPIC },
  };
  const before = await recentExposure(h.api, config, [a, b, c, d], scope);
  const beforeWide = await recentExposure(h.api, widest, [a, b, c, d], scope);
  const res = await pruneEphemeral(h.api, now);
  // a: 50; b: 10 untopiced + 20 topic rows (the topic rows are also past b's newest 200); e: 5 past 90 days
  expect(res.exposures).toBe(50 + 10 + 20 + 5);
  const after = await recentExposure(h.api, config, [a, b, c, d], scope);
  const afterWide = await recentExposure(h.api, widest, [a, b, c, d], scope);
  expect([...after.entries()].sort()).toEqual([...before.entries()].sort());
  expect([...afterWide.entries()].sort()).toEqual([...beforeWide.entries()].sort());
  const counts = await h.admin<{ user_id: string; n: number }[]>`
    SELECT user_id::text, count(*)::int AS n FROM game.question_exposures WHERE user_id IN ${h.admin([a, b, c, d, e])}
    GROUP BY user_id`;
  const n = Object.fromEntries(counts.map((r) => [r.user_id, r.n]));
  expect(n).toEqual({ [a]: 200, [b]: 300, [c]: 5, [d]: 70 });
  // a second pass finds nothing more to remove
  expect((await pruneEphemeral(h.api, now)).exposures).toBe(0);
});

it('rejects a config that reads more exposure rows than the prune keeps', () => {
  const ok = GameConfigSchema.shape.pool.safeParse({
    ...DEFAULT_CONFIG.pool,
    recentGlobal: EXPOSURE_KEEP_GLOBAL,
    recentPerTopic: EXPOSURE_KEEP_TOPIC,
  });
  expect(ok.success).toBe(true);
  expect(
    GameConfigSchema.shape.pool.safeParse({ ...DEFAULT_CONFIG.pool, recentGlobal: EXPOSURE_KEEP_GLOBAL + 1 }).success,
  ).toBe(false);
  expect(
    GameConfigSchema.shape.pool.safeParse({ ...DEFAULT_CONFIG.pool, recentPerTopic: EXPOSURE_KEEP_TOPIC + 1 }).success,
  ).toBe(false);
});

it('walks players a page at a time and remembers where it stopped', async () => {
  const now = h.clock.now();
  await h.admin`DELETE FROM game.question_exposures`;
  await h.admin`DELETE FROM ops.job_cursors`;
  const users = Array.from({ length: 5 }, () => crypto.randomUUID()).sort();
  // each player has one row more than the fixed count, so exactly one (the oldest) can go
  const rows = users.flatMap((u) =>
    exposureRows(
      u,
      Array.from({ length: EXPOSURE_KEEP_GLOBAL + 1 }, (_, i) => ({ at: now - i * 60_000 })),
    ),
  );
  await h.admin`INSERT INTO game.question_exposures ${h.admin(rows)}`;
  const { pruneExposures } = await import('../src/jobs/tasks');
  const first = await pruneExposures(h.api, now, { pageUsers: 2, maxPages: 1 });
  expect(first).toEqual({ removed: 2, pages: 1 });
  const [cur] = await h.admin<
    { position: string }[]
  >`SELECT position FROM ops.job_cursors WHERE name = 'prune.exposures'`;
  expect(cur!.position).toBe(users[1]);
  expect((await pruneExposures(h.api, now, { pageUsers: 2, maxPages: 1 })).removed).toBe(2);
  // the last page is short: it removes the fifth player's row and wraps to the start
  expect((await pruneExposures(h.api, now, { pageUsers: 2, maxPages: 1 })).removed).toBe(1);
  const [wrapped] = await h.admin<
    { position: string }[]
  >`SELECT position FROM ops.job_cursors WHERE name = 'prune.exposures'`;
  expect(wrapped!.position).toBe('00000000-0000-0000-0000-000000000000');
  const [left] = await h.admin<{ n: number }[]>`SELECT count(*)::int AS n FROM game.question_exposures`;
  expect(left!.n).toBe(5 * EXPOSURE_KEEP_GLOBAL);
});

it('counts answer, room ticket and queue limits in the crash-safe-optional table, everything else in the logged one', async () => {
  const now = h.clock.now();
  await rateLimit(h.api, 'user:x', 'answer', 120, 60_000, now);
  await rateLimit(h.api, 'user:x', 'room.ticket', 30, 60_000, now);
  await rateLimit(h.api, 'user:x', 'queue', 30, 600_000, now);
  await rateLimit(h.api, 'user:x', 'nickname', 10, 3_600_000, now);
  await rateLimit(h.api, 'user:x', 'room.join', 20, 60_000, now);
  await rateLimit(h.api, 'ip:x', 'guest.run', 20, 3_600_000, now);
  const eph = await h.admin<{ bucket: string }[]>`
    SELECT bucket FROM ops.rate_limits_ephemeral WHERE actor = 'user:x' ORDER BY bucket`;
  expect(eph.map((r) => r.bucket)).toEqual(['answer', 'queue', 'room.ticket']);
  const logged = await h.admin<{ bucket: string }[]>`
    SELECT bucket FROM ops.rate_limits WHERE actor IN ('user:x', 'ip:x') ORDER BY bucket`;
  expect(logged.map((r) => r.bucket)).toEqual(['guest.run', 'nickname', 'room.join']);
  // the limit still holds in the ephemeral table
  for (let i = 1; i < 30; i++) await rateLimit(h.api, 'user:y', 'room.ticket', 30, 60_000, now);
  await rateLimit(h.api, 'user:y', 'room.ticket', 30, 60_000, now);
  await expect(rateLimit(h.api, 'user:y', 'room.ticket', 30, 60_000, now)).rejects.toMatchObject({
    code: 'RATE_LIMITED',
  });
  // dead ephemeral windows go after an hour
  await h.admin`INSERT INTO ops.rate_limits_ephemeral VALUES ('user:z', 'answer', ${new Date(now - 2 * 3_600_000)}, 3)`;
  expect((await pruneEphemeral(h.api, now)).ephemeralLimits).toBe(1);
});
