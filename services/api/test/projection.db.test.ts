/**
 * Ops projection acknowledgement and full resync (DBL-06) against real PostgreSQL: the CMS cursor is stored as
 * reported and cannot run ahead of the feed, rows are deleted only after an acknowledgement and 14 days, and a resync
 * re-emits the current state of every kind of entity with the payloads the live writers use, so a CMS that lost its
 * projection is rebuilt by its normal pull.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pruneLifecycle } from '../src/jobs/lifecycle';
import { runResyncs } from '../src/services/projection';
import { call, idemKey, publishSynthetic, SECRETS, setup, signedCall, token, uid, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => {
  h = await setup('projection');
  await publishSynthetic(h, { releaseId: 'projection-1', seq: 1 });
});
afterAll(async () => h?.close());

const pull = async (after: number) =>
  (await signedCall(h, 'GET', `/internal/ops/projection?after=${after}`, undefined, SECRETS.publishSigning)).body.data;
const ack = (cursor: number, consumer = 'directus') =>
  signedCall(h, 'POST', '/internal/ops/projection/ack', { consumer, cursor }, SECRETS.publishSigning);

describe('acknowledgement', () => {
  it('stores the cursor the CMS reached and refuses one past the feed or signed with the game key', async () => {
    const player = uid();
    const tok = await token(h, player);
    await call(h, 'GET', '/v1/me', { token: tok });
    await call(h, 'POST', '/v1/me/nickname', { token: tok, idem: idemKey(), body: { nickname: '投影玩家' } });
    const feed = await pull(0);
    expect(feed.rows.length).toBeGreaterThan(0);
    const top = Number(feed.nextCursor);

    expect((await ack(top + 1000)).status).toBe(400);
    expect(
      (
        await signedCall(
          h,
          'POST',
          '/internal/ops/projection/ack',
          { consumer: 'directus', cursor: top },
          SECRETS.serviceSigning,
        )
      ).status,
    ).toBe(401);
    const r = await ack(top);
    expect(r.status, JSON.stringify(r.body.error)).toBe(200);
    // a CMS restored from an older backup reports a lower cursor: stored as reported, so nothing it lacks is deleted
    expect((await ack(Math.max(0, top - 1))).status).toBe(200);
    const [row] = await h.admin<{ acked_cursor: string }[]>`
      SELECT acked_cursor::text FROM ops.projection_consumers WHERE consumer = 'directus'`;
    expect(Number(row!.acked_cursor)).toBe(Math.max(0, top - 1));
  });

  it('a finished solo run no longer writes a projection row nobody stores', async () => {
    const before = await h.admin<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM ops.projection_outbox WHERE entity = 'run'`;
    expect(before[0]!.n).toBe(0);
  });
});

describe('resync', () => {
  it('re-emits players, matches, purchases and reports from the source tables', async () => {
    const named = randomUUID();
    const silent = randomUUID();
    const gone = randomUUID();
    await h.admin`INSERT INTO game.profiles (user_id, nickname, public_alias, nickname_changed_at, deleted_at) VALUES
      (${named}, '有名', ${'a' + named.slice(0, 8)}, now(), NULL),
      (${silent}, 'guest', ${'a' + silent.slice(0, 8)}, NULL, NULL),
      (${gone}, '已刪除玩家', ${'a' + gone.slice(0, 8)}, NULL, now())`;
    const match = randomUUID();
    await h.admin`INSERT INTO game.matches (match_id, kind, answer_mode, ruleset_hash, status, question_count, ended_at, summary_hash)
                  VALUES (${match}, 'ROOM', 'MULTIPLE_CHOICE', 'r', 'COMPLETED', 10, now(), 's')`;
    await h.admin`INSERT INTO game.match_players (match_id, user_id, total, correct, rank, abandoned, valid_for_reward) VALUES
      (${match}, ${named}, 10, 1, 1, false, true), (${match}, ${silent}, 5, 0, 2, false, true)`;
    const report = (
      await h.admin<{ report_id: string }[]>`
        INSERT INTO game.reports (reporter_id, target_type, target_id, reason) VALUES (${named}, 'QUESTION', 'q', 'WRONG_ANSWER')
        RETURNING report_id::text`
    )[0]!.report_id;

    // the CMS lost its projection and every old feed row was already deleted
    await h.admin`DELETE FROM ops.projection_outbox`;
    for (const entity of ['player', 'match', 'purchase', 'report']) {
      const r = await signedCall(
        h,
        'POST',
        '/internal/ops/projection/resync',
        { entity, requestedBy: 'owner' },
        SECRETS.publishSigning,
      );
      expect(r.status, JSON.stringify(r.body.error)).toBe(201);
      expect(r.body.data.started).toBe(true);
    }
    // asking again while one runs returns the running one
    const again = await signedCall(
      h,
      'POST',
      '/internal/ops/projection/resync',
      { entity: 'player', requestedBy: 'owner' },
      SECRETS.publishSigning,
    );
    expect(again.body.data.started).toBe(false);

    // small pages, to cross page boundaries
    for (let i = 0; i < 10; i++) {
      const r = await runResyncs(h.api, Date.now(), { page: 1, maxPages: 3 });
      if (r.open === 0) break;
    }
    const rows = (await pull(0)).rows as { entity: string; entity_id: string; op: string; payload: unknown }[];
    const of = (id: string) => rows.filter((r) => r.entity_id === id);
    expect(of(named)).toEqual([
      expect.objectContaining({ entity: 'player', op: 'UPSERT', payload: { nickname: '有名' } }),
    ]);
    expect(of(silent)).toEqual([]);
    expect(of(gone)).toEqual([expect.objectContaining({ op: 'TOMBSTONE', payload: {} })]);
    expect(of(match)).toEqual([
      expect.objectContaining({
        payload: { kind: 'ROOM', answerMode: 'MULTIPLE_CHOICE', status: 'COMPLETED', players: 2 },
      }),
    ]);
    expect(of(report)).toEqual([
      expect.objectContaining({ payload: { targetType: 'QUESTION', reason: 'WRONG_ANSWER' } }),
    ]);
    // each entity exactly once
    const ids = rows.map((r) => `${r.entity}:${r.entity_id}`);
    expect(new Set(ids).size).toBe(ids.length);
    const open = await h.admin`SELECT 1 FROM ops.projection_resyncs WHERE finished_at IS NULL`;
    expect(open).toHaveLength(0);

    // nothing is deleted until the CMS acknowledges, and then only after 14 days
    expect((await pruneLifecycle(h.api, Date.now())).outbox).toBe(0);
  });
});
