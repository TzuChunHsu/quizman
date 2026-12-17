/**
 * Fixed-end data (DBL-04..DBL-07, docs/DATA_RETENTION_POLICY.md) against real PostgreSQL: match plans, expired
 * quotes, dated daily counters, stat events, closed rooms, activity lock events and acknowledged projection rows are
 * deleted at their end and not before; the runtime role cannot delete them earlier even directly (RESTRICTIVE policies
 * of migration 0030), and the activity ledger still refuses every update. The database policies read the database
 * clock, so rows are aged in the database and the jobs run at the real time.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pruneLifecycle, purgeMatchPlans } from '../src/jobs/lifecycle';
import { setup, type Harness } from './helpers';

const DAY = 86_400_000;
let h: Harness;
let user: string;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const count = async (q: Promise<{ n: number }[]>) => (await q)[0]!.n;

beforeAll(async () => {
  h = await setup('lifecycle_prune');
  user = randomUUID();
  await h.admin`INSERT INTO game.profiles (user_id, nickname, public_alias) VALUES (${user}, 'p', ${`a${user.slice(0, 8)}`})`;
});
afterAll(async () => h?.close());

describe('match plans', () => {
  async function plan(madeDaysAgo: number, settledDaysAgo: number | null, o: { player?: string } = {}) {
    const id = randomUUID();
    if (settledDaysAgo !== null) {
      await h.admin`INSERT INTO game.matches (match_id, kind, answer_mode, ruleset_hash, status, question_count, ended_at,
                                              summary_hash, settled_at)
                    VALUES (${id}, 'ROOM', 'MULTIPLE_CHOICE', 'r', 'COMPLETED', 10, ${ago(settledDaysAgo)}, 's',
                            ${ago(settledDaysAgo)})`;
      await h.admin`INSERT INTO game.match_players (match_id, user_id, total, correct, rank, abandoned, valid_for_reward)
                    VALUES (${id}, ${o.player ?? randomUUID()}, 100, 5, 1, false, true)`;
    }
    await h.admin`INSERT INTO game.match_plans (match_id, kind, answer_mode, release_id, plan, created_at)
                  VALUES (${id}, 'ROOM', 'MULTIPLE_CHOICE', 'rel', '{}'::jsonb, ${ago(madeDaysAgo)})`;
    return id;
  }
  const exists = async (id: string) =>
    count(h.admin<{ n: number }[]>`SELECT count(*)::int AS n FROM game.match_plans WHERE match_id = ${id}`);

  it('deletes plans 7 days after settlement or 14 days after an unsettled start, unless disputed', async () => {
    const settledOld = await plan(9, 8);
    const settledRecent = await plan(7, 6);
    const unsettledOld = await plan(15, null);
    const unsettledRecent = await plan(10, null);
    const heldPlayer = randomUUID();
    const held = await plan(20, 19, { player: heldPlayer });
    const reported = await plan(20, 19);
    await h.admin`INSERT INTO ops.data_holds (subject_type, subject_id, reason, created_by)
                  VALUES ('USER', ${heldPlayer}, 'security case', 'owner')`;
    await h.admin`INSERT INTO game.reports (reporter_id, target_type, target_id, reason, context_id)
                  VALUES (${user}, 'MATCH', 'm', 'CHEATING', ${reported})`;

    const r = await purgeMatchPlans(h.api, Date.now());
    expect(r.applied).toBe(true);
    expect(await exists(settledOld)).toBe(0);
    expect(await exists(unsettledOld)).toBe(0);
    for (const kept of [settledRecent, unsettledRecent, held, reported]) expect(await exists(kept)).toBe(1);
    // the match result itself stays
    expect(
      await count(h.admin<{ n: number }[]>`SELECT count(*)::int AS n FROM game.matches WHERE match_id = ${settledOld}`),
    ).toBe(1);
  });
});

describe('fixed-end tables', () => {
  it('deletes each kind of row at its end and keeps everything else', async () => {
    const q = (used: boolean, expiredDaysAgo: number) => ({
      id: randomUUID(),
      used: used ? ago(expiredDaysAgo + 1) : null,
      exp: ago(expiredDaysAgo),
    });
    // P0-11 (migration 0031): an unused quote goes 24 hours after it expires
    const quotes = { gone: q(false, 2), young: q(false, 0.5), used: q(true, 30) };
    for (const x of Object.values(quotes)) {
      await h.admin`INSERT INTO economy.entry_quotes (quote_id, user_id, mode, answer_mode, release_id, config_hash, cost,
                                                      expires_at, used_at)
                    VALUES (${x.id}, ${user}, 'CLASSIC', 'MULTIPLE_CHOICE', 'rel', 'h', 1, ${x.exp}, ${x.used})`;
      await h.admin`INSERT INTO economy.price_quotes (quote_id, user_id, item_id, release_id, currency, price,
                                                      price_version, expires_at, used_at)
                    VALUES (${x.id}, ${user}, 'item', 'rel', 'COINS', 10, 1, ${x.exp}, ${x.used})`;
      await h.admin`INSERT INTO economy.credit_exchange_quotes (quote_id, user_id, offer_id, currency, price, credits,
                                                                config_hash, expires_at, used_at)
                    VALUES (${x.id}, ${user}, 'offer', 'COINS', 10, 1, 'h', ${x.exp}, ${x.used})`;
    }
    const day = (d: number) => ago(d).toISOString().slice(0, 10);
    await h.admin`INSERT INTO economy.daily_counters (user_id, day_key, counter, value) VALUES
      (${user}, ${day(10)}, 'old', 1), (${user}, ${day(3)}, 'recent', 1), (${user}, 'once', 'xp:run:1', 1)`;
    await h.admin`INSERT INTO game.stat_events (event_key, user_id, applied_at) VALUES
      ('old', ${user}, ${ago(31)}), ('recent', ${user}, ${ago(29)})`;
    const room = async (status: string, expiredDaysAgo: number) => {
      const id = randomUUID();
      const exp = ago(expiredDaysAgo);
      const code = 'A' + randomCode();
      await h.admin`INSERT INTO game.rooms (room_id, code, host_user_id, answer_mode, settings, invite_hash, release_id,
                                            config_hash, status, expires_at, invite_expires_at)
                    VALUES (${id}, ${code}, ${user}, 'MULTIPLE_CHOICE', '{}'::jsonb, ${id}, 'rel', 'h', ${status},
                            ${exp}, ${exp})`;
      return id;
    };
    const rooms = { gone: await room('CLOSED', 31), young: await room('CLOSED', 29), open: await room('OPEN', 60) };
    const heldUser = randomUUID();
    await h.admin`INSERT INTO ops.data_holds (subject_type, subject_id, reason, created_by)
                  VALUES ('USER', ${heldUser}, 'security case', 'owner')`;
    const event = async (actor: string, daysAgo: number, who = user) =>
      (
        await h.admin<{ event_id: string }[]>`
          INSERT INTO game.activity_lock_events (lock_id, user_id, to_state, revision, ref_id, reason, actor, at)
          VALUES (${randomUUID()}, ${who}, 'RELEASED', 1, 'ref', 'released', ${actor}, ${ago(daysAgo)})
          RETURNING event_id::text`
      )[0]!.event_id;
    const events = {
      gone: await event('settlement', 91),
      young: await event('settlement', 89),
      admin: await event('admin', 200),
      held: await event('reaper', 200, heldUser),
    };

    // the runtime role cannot remove anything before its end, even directly
    expect((await h.api`DELETE FROM economy.entry_quotes WHERE quote_id = ${quotes.young.id}`).count).toBe(0);
    expect((await h.api`DELETE FROM game.stat_events WHERE event_key = 'recent'`).count).toBe(0);
    expect((await h.api`DELETE FROM economy.daily_counters WHERE day_key = 'once'`).count).toBe(0);
    expect((await h.api`DELETE FROM game.activity_lock_events WHERE event_id = ${events.admin}`).count).toBe(0);
    await expect(h.api`DELETE FROM game.activity_lock_events WHERE event_id = ${events.held}`).rejects.toThrow();
    await expect(
      h.api`UPDATE game.activity_lock_events SET reason = 'x' WHERE event_id = ${events.gone}`,
    ).rejects.toThrow();

    const r = await pruneLifecycle(h.api, Date.now());
    expect(r.applied).toBe(true);
    for (const t of ['entry_quotes', 'price_quotes', 'credit_exchange_quotes']) {
      const left = await h.admin<{ quote_id: string }[]>`SELECT quote_id::text FROM ${h.admin('economy.' + t)}`;
      const ids = left.map((x) => x.quote_id);
      expect(ids).not.toContain(quotes.gone.id);
      expect(ids).toEqual(expect.arrayContaining([quotes.young.id, quotes.used.id]));
    }
    expect(
      (await h.admin<{ counter: string }[]>`SELECT counter FROM economy.daily_counters ORDER BY 1`).map(
        (x) => x.counter,
      ),
    ).toEqual(['recent', 'xp:run:1']);
    expect(
      (await h.admin<{ event_key: string }[]>`SELECT event_key FROM game.stat_events`).map((x) => x.event_key),
    ).toEqual(['recent']);
    const roomIds = (await h.admin<{ room_id: string }[]>`SELECT room_id::text FROM game.rooms`).map((x) => x.room_id);
    expect(roomIds).not.toContain(rooms.gone);
    expect(roomIds).toEqual(expect.arrayContaining([rooms.young, rooms.open]));
    const eventIds = (await h.admin<{ event_id: string }[]>`SELECT event_id::text FROM game.activity_lock_events`).map(
      (x) => x.event_id,
    );
    expect(eventIds).not.toContain(events.gone);
    expect(eventIds).toEqual(expect.arrayContaining([events.young, events.admin, events.held]));
  });

  it('deletes projection rows only after the CMS stored them and 14 days passed', async () => {
    await h.admin`DELETE FROM ops.projection_outbox`;
    const row = async (daysAgo: number) =>
      (
        await h.admin<{ cursor: string }[]>`
          INSERT INTO ops.projection_outbox (entity, entity_id, op, payload, created_at)
          VALUES ('player', ${randomUUID()}, 'UPSERT', '{}'::jsonb, ${ago(daysAgo)}) RETURNING cursor::text`
      )[0]!.cursor;
    const old1 = await row(20);
    const old2 = await row(20);
    const recentAcked = await row(5);
    const oldUnacked = await row(20);
    const left = async () =>
      (await h.admin<{ cursor: string }[]>`SELECT cursor::text FROM ops.projection_outbox ORDER BY cursor`).map(
        (x) => x.cursor,
      );

    // nobody has acknowledged anything: nothing goes
    expect((await pruneLifecycle(h.api, Date.now())).outbox).toBe(0);
    expect(await left()).toEqual([old1, old2, recentAcked, oldUnacked]);

    await h.admin`INSERT INTO ops.projection_consumers (consumer, acked_cursor) VALUES ('directus', ${recentAcked})`;
    expect((await pruneLifecycle(h.api, Date.now())).outbox).toBe(2);
    expect(await left()).toEqual([recentAcked, oldUnacked]);

    // a second consumer that is behind holds everything after its own cursor
    await h.admin`DELETE FROM ops.projection_outbox`;
    const a = await row(30);
    const b = await row(30);
    await h.admin`UPDATE ops.projection_consumers SET acked_cursor = ${b}`;
    await h.admin`INSERT INTO ops.projection_consumers (consumer, acked_cursor) VALUES ('rebuild', ${a})`;
    await pruneLifecycle(h.api, Date.now());
    expect(await left()).toEqual([b]);
  });
});

function randomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 5; i++) s += alphabet.charAt(Math.floor(Math.random() * alphabet.length));
  return s;
}

it('reports an expired candidate receipt backlog without deleting deduplication evidence', async () => {
  const now = Date.now();
  const match = randomUUID();
  await h.admin`INSERT INTO game.cs_candidate_receipts
    (receipt_key, category_id, normalized_answer, match_id, group_hash, expires_at)
    VALUES (${randomUUID()}, 'fruit', 'pear', ${match}, 'group', ${new Date(now - DAY)}),
           (${randomUUID()}, 'fruit', 'plum', ${match}, 'group', ${new Date(now + DAY)})`;
  const result = await pruneLifecycle(h.api, now);
  expect(result).toMatchObject({
    candidateReceipts: { expiredSampleCount: 1, backlogIsLowerBound: false, oldestExpiredAgeMs: DAY },
  });
  expect(await h.admin`SELECT receipt_key FROM game.cs_candidate_receipts WHERE match_id = ${match}`).toHaveLength(2);
});
