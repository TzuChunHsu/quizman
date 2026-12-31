/**
 * Active players (takeover spec §7, migration 0051) against real PostgreSQL: who counts on a Taipei day (solo runs of
 * any mode, matches, Category Survival), the guest share, idempotent refolds, when DAU / WAU / MAU become exact, a
 * gap longer than the sources are kept, retention of player rows, account deletion, and the internal route that
 * carries aggregates only.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dayKey } from '@ka/shared';
import {
  ACTIVITY_BACKFILL_DAYS,
  ACTIVITY_PLAYER_RETENTION_DAYS,
  activitySeries,
  runActivityJob,
} from '../src/services/activity';
import { ACCOUNT_RESTORE_MS } from '../src/services/profiles';
import { processDeletions } from '../src/jobs/tasks';
import { publishSynthetic, SECRETS, setup, signedCall, type Harness } from './helpers';

const DAY = 86_400_000;
// 2027-01-05 12:00 Taipei
const T0 = Date.parse('2027-01-05T04:00:00.000Z');
let h: Harness;
let release: string;

beforeAll(async () => {
  h = await setup('activity', { start: T0 });
  release = (await publishSynthetic(h, { releaseId: 'activity-1', seq: 1 })).manifest.releaseId;
});
afterAll(async () => h?.close());

async function player(guest = false) {
  const user = randomUUID();
  await h.admin`INSERT INTO game.profiles (user_id, nickname, public_alias, is_guest)
                VALUES (${user}, 'p', ${`a${user.slice(0, 8)}`}, ${guest})`;
  return user;
}
async function run(user: string, at: number) {
  await h.admin`
    INSERT INTO game.solo_runs (run_id, user_id, mode, answer_mode, release_id, config_hash, ruleset, state, engine_state,
                                started_at)
    VALUES (${randomUUID()}, ${user}, 'CLASSIC', 'MULTIPLE_CHOICE', ${release}, 'test', 'test', 'CANCELLED', '{}'::jsonb,
            ${new Date(at)})`;
}
async function match(users: string[], at: number) {
  const id = randomUUID();
  await h.admin`
    INSERT INTO game.matches (match_id, kind, answer_mode, ruleset_hash, status, question_count, ended_at, summary_hash)
    VALUES (${id}, 'ROOM', 'MULTIPLE_CHOICE', 'test', 'COMPLETED', 5, ${new Date(at)}, 'test')`;
  for (const [i, u] of users.entries())
    await h.admin`
      INSERT INTO game.match_players (match_id, user_id, total, correct, rank, abandoned, valid_for_reward)
      VALUES (${id}, ${u}, 100, 3, ${i + 1}, false, true)`;
}
async function survival(user: string, at: number) {
  await h.admin`
    INSERT INTO game.cs_match_history (user_id, match_id, ended_at, rank, player_count, accepted, won, abandoned)
    VALUES (${user}, ${randomUUID()}, ${new Date(at)}, 1, 3, 4, true, false)`;
}
const row = async (day: string) => (await activitySeries(h.admin, 400)).find((r) => r.day === day);
const job = (at: number) => runActivityJob(h.deps.sql, at);

describe('active players', () => {
  it('counts players of every mode once per Taipei day, with the guest share', async () => {
    const [a, b, c, d, g] = [await player(), await player(), await player(), await player(), await player(true)];
    const today = dayKey(T0);
    await run(a, T0 - 3600_000);
    await run(a, T0 - 1800_000); // twice the same day: once
    await match([a, b], T0 - 600_000);
    await survival(c, T0 - 300_000);
    await run(g, T0 - 60_000);
    // 23:59 Taipei yesterday and 00:01 today: the day boundary is Taipei midnight
    await run(d, Date.parse(`${today}T00:00:00+08:00`) - 60_000);
    // a run older than the backfill horizon is not counted
    await run(b, T0 - (ACTIVITY_BACKFILL_DAYS + 2) * DAY);

    const res = await job(T0);
    expect(res).toMatchObject({ applied: true, days: ACTIVITY_BACKFILL_DAYS + 1 });
    const t = await row(today);
    expect(t).toMatchObject({ dau: 4, dauGuests: 1, wau: 5, mau: 5, mauGuests: 1 });
    // the backfill covers exactly one week, so WAU is exact from the first run and MAU is not
    expect(t).toMatchObject({ dauExact: true, wauExact: true, mauExact: false });
    expect((await row(dayKey(T0 - DAY)))!.dau).toBe(1);
    // aggregates never carry a player id
    expect(JSON.stringify(await activitySeries(h.admin))).not.toContain(a);
  });

  it('a refold adds nothing and gives the same figures', async () => {
    const before = await row(dayKey(T0));
    const again = await job(T0 + 5 * 60_000);
    expect(again).toMatchObject({ applied: true, added: 0, days: 2 });
    expect(await row(dayKey(T0))).toEqual(before);
  });

  it('WAU and MAU become exact once their whole window is tracked', async () => {
    const regular = await player();
    let at = T0;
    for (let i = 1; i <= 30; i++) {
      at = T0 + i * DAY;
      await run(regular, at - 3600_000);
      await job(at);
    }
    const tracked = dayKey(T0 - ACTIVITY_BACKFILL_DAYS * DAY);
    const firstWeek = await row(dayKey(Date.parse(`${tracked}T12:00:00+08:00`) + 6 * DAY));
    expect(firstWeek).toMatchObject({ wauExact: true, mauExact: false, trackedFrom: tracked });
    const firstMonth = await row(dayKey(Date.parse(`${tracked}T12:00:00+08:00`) + 29 * DAY));
    expect(firstMonth).toMatchObject({ mauExact: true });
    const last = await row(dayKey(at));
    expect(last).toMatchObject({ dau: 1, mauExact: true });
    // the regular player was active on 30 days and is still one player in the month
    expect(last!.mau).toBe(1);
    h.clock.t = at;
  });

  it('player rows are deleted after the retention, aggregates stay', async () => {
    const at = h.clock.t;
    const old = await h.admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM analytics.player_activity_days
      WHERE day < ${dayKey(at - ACTIVITY_PLAYER_RETENTION_DAYS * DAY)}::date`;
    expect(old[0]!.n).toBe(0);
    expect(await row(dayKey(T0))).toBeDefined();
  });

  it('a gap longer than the sources are kept restarts tracking, so no window across it is exact', async () => {
    const at = h.clock.t + 12 * DAY;
    const p = await player();
    await run(p, at - 3600_000);
    const res = await job(at);
    const horizon = dayKey(at - ACTIVITY_BACKFILL_DAYS * DAY);
    expect(res).toMatchObject({ applied: true, trackedFrom: horizon });
    expect(await row(dayKey(at))).toMatchObject({ dau: 1, dauExact: true, wauExact: true, mauExact: false });
    // the day before the horizon lies in the gap: its week is not exact
    const inGap = dayKey(at - (ACTIVITY_BACKFILL_DAYS + 1) * DAY);
    expect(await row(inGap)).toBeUndefined();
    h.clock.t = at;
  });

  it('the cleanup of a deleted account removes the player rows', async () => {
    const p = await player();
    await run(p, h.clock.t - 60_000);
    await job(h.clock.t);
    await h.admin`UPDATE game.profiles SET deleted_at = ${new Date(h.clock.t - ACCOUNT_RESTORE_MS)} WHERE user_id = ${p}`;
    await h.admin`INSERT INTO ops.account_deletion_jobs (user_id, status) VALUES (${p}, 'PENDING')`;
    await processDeletions(h.deps.sql, h.clock.t);
    const left = await h.admin`SELECT 1 FROM analytics.player_activity_days WHERE user_id = ${p}`;
    expect(left.length).toBe(0);
  });

  it('the internal route returns aggregates only, behind the signature', async () => {
    const r = await signedCall(h, 'GET', '/internal/analytics/activity?days=7', undefined, SECRETS.publishSigning);
    expect(r.status).toBe(200);
    expect(r.body.data.rows.length).toBeGreaterThan(0);
    expect(Object.keys(r.body.data.rows[0]).sort()).toEqual(
      ['dau', 'dauExact', 'dauGuests', 'day', 'mau', 'mauExact', 'mauGuests', 'trackedFrom', 'wau', 'wauExact'].sort(),
    );
    const unsigned = await h.app.request('/internal/analytics/activity');
    expect(unsigned.status).toBe(401);
  });
});
