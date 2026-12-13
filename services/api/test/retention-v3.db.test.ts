/**
 * Retention V3 (Owner approval 2026-12-12, issue #15, DBL-15): history windows of 14 days (solo, ranked) and 7 days
 * (friend rooms) with one 20-match limit shared by ranked and friend rooms, behind flags.retentionV3 and migration 0038.
 * Covers the 6/7/8, 13/14/15 and 29/30/31-day boundaries, more than 20 rows, shared and mixed matches, holds, open
 * reports, typed-text protection, idempotent reruns, the visible history window and the LEGACY fallback.
 */
import { randomUUID } from 'node:crypto';
import { DEFAULT_CONFIG } from '@ka/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import {
  activeRetention,
  LEGACY_RETENTION,
  RETENTION_V3,
  purgeHistory,
  type RetentionPolicy,
} from '../src/jobs/lifecycle';
import { pruneEphemeral } from '../src/jobs/tasks';
import { history } from '../src/services/history';
import { publishSynthetic, setup, type Harness } from './helpers';

const DAY = 86_400_000;
let h: Harness;
let release: string;
let now: number;
const ago = (days: number) => new Date(now - days * DAY);

beforeAll(async () => {
  h = await setup('retention_v3', { start: Date.now() });
  await publishSynthetic(h, {
    releaseId: 'r-ret-v3',
    seq: 1,
    config: { ...TEST_CONFIG_LAYER, flags: { retentionV3: true } } as never,
  });
  release = (await h.admin<{ release_id: string }[]>`SELECT release_id FROM content.active_release`)[0]!.release_id;
  now = Date.now();
});
afterAll(async () => h?.close());

async function profile() {
  const id = randomUUID();
  await h.admin`INSERT INTO game.profiles (user_id, nickname, public_alias) VALUES (${id}, 'p', ${`a${id.slice(0, 8)}`})`;
  return id;
}

/** A finished solo run started, finished and settled `daysAgo` days before `now`. */
async function run(user: string, daysAgo: number) {
  const id = randomUUID();
  const at = ago(daysAgo);
  await h.admin`
    INSERT INTO game.solo_runs (run_id, user_id, mode, answer_mode, topic_id, difficulty, release_id, config_hash,
                                ruleset, state, engine_state, started_at, finished_at, settled_at, score, correct)
    VALUES (${id}, ${user}, 'CLASSIC', 'MULTIPLE_CHOICE', null, null, ${release}, 'test', 'test', 'FINISHED',
            '{}'::jsonb, ${at}, ${at}, ${at}, 100, 1)`;
  return id;
}

async function match(kind: 'ROOM' | 'RANKED', players: string[], daysAgo: number) {
  const id = randomUUID();
  const at = ago(daysAgo);
  await h.admin`INSERT INTO game.matches (match_id, kind, answer_mode, ruleset_hash, status, question_count, ended_at,
                                          summary_hash, settled_at)
                VALUES (${id}, ${kind}, 'MULTIPLE_CHOICE', 'r', 'COMPLETED', 10, ${at}, 's', ${at})`;
  for (const [i, p] of players.entries())
    await h.admin`INSERT INTO game.match_players (match_id, user_id, total, correct, rank, abandoned, valid_for_reward)
                  VALUES (${id}, ${p}, ${100 - i}, 1, ${i + 1}, false, true)`;
  return id;
}

const runIds = async (user: string) =>
  (await h.admin<{ run_id: string }[]>`SELECT run_id::text FROM game.solo_runs WHERE user_id = ${user}`).map(
    (r) => r.run_id,
  );
const matchExists = async (id: string) =>
  (await h.admin<{ n: number }[]>`SELECT count(*)::int AS n FROM game.matches WHERE match_id = ${id}`)[0]!.n === 1;
const purge = (policy?: RetentionPolicy) =>
  purgeHistory(h.api, now, { maxPages: 50, budgetMs: 60_000, ...(policy ? { policy } : {}) });

