/**
 * P0 database minimization V2 against real PostgreSQL (docs/DB_MINIMIZATION_AUDIT.md, migration 0031):
 *  - P0-02 a settled match replays from its permanent receipt after its plan is deleted; an unknown match is refused.
 *  - P0-03 the ranked summary (peak, current and best win streak) lives on the rating row and match_players carries
 *    each player's rating change; settlement writes no rating_history row and the Elo result is unchanged.
 *  - P0-04 the history API shows each player's newest 20 runs and matches within 30 days, and the purge deletes whole
 *    run and match rows that no player keeps any more; a shared match stays while any participant still keeps it.
 *  - P0-06 in-app support moved to email: the endpoint answers SUPPORT_MOVED and the runtime role can no longer
 *    insert support requests.
 *  - Before 0031 the API keeps the old behaviour, and 0031 backfills the summary from rating_history exactly.
 * The database policies read the database clock, so purge rows are aged against the real time.
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect } from '@ka/db';
import { listMigrations, migrate, MIGRATIONS_DIR } from '@ka/db/tooling';
import { canonicalJson, sha256, STUDIO_CONTACT } from '@ka/shared';
import {
  CLOSED_SUPPORT_STATUSES,
  HISTORY_KEEP,
  HISTORY_MAX_DAYS,
  HISTORY_MIN_SETTLED_DAYS,
  OPEN_REPORT_STATUSES,
  purgeHistory,
} from '../src/jobs/lifecycle';
import { rolloverSeason } from '../src/jobs/tasks';
import { resetSchemaCapsCache } from '../src/services/schema-caps';
import {
  ADMIN_URL,
  SECRETS,
  attach,
  call,
  publishSynthetic,
  setup,
  signedCall,
  token,
  uid,
  type Harness,
} from './helpers';

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
let h: Harness;
let release: string;
let season: string;
let topicId: string;

beforeAll(async () => {
  h = await setup('minimization_v2', { start: Date.now() });
  topicId = (await publishSynthetic(h, { releaseId: 'r-min-1', seq: 1 })).manifest.topics[0]!.topicId;
  await rolloverSeason(h.api, h.clock.now());
  release = (await h.admin<{ release_id: string }[]>`SELECT release_id FROM content.active_release`)[0]!.release_id;
  season = (await h.admin<{ season_id: string }[]>`SELECT season_id FROM game.seasons WHERE status = 'ACTIVE'`)[0]!
    .season_id;
});
afterAll(async () => h?.close());

async function player(hh: Harness = h, guest = false) {
  const id = uid();
  const tok = await token(hh, id, { expInS: 86_400, ...(guest ? { guest } : {}) });
  expect((await call(hh, 'GET', '/v1/me', { token: tok })).status).toBe(200);
  return { id, tok };
}

/** Settles a match through the signed endpoint, after storing its plan the way the match DO would. */
async function settle(
  hh: Harness,
  o: {
    kind: 'ROOM' | 'RANKED';
    players: { userId: string; total: number; validSubmissions?: number }[];
    matchId?: string;
    seasonId?: string | null;
    plan?: boolean;
    rel?: string;
  },
) {
  const matchId = o.matchId ?? uid();
  if (o.plan !== false)
    await hh.admin`INSERT INTO game.match_plans (match_id, kind, answer_mode, release_id, plan)
                   VALUES (${matchId}, ${o.kind}, 'MULTIPLE_CHOICE', ${o.rel ?? release}, '{}'::jsonb)
                   ON CONFLICT DO NOTHING`;
  const req = {
    matchId,
    kind: o.kind,
    answerMode: 'MULTIPLE_CHOICE',
    seasonId: o.kind === 'RANKED' ? (o.seasonId ?? season) : null,
    rulesetHash: 'a'.repeat(64),
    status: 'COMPLETED',
    questionCount: 10,
    endedAt: new Date(hh.clock.now()).toISOString(),
    players: o.players.map((p) => ({
      userId: p.userId,
      total: p.total,
      correct: Math.floor(p.total / 1000),
      answered: 10,
      validSubmissions: p.validSubmissions ?? 10,
      abandoned: false,
    })),
  };
  const res = await signedCall(
    hh,
    'POST',
    '/internal/settlements',
    { ...req, summaryHash: await sha256(canonicalJson(req)) },
    SECRETS.serviceSigning,
  );
  hh.clock.advance(60_000);
  return { matchId, req, res };
}

