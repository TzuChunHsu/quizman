/**
 * V8 §4 operations dashboards (docs/DASHBOARDS.md) against real PostgreSQL: the economy fold adds every ledger row
 * exactly once (batches, the settle cut, re-runs), the figures come from the game tables with an honest status, the
 * runtime role can do all of it, and the signed internal route carries aggregates only.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dayKey } from '@ka/shared';
import {
  dashboardFigures,
  ECONOMY_FOLD_BATCH,
  ECONOMY_SETTLE_MS,
  economySeries,
  runEconomyFoldJob,
} from '../src/services/dashboards';
import { publishSynthetic, SECRETS, setup, signedCall, type Harness } from './helpers';

const MIN = 60_000;
const DAY = 86_400_000;
// 2027-03-10 12:00 Taipei
const T0 = Date.parse('2027-03-10T04:00:00.000Z');
let h: Harness;
let release: string;

beforeAll(async () => {
  h = await setup('dashboards', { start: T0 });
  release = (await publishSynthetic(h, { releaseId: 'dash-1', seq: 1 })).manifest.releaseId;
});
afterAll(async () => h?.close());

async function player(opts: { guest?: boolean; at?: number } = {}) {
  const user = randomUUID();
  await h.admin`INSERT INTO game.profiles (user_id, nickname, public_alias, is_guest, created_at)
                VALUES (${user}, 'p', ${`a${user.slice(0, 8)}`}, ${opts.guest ?? false}, ${new Date(opts.at ?? T0)})`;
  return user;
}
let seq = 0;
async function ledger(user: string, currency: 'coins' | 'gems', delta: number, source: string, at: number) {
  await h.admin`
    INSERT INTO economy.ledger (user_id, currency, delta, balance_after, source_type, source_id, transaction_group,
                                created_at)
    VALUES (${user}, ${currency}, ${delta}, 1000, ${source}, ${`s${++seq}`}, ${randomUUID()}, ${new Date(at)})`;
}
async function credit(user: string, free: number, reserve: number, source: string, at: number) {
  await h.admin`
    INSERT INTO economy.play_credit_ledger (user_id, source_type, source_id, free_delta, reserve_delta, free_after,
                                            reserve_after, config_version, transaction_group, created_at)
    VALUES (${user}, ${source}, ${`c${++seq}`}, ${free}, ${reserve}, 5, 0, 'test', ${randomUUID()}, ${new Date(at)})`;
}
async function run(user: string, mode: 'CLASSIC' | 'TOPIC', state: string, at: number) {
  await h.admin`
    INSERT INTO game.solo_runs (run_id, user_id, mode, answer_mode, topic_id, difficulty, release_id, config_hash, ruleset,
                                state, engine_state, started_at)
    VALUES (${randomUUID()}, ${user}, ${mode}, 'MULTIPLE_CHOICE', ${mode === 'TOPIC' ? randomUUID() : null},
            ${mode === 'TOPIC' ? 'EASY' : null}, ${release}, 'test', 'test', ${state}, '{}'::jsonb, ${new Date(at)})`;
}
async function match(kind: 'ROOM' | 'RANKED', status: string, at: number) {
  await h.admin`
    INSERT INTO game.matches (match_id, kind, answer_mode, ruleset_hash, status, question_count, ended_at, summary_hash)
    VALUES (${randomUUID()}, ${kind}, 'MULTIPLE_CHOICE', 'test', ${status}, 5, ${new Date(at)}, 'test')`;
}
const totals = async () =>
  Object.fromEntries(
    (await economySeries(h.admin, T0 + DAY, 30)).map((r) => [
      `${r.day}/${r.currency}/${r.sourceType}`,
      [r.credited, r.debited, r.entries],
    ]),
  );
const fig = async (at = T0) => {
  const f = await dashboardFigures(h.deps.sql, at, 'SINGLE_OWNER');
  return Object.fromEntries(f.kpis.map((k) => [k.id, k]));
};

describe('economy fold', () => {
  it('adds each ledger row once per Taipei day and source, and waits for rows to settle', async () => {
    const u = await player();
    const today = dayKey(T0);
    const yesterday = dayKey(T0 - DAY);
    await ledger(u, 'coins', 100, 'DAILY_REWARD', T0 - 2 * DAY);
    await ledger(u, 'coins', 50, 'DAILY_REWARD', T0 - DAY);
    await ledger(u, 'coins', -30, 'SHOP_PURCHASE', T0 - DAY);
    await ledger(u, 'gems', 20, 'MAIL_REWARD', T0 - DAY);
    await ledger(u, 'gems', -5, 'NICKNAME_CHANGE', T0 - 30 * MIN);
    // younger than the settle window at T0: not folded yet, and nothing after it in the same batch either
    await ledger(u, 'coins', 7, 'DAILY_REWARD', T0 - ECONOMY_SETTLE_MS / 2);
    await ledger(u, 'coins', 9, 'DAILY_REWARD', T0 - 20 * MIN);
    await credit(u, 3, 0, 'DAILY_SUPPLY', T0 - DAY);
    await credit(u, -1, -1, 'TOPIC_ENTRY', T0 - DAY);

    const first = await runEconomyFoldJob(h.deps.sql, T0);
    expect(first).toMatchObject({ applied: true, ledger: 5, credits: 2 });
    let t = await totals();
    expect(t[`${yesterday}/coins/DAILY_REWARD`]).toEqual([50, 0, 1]);
    expect(t[`${yesterday}/coins/SHOP_PURCHASE`]).toEqual([0, 30, 1]);
    expect(t[`${yesterday}/gems/MAIL_REWARD`]).toEqual([20, 0, 1]);
    expect(t[`${today}/gems/NICKNAME_CHANGE`]).toEqual([0, 5, 1]);
    expect(t[`${yesterday}/credits/DAILY_SUPPLY`]).toEqual([3, 0, 1]);
    expect(t[`${yesterday}/credits/TOPIC_ENTRY`]).toEqual([0, 2, 1]);
    expect(t[`${today}/coins/DAILY_REWARD`]).toBeUndefined();

    // a second run at the same moment changes nothing
    expect(await runEconomyFoldJob(h.deps.sql, T0)).toMatchObject({ ledger: 0, credits: 0 });
    expect(await totals()).toEqual(t);

    // once settled, the held rows (and the row after them) are added exactly once
    expect(await runEconomyFoldJob(h.deps.sql, T0 + ECONOMY_SETTLE_MS)).toMatchObject({ ledger: 2 });
    t = await totals();
    expect(t[`${today}/coins/DAILY_REWARD`]).toEqual([7 + 9, 0, 2]);
    expect(t[`${dayKey(T0 - 2 * DAY)}/coins/DAILY_REWARD`]).toEqual([100, 0, 1]);
    expect(await runEconomyFoldJob(h.deps.sql, T0 + 2 * ECONOMY_SETTLE_MS)).toMatchObject({ ledger: 0, credits: 0 });
    expect(await totals()).toEqual(t);
  });

  it('walks a backlog larger than one batch and matches the ledger exactly', async () => {
    const u = await player();
    const n = ECONOMY_FOLD_BATCH + 17;
    await h.admin`
      INSERT INTO economy.ledger (user_id, currency, delta, balance_after, source_type, source_id, transaction_group,
                                  created_at)
      SELECT ${u}, 'coins', 2, 1000, 'BULK_TEST', 'bulk' || g, gen_random_uuid(), ${new Date(T0 - 3 * DAY)}
      FROM generate_series(1, ${n}) g`;
    const r = await runEconomyFoldJob(h.deps.sql, T0 + DAY);
    expect(r.ledger).toBe(n);
    const [fold] = await h.admin<{ credited: string; entries: number }[]>`
      SELECT sum(credited)::text AS credited, sum(entries)::int AS entries FROM analytics.economy_daily
      WHERE currency IN ('coins', 'gems')`;
    const [src] = await h.admin<{ credited: string; entries: number }[]>`
      SELECT sum(greatest(delta, 0))::text AS credited, count(*)::int AS entries FROM economy.ledger
      WHERE created_at < ${new Date(T0 + DAY - ECONOMY_SETTLE_MS)}`;
    expect(fold).toEqual(src);
  });
});

describe('dashboard figures', () => {
  it('counts players, retention, gameplay, economy and health from the game tables', async () => {
    await player({ guest: true, at: T0 - 2 * 3600_000 });
    await player({ at: T0 - 10 * DAY });
    const a = await player({ at: T0 - 3 * DAY });
    await run(a, 'CLASSIC', 'FINISHED', T0 - DAY);
    await run(a, 'CLASSIC', 'CANCELLED', T0 - DAY);
    await run(a, 'TOPIC', 'FINISHED', T0 - 2 * DAY);
    await run(a, 'CLASSIC', 'FINISHED', T0 - 9 * DAY); // outside the 7-day window
    await match('RANKED', 'COMPLETED', T0 - DAY);
    await match('ROOM', 'COMPLETED', T0 - DAY);
    await match('ROOM', 'ABORTED', T0 - DAY);

    const k = await fig();
    const [profiles] = await h.admin<{ reg: number; guests: number }[]>`
      SELECT count(*) FILTER (WHERE NOT is_guest)::int AS reg, count(*) FILTER (WHERE is_guest)::int AS guests
      FROM game.profiles WHERE deleted_at IS NULL`;
    expect(k['players.registered']).toMatchObject({ value: profiles!.reg, status: 'EXACT' });
    expect(k['players.guests']).toMatchObject({ value: profiles!.guests, status: 'EXACT' });
    expect(k['players.new_today']!.value).toBeGreaterThanOrEqual(1);
    expect(k['players.new_7d']!.value).toBeLessThan(k['players.new_30d']!.value!);
    // the activity fold never ran here, so retention says it has no data rather than showing 0 %
    expect(k['players.retention_d1']).toMatchObject({ value: null, status: 'NO_DATA' });

    expect(k['gameplay.classic_runs_7d']).toMatchObject({ value: 2, status: 'EXACT' });
    expect(k['gameplay.classic_completion_7d']).toMatchObject({ value: 50, status: 'EXACT' });
    expect(k['gameplay.topic_runs_7d']).toMatchObject({ value: 1 });
    expect(k['gameplay.topic_completion_7d']).toMatchObject({ value: 100 });
    expect(k['gameplay.ranked_7d']).toMatchObject({ value: 1 });
    expect(k['gameplay.rooms_7d']).toMatchObject({ value: 1 });
    expect(k['gameplay.aborted_7d']).toMatchObject({ value: 1 });
    expect(k['gameplay.survival_7d']).toMatchObject({ value: 0, status: 'EXACT' });
    expect(k['gameplay.active_release']!.note).toContain(release);

    expect(k['economy.mail_claims_30d']).toBeDefined();
    expect(k['health.operating_mode']!.note).toContain('單人營運');
    expect(k['health.jobs_failing']).toMatchObject({ status: 'EXACT' });
    expect(k['health.deletions_pending']).toMatchObject({ value: 0, status: 'EXACT' });
    for (const x of Object.values(k)) {
      expect(['EXACT', 'LOWER_BOUND', 'NO_DATA']).toContain(x.status);
      if (x.status === 'NO_DATA') expect(x.note.length).toBeGreaterThan(0);
    }
  });

  it('retention is exact once the activity days cover the cohort', async () => {
    const day = dayKey(T0 - 5 * DAY);
    const back = await player({ at: Date.parse(`${day}T10:00:00+08:00`) });
    await player({ at: Date.parse(`${day}T11:00:00+08:00`) });
    await h.admin`INSERT INTO analytics.player_activity_days (day, user_id, guest)
                  VALUES ((${day}::date + 1), ${back}, false)`;
    await h.admin`INSERT INTO analytics.job_state (name, cursor_at, last_result)
                  VALUES ('player_activity', now(), ${h.admin.json({ trackedFrom: dayKey(T0 - 60 * DAY) })})
                  ON CONFLICT (name) DO UPDATE SET last_result = EXCLUDED.last_result`;
    const k = await fig();
    expect(k['players.retention_d1']!.status).toBe('EXACT');
    expect(k['players.retention_d1']!.value).toBeGreaterThan(0);
    expect(k['players.retention_d1']!.value).toBeLessThanOrEqual(100);
  });

  it('the internal route answers behind the signature with aggregates only', async () => {
    const r = await signedCall(h, 'GET', '/internal/analytics/dashboards', undefined, SECRETS.publishSigning);
    expect(r.status).toBe(200);
    expect(r.body.data.kpis.length).toBeGreaterThan(20);
    expect(Object.keys(r.body.data.kpis[0]).sort()).toEqual(
      ['board', 'id', 'label', 'note', 'sort', 'status', 'unit', 'value'].sort(),
    );
    expect(Object.keys(r.body.data.economy[0]).sort()).toEqual(
      ['credited', 'currency', 'day', 'debited', 'entries', 'sourceLabel', 'sourceType'].sort(),
    );
    const text = JSON.stringify(r.body.data);
    const [someone] = await h.admin<{ user_id: string }[]>`SELECT user_id FROM game.profiles LIMIT 1`;
    expect(text).not.toContain(someone!.user_id);
    expect((await h.app.request('/internal/analytics/dashboards')).status).toBe(401);
  });
});