describe('retention V3 activation', () => {
  it('is off by default and on only with the flag and migration 0038', async () => {
    expect(DEFAULT_CONFIG.flags.retentionV3).toBe(false);
    expect((await activeRetention(h.api, now)).version).toBe('V3');
    expect(RETENTION_V3).toMatchObject({ keep: 20, soloMaxDays: 14, rankedMaxDays: 14, roomMaxDays: 7 });
    expect(RETENTION_V3).toMatchObject({ closedRoomDays: 7, analyticsDetailDays: 14, exposureMaxDays: 30 });
    expect(LEGACY_RETENTION).toMatchObject({ soloMaxDays: 30, roomMaxDays: 30, analyticsDetailDays: 30 });
  });

  it('keeps the 0038 function rules equal to the V3 constants', async () => {
    const def = async (fn: string) =>
      (await h.admin<{ d: string }[]>`SELECT pg_get_functiondef(${fn}::regprocedure) AS d`)[0]!.d;
    const runs = await def('cleanup.purge_solo_runs_v3(uuid[])');
    const matches = await def('cleanup.purge_matches_v3(uuid[])');
    expect(runs).toContain(`interval '${RETENTION_V3.soloMaxDays} days'`);
    expect(matches).toContain(`interval '${RETENTION_V3.roomMaxDays} days'`);
    expect(matches).toContain(`interval '${RETENTION_V3.rankedMaxDays} days'`);
    for (const d of [runs, matches]) {
      expect(d).toContain("interval '7 days'");
      expect(d).toContain(`LIMIT ${RETENTION_V3.keep})`);
      expect(d).toContain('SECURITY DEFINER');
    }
    const [owner] = await h.admin<{ o: string }[]>`
      SELECT pg_get_userbyid(proowner) AS o FROM pg_proc WHERE oid = 'cleanup.purge_matches_v3(uuid[])'::regprocedure`;
    expect(owner!.o).toBe('ka_cleanup');
  });
});

describe('solo history (V3)', () => {
  it('deletes past 14 days only once settled 7 days ago, and LEGACY keeps up to 30 days', async () => {
    const u = await profile();
    const at: Record<string, string> = {};
    for (const d of [6, 7.01, 8, 13, 13.99, 14.01, 15, 29, 30.01, 31]) at[d] = await run(u, d);
    // LEGACY (flag off): only the run past 30 days goes
    const legacy = await purge(LEGACY_RETENTION);
    expect(legacy.applied).toBe(true);
    expect((await runIds(u)).sort()).toEqual(
      Object.entries(at)
        .filter(([d]) => Number(d) < 30)
        .map(([, id]) => id)
        .sort(),
    );
    // V3: past 14 days goes; younger stays, 6 and 7.01 also by the settlement floor
    await purge();
    expect((await runIds(u)).sort()).toEqual([at[6], at[7.01], at[8], at[13], at[13.99]].sort());
    // idempotent: a rerun deletes nothing more
    const again = await purge();
    expect(again.runsDeleted).toBe(0);
  });

  it('keeps the newest 20 runs, never deletes inside the 7-day floor, and leaves held runs', async () => {
    const u = await profile();
    const runs: string[] = [];
    for (let i = 0; i < 24; i++) runs.push(await run(u, 8 + i / 10)); // 24 runs between 8 and 10.3 days old
    const young: string[] = [];
    const v = await profile();
    for (let i = 0; i < 23; i++) young.push(await run(v, 1 + i / 10)); // 23 runs inside the floor
    const held = await profile();
    const heldRun = await run(held, 31);
    await h.admin`INSERT INTO ops.data_holds (subject_type, subject_id, reason, created_by)
                  VALUES ('USER', ${held}, 'appeal', 'owner')`;
    await purge();
    expect((await runIds(u)).sort()).toEqual(runs.slice(0, 20).sort());
    expect((await runIds(v)).length).toBe(23);
    expect(await runIds(held)).toEqual([heldRun]);
  });
});