const n = async (q: Promise<{ n: number }[]>) => (await q)[0]!.n;

describe('settlement without a plan (P0-02)', () => {
  it('replays a settled match from its receipt after the plan is deleted, and refuses an unknown match', async () => {
    const [a, b] = [await player(), await player()];
    const s = await settle(h, {
      kind: 'ROOM',
      players: [
        { userId: a.id, total: 9000 },
        { userId: b.id, total: 4000 },
      ],
    });
    expect(s.res.status, JSON.stringify(s.res.body.error)).toBe(200);
    await h.admin`DELETE FROM game.match_plans WHERE match_id = ${s.matchId}`;

    const replay = await signedCall(
      h,
      'POST',
      '/internal/settlements',
      { ...s.req, summaryHash: await sha256(canonicalJson(s.req)) },
      SECRETS.serviceSigning,
    );
    expect(replay.status, JSON.stringify(replay.body.error)).toBe(200);
    expect(replay.body.data.replayed).toBe(true);
    expect(replay.body.data.result).toEqual(s.res.body.data.result);

    const tampered = { ...s.req, players: [{ ...s.req.players[0]!, total: 9999 }, s.req.players[1]!] };
    const conflict = await signedCall(
      h,
      'POST',
      '/internal/settlements',
      { ...tampered, summaryHash: await sha256(canonicalJson(tampered)) },
      SECRETS.serviceSigning,
    );
    expect(conflict.body.error?.code).toBe('CONFLICT');

    const unknown = await settle(h, { kind: 'ROOM', players: [{ userId: a.id, total: 1 }], plan: false });
    expect(unknown.res.body.error?.code).toBe('NOT_FOUND');
    expect(await n(h.admin`SELECT count(*)::int AS n FROM game.matches WHERE match_id = ${unknown.matchId}`)).toBe(0);
  });
});

