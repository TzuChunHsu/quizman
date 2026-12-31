/**
 * The prepared (not applied) migration supabase/prepared/0036_retire_rating_history_and_support_requests.sql against
 * real PostgreSQL (Owner decisions 2026-12-12 #3 and #4): it refuses to run while a ticket is open or a rating
 * summary would lose information, and once applied the scheduler, account deletion, settlement and the security
 * checks all keep working without game.rating_history and ops.support_requests.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canonicalJson, sha256 } from '@ka/shared';
import { verifyDatabase } from '@ka/db/tooling';
import { pruneLifecycle, purgeHistory, purgeMatchPlans, purgeSoloRuns } from '../src/jobs/lifecycle';
import { ACCOUNT_RESTORE_MS } from '../src/services/profiles';
import { processDeletions, rolloverSeason } from '../src/jobs/tasks';
import { resetSchemaCapsCache } from '../src/services/schema-caps';
import { SECRETS, call, publishSynthetic, setup, signedCall, token, uid, type Harness } from './helpers';

const FILE = resolve(
  import.meta.dirname,
  '../../../supabase/prepared/0036_retire_rating_history_and_support_requests.sql',
);
let h: Harness;
const exists = async (t: string) =>
  (await h.admin<{ ok: boolean }[]>`SELECT to_regclass(${t}) IS NOT NULL AS ok`)[0]!.ok;

beforeAll(async () => {
  h = await setup('retire_prepared', { start: Date.now() });
  await publishSynthetic(h, { releaseId: 'r-ret-1', seq: 1 });
  await rolloverSeason(h.api, h.clock.now());
});
afterAll(async () => {
  resetSchemaCapsCache();
  await h?.close();
});

describe('prepared migration 0036', () => {
  it('is not in the migrations folder, so migrate and the bundle never apply it', async () => {
    const applied = await h.admin<{ name: string }[]>`SELECT name FROM public.schema_migrations`;
    expect(applied.some((r) => r.name.includes('0036'))).toBe(false);
  });

  it('refuses while a support ticket is open, and changes nothing', async () => {
    const user = randomUUID();
    await h.admin`INSERT INTO ops.support_requests (user_id, category, message) VALUES (${user}, 'PAYMENT', 'x')`;
    await expect(h.admin.unsafe(readFileSync(FILE, 'utf8'))).rejects.toThrow(/still open/);
    expect(await exists('ops.support_requests')).toBe(true);
    expect(await exists('game.rating_history')).toBe(true);
    await h.admin`UPDATE ops.support_requests SET status = 'CLOSED'`;
  });

  it('refuses when a rating summary is below its history peak', async () => {
    const [season] = await h.admin<{ season_id: string }[]>`SELECT season_id FROM game.seasons WHERE status = 'ACTIVE'`;
    const user = uid();
    await call(h, 'GET', '/v1/me', { token: await token(h, user) });
    const match = randomUUID();
    await h.admin`INSERT INTO game.matches (match_id, kind, answer_mode, ruleset_hash, status, question_count, ended_at,
                                            summary_hash, settled_at, season_id)
                  VALUES (${match}, 'RANKED', 'MULTIPLE_CHOICE', 'r', 'COMPLETED', 10, now(), 's', now(), ${season!.season_id})`;
    await h.admin`INSERT INTO game.match_players (match_id, user_id, total, correct, rank, abandoned, valid_for_reward,
                                                  rating_before, rating_after, rating_delta)
                  VALUES (${match}, ${user}, 1, 1, 1, false, true, 1000, 1200, 200)`;
    await h.admin`INSERT INTO game.rating_history (match_id, user_id, season_id, answer_mode, before, after, delta, outcome)
                  VALUES (${match}, ${user}, ${season!.season_id}, 'MULTIPLE_CHOICE', 1000, 1200, 200, 'WIN')`;
    await h.admin`INSERT INTO game.ratings (season_id, answer_mode, user_id, rating, peak_rating)
                  VALUES (${season!.season_id}, 'MULTIPLE_CHOICE', ${user}, 1100, 1100)
                  ON CONFLICT (season_id, answer_mode, user_id) DO UPDATE SET rating = 1100, peak_rating = 1100`;
    await expect(h.admin.unsafe(readFileSync(FILE, 'utf8'))).rejects.toThrow(/below their history peak/);
    // make the row look like real pre-0031 history: settled before 0031 and counted on the rating row
    await h.admin`UPDATE game.ratings SET peak_rating = 1200, wins = 1, games = 1 WHERE user_id = ${user}`;
    await h.admin`UPDATE game.matches SET settled_at = '2020-01-01', ended_at = '2020-01-01' WHERE match_id = ${match}`;
  });

  it('the read-only pre-check passes once tickets are closed and summaries hold', async () => {
    const res = await h.admin.reserve().then(async (c) => {
      try {
        return await c.unsafe(
          readFileSync(resolve(import.meta.dirname, '../../../supabase/checks/retire_tables_precheck.sql'), 'utf8'),
        );
      } finally {
        c.release();
      }
    });
    const rows = (res as unknown as { check_id: string; passed: boolean }[][]).find(
      (r) => Array.isArray(r) && r.length > 0 && 'check_id' in r[0]!,
    )!;
    expect(rows.length).toBe(7);
    expect(rows.filter((r) => !r.passed)).toEqual([]);
    // and it notices a history row written after 0031
    await h.admin`UPDATE game.matches SET settled_at = now() WHERE match_id IN (SELECT match_id FROM game.rating_history)`;
    const again = await h.admin.reserve().then(async (c) => {
      try {
        return await c.unsafe(
          readFileSync(resolve(import.meta.dirname, '../../../supabase/checks/retire_tables_precheck.sql'), 'utf8'),
        );
      } finally {
        c.release();
      }
    });
    const failedIds = (again as unknown as { check_id: string; passed: boolean }[][])
      .find((r) => Array.isArray(r) && r.length > 0 && 'check_id' in r[0]!)!
      .filter((r) => !r.passed)
      .map((r) => r.check_id);
    expect(failedIds).toEqual(['rating_history_not_written_any_more']);
    await h.admin`UPDATE game.matches SET settled_at = '2020-01-01' WHERE match_id IN (SELECT match_id FROM game.rating_history)`;
  });

  it('once applied, the scheduler, deletion, settlement and the security checks work without both tables', async () => {
    await h.admin.unsafe(readFileSync(FILE, 'utf8'));
    expect(await exists('ops.support_requests')).toBe(false);
    expect(await exists('game.rating_history')).toBe(false);
    resetSchemaCapsCache();
    const now = Date.now();
    await expect(purgeSoloRuns(h.api, now)).resolves.toBeTruthy();
    await expect(purgeMatchPlans(h.api, now)).resolves.toBeTruthy();
    await expect(purgeHistory(h.api, now)).resolves.toMatchObject({ applied: true });
    await expect(pruneLifecycle(h.api, now)).resolves.toMatchObject({ applied: true });
    // account deletion skips the retired ticket table
    const gone = uid();
    const tok = await token(h, gone);
    await call(h, 'GET', '/v1/me', { token: tok });
    await h.admin`UPDATE game.profiles SET deleted_at = ${new Date(now - ACCOUNT_RESTORE_MS)} WHERE user_id = ${gone}`;
    await h.admin`INSERT INTO ops.account_deletion_jobs (user_id, status) VALUES (${gone}, 'PENDING')`;
    await expect(processDeletions(h.api, now)).resolves.toMatchObject({ completed: 1 });
    // a ranked settlement still works and writes the change to match_players only
    const [a, b] = [uid(), uid()];
    for (const u of [a, b]) await call(h, 'GET', '/v1/me', { token: await token(h, u) });
    const [season] = await h.admin<{ season_id: string }[]>`SELECT season_id FROM game.seasons WHERE status = 'ACTIVE'`;
    const matchId = uid();
    const [release] = await h.admin<{ release_id: string }[]>`SELECT release_id FROM content.active_release`;
    await h.admin`INSERT INTO game.match_plans (match_id, kind, answer_mode, release_id, plan)
                  VALUES (${matchId}, 'RANKED', 'MULTIPLE_CHOICE', ${release!.release_id}, '{}'::jsonb)`;
    const req = {
      matchId,
      kind: 'RANKED',
      answerMode: 'MULTIPLE_CHOICE',
      seasonId: season!.season_id,
      rulesetHash: 'a'.repeat(64),
      status: 'COMPLETED',
      questionCount: 10,
      endedAt: new Date(h.clock.now()).toISOString(),
      players: [
        { userId: a, total: 9000, correct: 9, answered: 10, validSubmissions: 10, abandoned: false },
        { userId: b, total: 3000, correct: 3, answered: 10, validSubmissions: 10, abandoned: false },
      ],
    };
    const s = await signedCall(
      h,
      'POST',
      '/internal/settlements',
      { ...req, summaryHash: await sha256(canonicalJson(req)) },
      SECRETS.serviceSigning,
    );
    expect(s.status, JSON.stringify(s.body.error)).toBe(200);
    const ranked = await call(h, 'GET', '/v1/me/ranked', { token: await token(h, a) });
    expect(ranked.body.data.seasons[0]).toMatchObject({ wins: 1, currentWinStreak: 1 });
    const failed = (await verifyDatabase(h.admin)).filter((r) => !r.passed);
    expect(failed).toEqual([]);
  });
});