describe('match history (V3)', () => {
  it('uses 7 days for friend rooms and 14 days for ranked, with one shared 20-match limit', async () => {
    const [a, b] = [await profile(), await profile()];
    const room8 = await match('ROOM', [a, b], 8);
    const ranked8 = await match('RANKED', [a, b], 8);
    const ranked15 = await match('RANKED', [a, b], 15);
    const room6 = await match('ROOM', [a, b], 6);
    // C has 20 newer matches of both kinds, so its ranked match at 10 days falls out of C's 20; D still keeps it
    const [c, d] = [await profile(), await profile()];
    const shared = await match('RANKED', [c, d], 10);
    const onlyC = await match('RANKED', [c], 10.5);
    for (let i = 0; i < 10; i++) await match('ROOM', [c], 1 + i / 10);
    for (let i = 0; i < 10; i++) await match('RANKED', [c], 2 + i / 10);
    // an open report keeps a match past every window
    const reported = await match('ROOM', [a, b], 20);
    await h.admin`INSERT INTO game.reports (reporter_id, target_type, target_id, reason, context_id)
                  VALUES (${b}, 'MATCH', 'm', 'CHEATING', ${reported})`;

    // LEGACY: everything is within 30 days; the count limit (already shared by both kinds) removes C's 22nd match
    await purge(LEGACY_RETENTION);
    for (const id of [room8, ranked8, ranked15, room6, shared, reported]) expect(await matchExists(id)).toBe(true);
    expect(await matchExists(onlyC)).toBe(false);

    const r = await purge();
    expect(await matchExists(room8)).toBe(false);
    expect(await matchExists(ranked15)).toBe(false);
    expect(await matchExists(ranked8)).toBe(true);
    expect(await matchExists(room6)).toBe(true);
    expect(await matchExists(shared)).toBe(true);
    expect(await matchExists(reported)).toBe(true);
    const tomb = await h.admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM ops.projection_outbox WHERE entity = 'match' AND op = 'TOMBSTONE'
        AND entity_id IN (${room8}, ${ranked15}, ${onlyC})`;
    expect(tomb[0]!.n).toBe(3);
    expect(r.matchesDeleted).toBeGreaterThanOrEqual(2);

    // once D has 20 newer matches too, nobody keeps the shared match
    for (let i = 0; i < 20; i++) await match('ROOM', [d], 3 + i / 100);
    await purge();
    expect(await matchExists(shared)).toBe(false);
    expect((await purge()).matchesDeleted).toBe(0);
  });

  it('shows the same window in history before the scheduler runs', async () => {
    const [u, w] = [await profile(), await profile()];
    const visibleRuns = [await run(u, 1), await run(u, 13.5)];
    await run(u, 14.5);
    const room5 = await match('ROOM', [u, w], 5);
    await match('ROOM', [u, w], 7.5);
    const ranked13 = await match('RANKED', [u, w], 13);
    await match('RANKED', [u, w], 14.5);
    const v3 = await history(h.api, u, { limit: 50, now, policy: RETENTION_V3 });
    expect(v3.runs.map((r) => r.run_id).sort()).toEqual(visibleRuns.sort());
    expect(v3.matches.map((m) => m.match_id).sort()).toEqual([room5, ranked13].sort());
    const legacy = await history(h.api, u, { limit: 50, now, policy: LEGACY_RETENTION });
    expect(legacy.runs).toHaveLength(3);
    expect(legacy.matches).toHaveLength(4);
    // the default reads the active release, which turns V3 on here
    expect((await history(h.api, u, { limit: 50, now })).matches).toHaveLength(2);
  });
});

describe('typed answers', () => {
  it('clears typed text after 7 days unless a hold or open report names the run', async () => {
    const variant = (
      await h.admin<{ variant_id: string }[]>`SELECT variant_id FROM content.answer_variants LIMIT 1`
    )[0]!.variant_id;
    const withText = async (user: string) => {
      const id = await run(user, 9);
      await h.admin`INSERT INTO game.solo_question_plan (run_id, question_index, variant_id, fact_family_id, limit_ms,
                                                        opened_at)
                    SELECT ${id}, 0, v.variant_id, qv.fact_family_id, 10000, now()
                    FROM content.answer_variants v JOIN content.question_versions qv USING (question_version_id)
                    WHERE v.variant_id = ${variant}`;
      await h.admin`INSERT INTO game.solo_answers (run_id, question_index, answer_kind, private_text, is_correct,
                                                   received_at)
                    VALUES (${id}, 0, 'TEXT', '台北', true, ${ago(9)})`;
      return id;
    };
    const [plain, heldUser, reporter] = [await profile(), await profile(), await profile()];
    const free = await withText(plain);
    const held = await withText(heldUser);
    await h.admin`INSERT INTO ops.data_holds (subject_type, subject_id, reason, created_by)
                  VALUES ('SOLO_RUN', ${held}, 'appeal', 'owner')`;
    const reported = await withText(reporter);
    await h.admin`INSERT INTO game.reports (reporter_id, target_type, target_id, reason, context_id)
                  VALUES (${reporter}, 'QUESTION', 'q', 'WRONG_ANSWER', ${reported})`;
    await pruneEphemeral(h.api, now);
    const text = async (id: string) =>
      (await h.admin<{ t: string | null }[]>`SELECT private_text AS t FROM game.solo_answers WHERE run_id = ${id}`)[0]!
        .t;
    expect(await text(free)).toBeNull();
    expect(await text(held)).toBe('台北');
    expect(await text(reported)).toBe('台北');
  });
});