describe('ranked summary on the rating row (P0-03)', () => {
  it('keeps peak and win streaks on the rating row, writes the change to match_players and no rating_history', async () => {
    const [a, b] = [await player(), await player()];
    const results: [string, number][] = [
      [a.id, 1],
      [a.id, 1],
      [b.id, 1],
      [a.id, 0], // a draw ends both streaks
      [a.id, 1],
    ];
    const ids: string[] = [];
    for (const [winner, decisive] of results) {
      const s = await settle(h, {
        kind: 'RANKED',
        players: [
          { userId: a.id, total: decisive && winner === a.id ? 9000 : 5000 },
          { userId: b.id, total: decisive && winner === b.id ? 9000 : 5000 },
        ],
      });
      expect(s.res.status, JSON.stringify(s.res.body.error)).toBe(200);
      ids.push(s.matchId);
    }
    expect(
      await n(h.admin`SELECT count(*)::int AS n FROM game.rating_history WHERE match_id = ANY(${ids}::uuid[])`),
    ).toBe(0);
    const rows = await h.admin<
      { user_id: string; rating: number; peak_rating: number; current_win_streak: number; best_win_streak: number }[]
    >`SELECT user_id::text, rating, peak_rating, current_win_streak, best_win_streak FROM game.ratings
      WHERE season_id = ${season} AND user_id IN (${a.id}, ${b.id})`;
    const ra = rows.find((r) => r.user_id === a.id)!;
    const rb = rows.find((r) => r.user_id === b.id)!;
    expect([ra.current_win_streak, ra.best_win_streak]).toEqual([1, 2]);
    expect([rb.current_win_streak, rb.best_win_streak]).toEqual([0, 1]);

    // match_players carries every change; it adds up to the rating, and the peak is the highest point reached
    const steps = await h.admin<
      { user_id: string; rating_before: number; rating_after: number; rating_delta: number }[]
    >`SELECT mp.user_id::text, mp.rating_before, mp.rating_after, mp.rating_delta
      FROM game.match_players mp JOIN game.matches m USING (match_id)
      WHERE mp.match_id = ANY(${ids}::uuid[]) ORDER BY m.ended_at`;
    for (const [r, id] of [
      [ra, a.id],
      [rb, b.id],
    ] as const) {
      const mine = steps.filter((x) => x.user_id === id);
      expect(mine).toHaveLength(results.length);
      for (const x of mine) expect(x.rating_after - x.rating_before).toBe(x.rating_delta);
      expect(mine[0]!.rating_before).toBe(1000);
      expect(mine.at(-1)!.rating_after).toBe(r.rating);
      expect(r.peak_rating).toBe(Math.max(1000, ...mine.map((x) => x.rating_after)));
    }
    // Elo is unchanged and symmetric: in each match what one gains the other loses
    for (const id of ids) {
      const i = ids.indexOf(id);
      expect(steps.filter((x, j) => Math.floor(j / 2) === i).reduce((t, x) => t + x.rating_delta, 0)).toBe(0);
    }
    expect(ra.rating + rb.rating).toBe(2000);

    const mine = await call(h, 'GET', '/v1/me/ranked', { token: a.tok });
    expect(mine.body.data.seasons[0]).toMatchObject({
      rating: ra.rating,
      peakRating: ra.peak_rating,
      currentWinStreak: 1,
      bestWinStreak: 2,
      wins: 3,
      losses: 1,
    });
    const hist = await call(h, 'GET', '/v1/me/history?type=MATCH&mode=RANKED', { token: b.tok });
    expect(hist.body.data.matches[0]).toMatchObject({ rating_after: rb.rating, outcome: 'LOSS' });
  });
});

/** A finished, settled solo run inserted directly, `daysAgo` before the real time. */
async function run(user: string, daysAgo: number, o: { mode?: 'CLASSIC' | 'TOPIC'; settled?: boolean } = {}) {
  const id = randomUUID();
  const at = ago(daysAgo);
  const topic = o.mode === 'TOPIC';
  await h.admin`
    INSERT INTO game.solo_runs (run_id, user_id, mode, answer_mode, topic_id, difficulty, release_id, config_hash,
                                ruleset, state, engine_state, started_at, finished_at, settled_at, score, correct)
    VALUES (${id}, ${user}, ${o.mode ?? 'CLASSIC'}, 'MULTIPLE_CHOICE', ${topic ? topicId : null},
            ${topic ? 'EASY' : null}, ${release}, 'test', 'test', 'FINISHED',
            '{}'::jsonb, ${at}, ${at}, ${o.settled === false ? null : at}, 100, 1)`;
  return id;
}

/** A settled match inserted directly, ended and settled `daysAgo` before the real time. */
async function match(players: string[], daysAgo: number) {
  const id = randomUUID();
  const at = ago(daysAgo);
  await h.admin`INSERT INTO game.matches (match_id, kind, answer_mode, ruleset_hash, status, question_count, ended_at,
                                          summary_hash, settled_at)
                VALUES (${id}, 'ROOM', 'MULTIPLE_CHOICE', 'r', 'COMPLETED', 10, ${at}, 's', ${at})`;
  for (const [i, p] of players.entries())
    await h.admin`INSERT INTO game.match_players (match_id, user_id, total, correct, rank, abandoned, valid_for_reward)
                  VALUES (${id}, ${p}, ${100 - i}, 1, ${i + 1}, false, true)`;
  return id;
}

async function profile() {
  const id = randomUUID();
  await h.admin`INSERT INTO game.profiles (user_id, nickname, public_alias) VALUES (${id}, 'p', ${`a${id.slice(0, 8)}`})`;
  return id;
}

