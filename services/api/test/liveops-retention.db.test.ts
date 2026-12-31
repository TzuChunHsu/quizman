/**
 * 2026Q4 liveops retention (migrations 0034 and 0035, LIVEOPS-03) against real PostgreSQL: rewarded-ad sessions are deleted
 * after 90 days through cleanup.purge_ad_sessions, a player under an open hold keeps them, the runtime role cannot
 * delete them directly, and a deleted account's 每週補給 progress is forgotten while a live account's stays. The
 * database policies read the database clock, so rows are aged in the database and the job runs at the real time.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AD_SESSION_RETENTION_DAYS, pruneLifecycle } from '../src/jobs/lifecycle';
import { setup, type Harness } from './helpers';

const DAY = 86_400_000;
let h: Harness;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const count = async (q: Promise<{ n: number }[]>) => (await q)[0]!.n;

async function profile(deleted = false) {
  const id = randomUUID();
  await h.admin`INSERT INTO game.profiles (user_id, nickname, public_alias, deleted_at)
                VALUES (${id}, 'p', ${`a${id.slice(0, 8)}`}, ${deleted ? new Date() : null})`;
  return id;
}

async function session(user: string, daysAgo: number) {
  const id = randomUUID();
  await h.admin`INSERT INTO economy.ad_sessions (session_id, user_id, placement, method, provider, status, day_key,
                                                 created_at, expires_at, verified_at, claimed_at, reward)
                VALUES (${id}, ${user}, 'shopFreeCoins', 'AD', 'admob', 'CLAIMED', '2026-01-01', ${ago(daysAgo)},
                        ${ago(daysAgo - 0.01)}, ${ago(daysAgo)}, ${ago(daysAgo)}, '{"coins":40}'::jsonb)`;
  return id;
}

beforeAll(async () => {
  h = await setup('liveops_retention');
});
afterAll(async () => h?.close());

describe('ad sessions (90 days)', () => {
  it('deletes sessions older than 90 days, keeps newer ones and held players, and the API cannot delete directly', async () => {
    expect(AD_SESSION_RETENTION_DAYS).toBe(90);
    const [a, held] = [await profile(), await profile()];
    const old = await session(a, 91);
    const young = await session(a, 89);
    const heldOld = await session(held, 120);
    await h.admin`INSERT INTO ops.data_holds (subject_type, subject_id, reason, created_by)
                  VALUES ('USER', ${held}, 'dispute', 'test')`;
    // the runtime role has no DELETE on the table at all
    await expect(h.api`DELETE FROM economy.ad_sessions WHERE session_id = ${old}`).rejects.toThrow();
    const r = await pruneLifecycle(h.api, Date.now());
    expect(r).toMatchObject({ applied: true, adSessions: 1 });
    const left = await h.admin<{ session_id: string }[]>`
      SELECT session_id FROM economy.ad_sessions WHERE session_id IN (${old}, ${young}, ${heldOld})`;
    expect(new Set(left.map((x) => x.session_id))).toEqual(new Set([young, heldOld]));
    // the paid reward is not touched: it lives in the ledger, which nothing here deletes
    await expect(h.api`SELECT cleanup.purge_ad_sessions(5001)`).rejects.toThrow(/invalid ad cleanup batch size/);
    // the function's rule matches the API constant
    const [{ d } = { d: '' }] = await h.admin<{ d: string }[]>`
      SELECT pg_get_functiondef('cleanup.purge_ad_sessions(integer)'::regprocedure) AS d`;
    expect(d).toContain(`interval '${AD_SESSION_RETENTION_DAYS} days'`);
    expect(d).toContain('SECURITY DEFINER');
  });
});

describe('每週補給 progress of deleted accounts', () => {
  it('is forgotten only for accounts whose deletion is complete', async () => {
    const [live, gone, waiting] = [await profile(), await profile(true), await profile(true)];
    await h.admin`INSERT INTO ops.account_deletion_jobs (user_id, status) VALUES (${gone}, 'COMPLETED'), (${waiting}, 'PENDING')`;
    await h.admin`INSERT INTO economy.supply_progress (user_id, cycle, claimed_days)
                  VALUES (${live}, 1, 3), (${gone}, 2, 5), (${waiting}, 1, 4)`;
    // the cleanup function refuses a live account even when named
    expect(await count(h.api`SELECT cleanup.forget_deleted_supply(${[live]}::uuid[]) AS n`)).toBe(0);
    const r = await pruneLifecycle(h.api, Date.now());
    expect(r).toMatchObject({ deletedSupply: 1 });
    const left = await h.admin<{ user_id: string }[]>`
      SELECT user_id FROM economy.supply_progress WHERE user_id IN (${live}, ${gone}, ${waiting})`;
    expect(new Set(left.map((x) => x.user_id))).toEqual(new Set([live, waiting]));
  });
});
