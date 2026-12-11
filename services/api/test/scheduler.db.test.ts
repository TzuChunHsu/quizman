import { afterAll, beforeAll, expect, it } from 'vitest';
import { softReset } from '@ka/game-engine';
import { loadActiveConfig } from '../src/services/config-provider';
import {
  EXPOSURE_RETENTION_DAYS,
  PRUNE_BATCH,
  PRUNE_MAX_BATCHES,
  pruneEphemeral,
  rolloverSeason,
  runScheduled,
} from '../src/jobs/tasks';
import { publishSynthetic, setup, type Harness } from './helpers';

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
  await h.admin`
    INSERT INTO game.question_exposures (user_id, context_id, question_index, question_id, fact_family_id, answer_mode,
                                         difficulty, exposed_at)
    SELECT gen_random_uuid(), gen_random_uuid(), 0, gen_random_uuid(), gen_random_uuid(), 'MULTIPLE_CHOICE', 'EASY', ${new Date(
      now - (EXPOSURE_RETENTION_DAYS + 1) * DAY,
    )}
    FROM generate_series(1, 7000)`;
  const first = await pruneEphemeral(h.api, now);
  // one tick removes at most PRUNE_BATCH * PRUNE_MAX_BATCHES rows per table, never the whole backlog in one go
  expect(first.rateLimits).toBe(PRUNE_BATCH * PRUNE_MAX_BATCHES);
  expect(first.exposures).toBe(7000);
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
    SELECT answer_mode, user_id, rating FROM game.ratings WHERE season_id = ${season!.season_id} AND games > 0`;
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
  for (const step of ['sweepRuns', 'expire', 'season', 'deletions', 'prune'])
    expect(byName.get(step)?.last_status).toBe('OK');

  // a tick that has used up its budget postpones the remaining steps and says so
  let t = 0;
  const slow = await runScheduled(h.api, later + 60_000, log, { budgetMs: 10, clock: () => (t += 100) });
  expect(slow).toMatchObject({ sweepRuns: expect.anything(), prune: { skipped: 'budget' } });
  const [prune] = await h.admin<{ last_status: string }[]>`SELECT last_status FROM ops.job_runs WHERE name = 'prune'`;
  expect(prune!.last_status).toBe('SKIPPED');
  expect(logs.some((l) => l.msg === 'scheduled tick over budget')).toBe(true);
});

it('still runs every step before migration 0027 is applied', async () => {
  await h.admin`DROP TABLE ops.job_runs`;
  const res = await runScheduled(h.api, h.clock.now() + 600_000, log);
  expect(res).toHaveProperty('prune');
  expect(res).not.toHaveProperty('skipped');
  expect(logs.some((l) => l.msg.includes('apply migration 0027'))).toBe(true);
});