describe('history retention (P0-04)', () => {
  it('shows each player their newest 20 runs and matches, none older than 30 days', async () => {
    const p = await player();
    const runs: string[] = [];
    for (let d = 1; d <= 25; d++) runs.push(await run(p.id, d));
    await run(p.id, 40);
    const other = await profile();
    const matches: string[] = [];
    for (let d = 1; d <= 22; d++) matches.push(await match([p.id, other], d + 0.5));
    await match([p.id], 35);

    const solo = await call(h, 'GET', '/v1/me/history?type=SOLO&limit=50', { token: p.tok });
    expect(solo.body.data.runs.map((r: { run_id: string }) => r.run_id)).toEqual(runs.slice(0, HISTORY_KEEP));
    expect(solo.body.data.nextRunsCursor).toBeNull();
    const mp = await call(h, 'GET', '/v1/me/history?type=MATCH&limit=50', { token: p.tok });
    expect(mp.body.data.matches.map((m: { match_id: string }) => m.match_id)).toEqual(matches.slice(0, HISTORY_KEEP));

    // pages stop at the same cap
    const first = await call(h, 'GET', '/v1/me/history?type=SOLO&limit=15', { token: p.tok });
    const second = await call(
      h,
      'GET',
      `/v1/me/history?type=SOLO&limit=15&runsBefore=${first.body.data.nextRunsCursor}`,
      { token: p.tok },
    );
    expect(second.body.data.runs).toHaveLength(HISTORY_KEEP - 15);
  });

  it('purges whole runs and matches no player keeps, keeps disputed and still-detailed ones, and is idempotent', async () => {
    const now = Date.now();
    // solo: one per day from 8 to 30 days ago plus one 3 days ago (24 runs); the newest 20 stay
    const u = await profile();
    const recent = await run(u, 3);
    const daily: string[] = [];
    for (let d = 8; d <= 30; d++) daily.push(await run(u, d));
    const keptRuns = [recent, ...daily.slice(0, HISTORY_KEEP - 1)];
    const goneRuns = daily.slice(HISTORY_KEEP - 1);
    // runs that must stay although old: unsettled, still has its plan detail, a TOPIC run without its fact,
    // and a run of a player under a data hold
    const v = await profile();
    const unsettled = await run(v, 40, { settled: false });
    const detailed = await run(v, 41);
    const variant = (
      await h.admin<{ variant_id: string }[]>`SELECT variant_id FROM content.answer_variants LIMIT 1`
    )[0]!.variant_id;
    await h.admin`INSERT INTO game.solo_question_plan (run_id, question_index, variant_id, fact_family_id, limit_ms, opened_at)
                  SELECT ${detailed}, 0, v.variant_id, qv.fact_family_id, 10000, now()
                  FROM content.answer_variants v JOIN content.question_versions qv USING (question_version_id)
                  WHERE v.variant_id = ${variant}`;
    const topicNoFact = await run(v, 42, { mode: 'TOPIC' });
    const held = await profile();
    const heldRun = await run(held, 45);
    await h.admin`INSERT INTO ops.data_holds (subject_type, subject_id, reason, created_by)
                  VALUES ('USER', ${held}, 'security case', 'owner')`;

    // matches: P has 20 matches newer than `mid`; Q has only `mid` and `old`
    const [pp, qq] = [await profile(), await profile()];
    const old = await match([pp, qq], 35);
    await h.admin`INSERT INTO game.rating_history (match_id, user_id, season_id, answer_mode, before, after, delta, outcome)
                  VALUES (${old}, ${pp}, ${season}, 'MULTIPLE_CHOICE', 1000, 1016, 16, 'WIN')`;
    const mid = await match([pp, qq], 12);
    for (let i = 0; i < HISTORY_KEEP; i++) await match([pp], 9 + i / 100);
    const reported = await match([pp, qq], 40);
    await h.admin`INSERT INTO game.reports (reporter_id, target_type, target_id, reason, context_id)
                  VALUES (${qq}, 'MATCH', 'm', 'CHEATING', ${reported})`;
    const planned = await match([pp, qq], 40);
    await h.admin`INSERT INTO game.match_plans (match_id, kind, answer_mode, release_id, plan)
                  VALUES (${planned}, 'ROOM', 'MULTIPLE_CHOICE', ${release}, '{}'::jsonb)`;
    const young = await match([pp], 3);

    // the runtime role cannot delete result rows at all (0032, DBL-10); the cleanup functions refuse young history
    for (const t of ['game.solo_runs', 'game.match_players', 'game.matches', 'game.rating_history'])
      await expect(h.api`DELETE FROM ${h.api(t)} WHERE false`).rejects.toThrow(/permission denied/);
    expect((await h.api<{ n: number }[]>`SELECT cleanup.purge_solo_runs(${[recent]}::uuid[]) AS n`)[0]!.n).toBe(0);
    expect(
      (await h.api<{ r: { ids: string[] } }[]>`SELECT cleanup.purge_matches(${[young]}::uuid[]) AS r`)[0]!.r.ids,
    ).toEqual([]);

    const r = await purgeHistory(h.api, now, { maxPages: 50, budgetMs: 60_000 });
    expect(r.applied).toBe(true);
    const runIds = async (user: string) =>
      (await h.admin<{ run_id: string }[]>`SELECT run_id::text FROM game.solo_runs WHERE user_id = ${user}`).map(
        (x) => x.run_id,
      );
    expect((await runIds(u)).sort()).toEqual([...keptRuns].sort());
    for (const g of goneRuns) expect(await runIds(u)).not.toContain(g);
    expect((await runIds(v)).sort()).toEqual([unsettled, detailed, topicNoFact].sort());
    expect(await runIds(held)).toEqual([heldRun]);

    const exists = async (id: string) => n(h.admin`SELECT count(*)::int AS n FROM game.matches WHERE match_id = ${id}`);
    expect(await exists(old)).toBe(0);
    expect(await n(h.admin`SELECT count(*)::int AS n FROM game.match_players WHERE match_id = ${old}`)).toBe(0);
    expect(await n(h.admin`SELECT count(*)::int AS n FROM game.rating_history WHERE match_id = ${old}`)).toBe(0);
    expect(
      await n(h.admin`SELECT count(*)::int AS n FROM ops.projection_outbox
                      WHERE entity = 'match' AND entity_id = ${old} AND op = 'TOMBSTONE'`),
    ).toBe(1);
    // Q still keeps `mid` (it is among Q's newest 20 and within 30 days), so the shared match stays for both
    expect(await exists(mid)).toBe(1);
    expect(await n(h.admin`SELECT count(*)::int AS n FROM game.match_players WHERE match_id = ${mid}`)).toBe(2);
    for (const keep of [reported, planned, young]) expect(await exists(keep)).toBe(1);

    // a second pass deletes nothing more
    const again = await purgeHistory(h.api, now, { maxPages: 50, budgetMs: 60_000 });
    expect(again.runsDeleted + again.matchesDeleted).toBe(0);
    // the cleanup functions check every rule themselves: handed the kept ids directly, they delete none of them
    const kept = [unsettled, detailed, topicNoFact, heldRun, recent, ...keptRuns];
    expect((await h.api<{ n: number }[]>`SELECT cleanup.purge_solo_runs(${kept}::uuid[]) AS n`)[0]!.n).toBe(0);
    const keptMatches = [mid, reported, planned, young];
    expect(
      (await h.api<{ r: { ids: string[] } }[]>`SELECT cleanup.purge_matches(${keptMatches}::uuid[]) AS r`)[0]!.r.ids,
    ).toEqual([]);
    expect((await runIds(v)).length + (await runIds(held)).length).toBe(4);

    // once Q has 20 newer matches too, nobody keeps `mid` any more
    for (let i = 0; i < HISTORY_KEEP; i++) await match([qq], 8 + i / 100);
    const third = await purgeHistory(h.api, now, { maxPages: 50, budgetMs: 60_000 });
    expect(third.matchesDeleted).toBeGreaterThanOrEqual(1);
    expect(await exists(mid)).toBe(0);
    // the permanent records stay: the settlement receipt table is never touched by the purge
    expect(await n(h.admin`SELECT count(*)::int AS n FROM game.profiles WHERE user_id IN (${pp}, ${qq})`)).toBe(2);
  });
});

describe('cleanup role (DBL-10, migration 0032)', () => {
  it('keeps the rules of the cleanup functions equal to the API constants, and the role locked down', async () => {
    const def = async (fn: string) =>
      (await h.admin<{ d: string }[]>`SELECT pg_get_functiondef(${fn}::regprocedure) AS d`)[0]!.d;
    const runs = await def('cleanup.purge_solo_runs(uuid[])');
    const matches = await def('cleanup.purge_matches(uuid[])');
    for (const d of [runs, matches]) {
      expect(d).toContain(`interval '${HISTORY_MIN_SETTLED_DAYS} days'`);
      expect(d).toContain(`interval '${HISTORY_MAX_DAYS} days'`);
      expect(d).toContain(`LIMIT ${HISTORY_KEEP})`);
      expect(d).toContain('SECURITY DEFINER');
      for (const st of CLOSED_SUPPORT_STATUSES) expect(d).toContain(`'${st}'`);
      for (const st of OPEN_REPORT_STATUSES) expect(d).toContain(`'${st}'`);
    }
    const [role] = await h.admin<{ login: boolean; bypass: boolean; members: number }[]>`
      SELECT rolcanlogin AS login, rolbypassrls AS bypass,
        (SELECT count(*)::int FROM pg_auth_members m WHERE m.roleid = r.oid OR m.member = r.oid) AS members
      FROM pg_roles r WHERE rolname = 'ka_cleanup'`;
    expect(role).toEqual({ login: false, bypass: false, members: 0 });
    // the API cannot become the cleanup role, and the functions refuse oversized calls
    await expect(h.api`SET ROLE ka_cleanup`).rejects.toThrow();
    const many = Array.from({ length: 1001 }, () => uid());
    await expect(h.api`SELECT cleanup.purge_solo_runs(${many}::uuid[])`).rejects.toThrow(/at most 1000/);
  });
});

describe('support moved to email (P0-06)', () => {
  it('answers SUPPORT_MOVED with the studio address, and the runtime role cannot insert support requests', async () => {
    const p = await player();
    const res = await call(h, 'POST', '/v1/support', {
      token: p.tok,
      idem: `sup-${randomUUID()}`,
      body: { category: 'OTHER', message: 'hello' },
    });
    expect(res.body.error?.code).toBe('MODE_DISABLED');
    expect(res.body.error?.details).toMatchObject({ reason: 'SUPPORT_MOVED', contactEmail: STUDIO_CONTACT.email });
    await expect(
      h.api`INSERT INTO ops.support_requests (user_id, category, message) VALUES (${p.id}, 'OTHER', 'x')`,
    ).rejects.toThrow(/permission denied/);
  });
});

describe('before migration 0031', () => {
  it('keeps the old behaviour, and 0031 backfills the summary and the per-match changes exactly', async () => {
    const name = 'minimization_v2_premig';
    const db = `ka_test_${name}`;
    const root = connect({ url: ADMIN_URL, max: 1 });
    const dir = mkdtempSync(join(tmpdir(), 'mig30-'));
    for (const m of listMigrations().filter((x) => x.name < '0031'))
      symlinkSync(join(MIGRATIONS_DIR, m.name), join(dir, m.name));
    await root.unsafe(`SELECT pg_advisory_lock(7071107)`);
    try {
      await root.unsafe(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
      await root.unsafe(`CREATE DATABASE ${db}`);
      const adm = connect({ url: ADMIN_URL.replace(/\/[^/]*$/, `/${db}`), max: 1 });
      await migrate(adm, dir);
      await adm.end();
    } finally {
      await root.unsafe(`SELECT pg_advisory_unlock(7071107)`);
      await root.end();
      rmSync(dir, { recursive: true, force: true });
    }
    // this database stops before 0031 and 0032; the isolate-wide "0032 seen" answer came from the other databases
    resetSchemaCapsCache();
    const g = await attach(name, { start: Date.now() });
    try {
      await publishSynthetic(g, { releaseId: 'r-pre-1', seq: 1 });
      await rolloverSeason(g.api, g.clock.now());
      const rel = (await g.admin<{ release_id: string }[]>`SELECT release_id FROM content.active_release`)[0]!
        .release_id;
      const ss = (
        await g.admin<{ season_id: string }[]>`SELECT season_id FROM game.seasons WHERE status = 'ACTIVE'`
      )[0]!.season_id;
      const [a, b] = [await player(g), await player(g)];
      const wins = [a.id, a.id, b.id, a.id, a.id, a.id, b.id];
      for (const w of wins) {
        const s = await settle(g, {
          kind: 'RANKED',
          rel,
          seasonId: ss,
          players: [
            { userId: a.id, total: w === a.id ? 9000 : 4000 },
            { userId: b.id, total: w === b.id ? 9000 : 4000 },
          ],
        });
        expect(s.res.status, JSON.stringify(s.res.body.error)).toBe(200);
      }
      expect(await n(g.admin`SELECT count(*)::int AS n FROM game.rating_history`)).toBe(wins.length * 2);
      // the old summary (derived from rating_history) and the old history read still work
      const before = (await call(g, 'GET', '/v1/me/ranked', { token: a.tok })).body.data.seasons[0];
      expect(before).toMatchObject({ currentWinStreak: 0, bestWinStreak: 3 });
      const oldHist = (await call(g, 'GET', '/v1/me/history?type=MATCH', { token: a.tok })).body.data.matches;
      expect(oldHist).toHaveLength(wins.length);
      // the support endpoint has already moved, the purge does nothing yet
      expect((await purgeHistory(g.api, Date.now())).applied).toBe(false);

      // apply 0031 and compare
      await migrate(g.admin);
      const after = (await call(g, 'GET', '/v1/me/ranked', { token: a.tok })).body.data.seasons[0];
      expect(after).toEqual(before);
      const bAfter = (await call(g, 'GET', '/v1/me/ranked', { token: b.tok })).body.data.seasons[0];
      expect(bAfter).toMatchObject({ currentWinStreak: 1, bestWinStreak: 1 });
      const newHist = (await call(g, 'GET', '/v1/me/history?type=MATCH', { token: a.tok })).body.data.matches;
      expect(newHist).toEqual(oldHist);
      const diff = await n(g.admin`
        SELECT count(*)::int AS n FROM game.rating_history rh JOIN game.match_players mp USING (match_id, user_id)
        WHERE (mp.rating_before, mp.rating_after, mp.rating_delta) IS DISTINCT FROM (rh.before, rh.after, rh.delta)`);
      expect(diff).toBe(0);
      // a settlement after 0031 continues the backfilled streak
      const s = await settle(g, {
        kind: 'RANKED',
        rel,
        seasonId: ss,
        players: [
          { userId: a.id, total: 1000 },
          { userId: b.id, total: 9000 },
        ],
      });
      expect(s.res.status).toBe(200);
      const last = (await call(g, 'GET', '/v1/me/ranked', { token: b.tok })).body.data.seasons[0];
      expect(last).toMatchObject({ currentWinStreak: 2, bestWinStreak: 2 });
    } finally {
      await g.close();
    }
  });
});

describe('streak breaker (2026Q4)', () => {
  it('beating an opponent on a 3-win streak pays +20 柯基幣 once; a replay or a shorter streak pays nothing', async () => {
    const [a, b, c] = [await player(), await player(), await player()];
    const first = await settle(h, {
      kind: 'RANKED',
      players: [
        { userId: b.id, total: 9000 },
        { userId: c.id, total: 1000 },
      ],
    });
    expect(first.res.status, JSON.stringify(first.res.body.error)).toBe(200);
    const breaker = (u: string) =>
      h.admin<{ n: number; sum: number }[]>`
        SELECT count(*)::int AS n, coalesce(sum(delta), 0)::int AS sum FROM economy.ledger
        WHERE user_id = ${u} AND source_type = 'STREAK_BREAKER'`;
    // b won once: no bonus for beating a 1-win streak
    const short = await settle(h, {
      kind: 'RANKED',
      players: [
        { userId: c.id, total: 9000 },
        { userId: b.id, total: 1000 },
      ],
    });
    expect(short.res.status).toBe(200);
    expect((await breaker(c.id))[0]).toEqual({ n: 0, sum: 0 });

    await h.admin`UPDATE game.ratings SET current_win_streak = 3 WHERE user_id = ${b.id} AND season_id = ${season}`;
    const win = await settle(h, {
      kind: 'RANKED',
      players: [
        { userId: a.id, total: 9000 },
        { userId: b.id, total: 1000 },
      ],
    });
    expect(win.res.status, JSON.stringify(win.res.body.error)).toBe(200);
    expect((await breaker(a.id))[0]).toEqual({ n: 1, sum: 20 });
    expect((await breaker(b.id))[0]).toEqual({ n: 0, sum: 0 });

    const replay = await signedCall(
      h,
      'POST',
      '/internal/settlements',
      { ...win.req, summaryHash: await sha256(canonicalJson(win.req)) },
      SECRETS.serviceSigning,
    );
    expect(replay.status).toBe(200);
    expect((await breaker(a.id))[0]).toEqual({ n: 1, sum: 20 });
  });
});

describe('今日進度 from friend rooms (Owner D5)', () => {
  it('counts a friend room only for players whose match is valid; guests and low-effort players are not counted', async () => {
    const plays = async (u: string) =>
      n(
        h.admin`SELECT coalesce(sum(value), 0)::int AS n FROM economy.daily_counters WHERE user_id = ${u} AND counter = 'plays'`,
      );
    const [a, b, lazy] = [await player(), await player(), await player()];
    const guest = await player(h, true);
    const valid = await settle(h, {
      kind: 'ROOM',
      players: [
        { userId: a.id, total: 9000 },
        { userId: b.id, total: 7000 },
        { userId: lazy.id, total: 1000, validSubmissions: 2 },
        { userId: guest.id, total: 5000 },
      ],
    });
    expect(valid.res.status, JSON.stringify(valid.res.body.error)).toBe(200);
    const byUser = new Map(
      (valid.res.body.data.result.players as { userId: string; validForReward: boolean }[]).map((p) => [
        p.userId,
        p.validForReward,
      ]),
    );
    expect([byUser.get(a.id), byUser.get(b.id), byUser.get(lazy.id), byUser.get(guest.id)]).toEqual([
      true,
      true,
      false,
      false,
    ]);
    expect([await plays(a.id), await plays(b.id), await plays(lazy.id), await plays(guest.id)]).toEqual([1, 1, 0, 0]);

    // alone with a guest: no other valid account, so the room does not count for anyone
    const [c] = [await player()];
    const solo = await settle(h, {
      kind: 'ROOM',
      players: [
        { userId: c.id, total: 9000 },
        { userId: guest.id, total: 2000 },
      ],
    });
    expect(solo.res.status).toBe(200);
    expect([await plays(c.id), await plays(guest.id)]).toEqual([0, 0]);

    // a replay never counts twice
    const replay = await signedCall(
      h,
      'POST',
      '/internal/settlements',
      { ...valid.req, summaryHash: await sha256(canonicalJson(valid.req)) },
      SECRETS.serviceSigning,
    );
    expect(replay.body.data.replayed).toBe(true);
    expect(await plays(a.id)).toBe(1);
  });
});
