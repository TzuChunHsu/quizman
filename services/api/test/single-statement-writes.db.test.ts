/**
 * The single-statement forms of the counter, wallet and stats writes (docs/PERFORMANCE_BENCHMARK.md §solo) give the
 * same results as the read-then-write steps they replaced, including when another transaction races them.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId } from '../src/lib/ids';
import { addCounters, readCounter, readCounters, takeWithinCap } from '../src/services/counters';
import { recordStats } from '../src/services/stats';
import { credit, ensureWallets } from '../src/services/wallet';
import { call, setup, token, uid, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => {
  h = await setup('single_stmt');
});
afterAll(async () => h?.close());

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function counter(userId: string, day: string, name: string) {
  const [r] = await h.admin<{ value: number }[]>`
    SELECT value FROM economy.daily_counters WHERE user_id = ${userId} AND day_key = ${day} AND counter = ${name}`;
  return r ? Number(r.value) : null;
}

describe('takeWithinCap', () => {
  it('grants up to the cap and creates the row at 0 when nothing is left', async () => {
    const u = uid();
    const take = (req: number) => h.api.begin((tx) => takeWithinCap(tx, u, 'd1', 'c', req, 10));
    expect(await take(4)).toBe(4);
    expect(await take(4)).toBe(4);
    expect(await take(4)).toBe(2);
    expect(await take(4)).toBe(0);
    expect(await counter(u, 'd1', 'c')).toBe(10);
    const v = uid();
    expect(await h.api.begin((tx) => takeWithinCap(tx, v, 'd1', 'c', 3, 0))).toBe(0);
    expect(await counter(v, 'd1', 'c')).toBe(0);
  });

  it('falls back correctly when another transaction inserts the row after its snapshot', async () => {
    const u = uid();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const other = h.admin.begin(async (tx) => {
      await tx`INSERT INTO economy.daily_counters (user_id, day_key, counter, value) VALUES (${u}, 'd1', 'c', 7)`;
      await gate;
    });
    await sleep(100);
    const mine = h.api.begin((tx) => takeWithinCap(tx, u, 'd1', 'c', 5, 10));
    await sleep(200);
    release();
    await other;
    expect(await mine).toBe(3);
    expect(await counter(u, 'd1', 'c')).toBe(10);
  });

  it('never exceeds the cap under concurrent takes', async () => {
    const u = uid();
    const got = await Promise.all(
      Array.from({ length: 12 }, () => h.api.begin((tx) => takeWithinCap(tx, u, 'd1', 'c', 2, 9))),
    );
    expect(got.reduce((a, b) => a + b, 0)).toBe(9);
    expect(await counter(u, 'd1', 'c')).toBe(9);
  });
});

describe('readCounters and addCounters', () => {
  it('read creates missing rows at 0 and add adds to each', async () => {
    const u = uid();
    await h.api.begin((tx) => addCounters(tx, u, 'd1', [{ counter: 'a', delta: 2 }]));
    const m = await h.api.begin((tx) => readCounters(tx, u, 'd1', ['a', 'b']));
    expect([m.get('a'), m.get('b')]).toEqual([2, 0]);
    await h.api.begin((tx) =>
      addCounters(tx, u, 'd1', [
        { counter: 'a', delta: 1 },
        { counter: 'b', delta: 5 },
      ]),
    );
    expect(await h.api.begin((tx) => readCounter(tx, u, 'd1', 'a'))).toBe(3);
    expect(await counter(u, 'd1', 'b')).toBe(5);
  });
});

describe('credit', () => {
  it('credits, replays the same entry, pays debt first, and answers NOT_FOUND without a wallet', async () => {
    const u = uid();
    await h.api.begin((tx) => ensureWallets(tx, u));
    const src = { sourceType: 'TEST_GRANT', sourceId: newId(), transactionGroup: newId() };
    const [before] = await h.admin<{ balance: number }[]>`
      SELECT balance FROM economy.wallets WHERE user_id = ${u} AND currency = 'coins'`;
    const a = await h.api.begin((tx) => credit(tx, u, 'coins', 40, src));
    expect(a).toMatchObject({ delta: 40, balanceAfter: Number(before!.balance) + 40, replayed: false });
    const b = await h.api.begin((tx) => credit(tx, u, 'coins', 40, src));
    expect(b).toEqual({ ...a, replayed: true });

    await h.admin`UPDATE economy.wallets SET debt = 15 WHERE user_id = ${u} AND currency = 'gems'`;
    const [g0] = await h.admin<{ balance: number }[]>`
      SELECT balance FROM economy.wallets WHERE user_id = ${u} AND currency = 'gems'`;
    const c = await h.api.begin((tx) =>
      credit(tx, u, 'gems', 10, { sourceType: 'TEST_GRANT', sourceId: newId(), transactionGroup: newId() }),
    );
    expect(c.balanceAfter).toBe(Number(g0!.balance));
    const d = await h.api.begin((tx) =>
      credit(tx, u, 'gems', 10, { sourceType: 'TEST_GRANT', sourceId: newId(), transactionGroup: newId() }),
    );
    expect(d.balanceAfter).toBe(Number(g0!.balance) + 5);
    const [w] = await h.admin<{ debt: number }[]>`
      SELECT debt FROM economy.wallets WHERE user_id = ${u} AND currency = 'gems'`;
    expect(Number(w!.debt)).toBe(0);
    const [l] = await h.admin<{ debt_after: number }[]>`
      SELECT debt_after FROM economy.ledger WHERE user_id = ${u} AND currency = 'gems' ORDER BY id DESC LIMIT 1`;
    expect(Number(l!.debt_after)).toBe(0);

    await expect(
      h.api.begin((tx) =>
        credit(tx, uid(), 'coins', 1, { sourceType: 'TEST_GRANT', sourceId: newId(), transactionGroup: newId() }),
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('recordStats', () => {
  it('counts a game once across the three scopes and leaves other scopes alone', async () => {
    const u = uid();
    await call(h, 'GET', '/v1/me', { token: await token(h, u) });
    const delta = (mode: 'CLASSIC' | 'TOPIC', key: string) => ({
      userId: u,
      eventKey: key,
      mode,
      answerMode: 'MULTIPLE_CHOICE' as const,
      questions: 10,
      correct: 7,
      score: mode === 'CLASSIC' ? 1200 : null,
      levels: mode === 'CLASSIC' ? 3 : null,
      bestStreak: 4,
      playMs: 60_000,
    });
    const first = await h.api.begin((tx) => recordStats(tx, delta('TOPIC', 'run:a'), h.clock.now()));
    expect(await h.api.begin((tx) => recordStats(tx, delta('TOPIC', 'run:a'), h.clock.now()))).toEqual([]);
    await h.api.begin((tx) => recordStats(tx, delta('CLASSIC', 'run:b'), h.clock.now()));
    const rows = await h.admin<{ scope: string; games: number; questions: number; best_score: number | null }[]>`
      SELECT scope, games, questions, best_score FROM game.player_stats WHERE user_id = ${u} ORDER BY scope`;
    expect(
      rows.map((r) => [r.scope, r.games, r.questions, r.best_score === null ? null : Number(r.best_score)]),
    ).toEqual([
      ['ALL', 2, 20, 1200],
      ['CLASSIC', 1, 10, 1200],
      ['CLASSIC:MULTIPLE_CHOICE', 1, 10, 1200],
      ['TOPIC', 1, 10, null],
      ['TOPIC:MULTIPLE_CHOICE', 1, 10, null],
    ]);
    const held = await h.admin<{ award_id: string }[]>`SELECT award_id FROM game.player_awards WHERE user_id = ${u}`;
    expect(held.map((r) => r.award_id).sort()).toEqual(expect.arrayContaining(first));
  });
});

describe('packed planning records', () => {
  it('decodes ids and times packed by PostgreSQL exactly', async () => {
    const p = await import('../src/lib/packed');
    const ids = Array.from({ length: 7 }, () => [uid(), uid()] as const);
    const times = ids.map((_, i) => 1_765_000_000_000 + i * 12_345);
    const [r] = await h.admin<{ plan: string; exp: string }[]>`
      SELECT string_agg(encode(uuid_send(x.q) || uuid_send(x.f), 'base64'), '' ORDER BY x.o) AS plan,
             string_agg(encode(uuid_send(x.q) || uuid_send(x.f) || int8send(x.t), 'base64'), '' ORDER BY x.o) AS exp
      FROM unnest(${ids.map((i) => i[0])}::uuid[], ${ids.map((i) => i[1])}::uuid[], ${times}::bigint[])
        WITH ORDINALITY AS x(q, f, t, o)`;
    expect(p.unpackBase64(r!.plan, 32).map((b) => [p.uuidAt(b, 0), p.uuidAt(b, 16)])).toEqual(ids.map((i) => [...i]));
    expect(p.unpackBase64(r!.exp, 40).map((b) => [p.uuidAt(b, 0), p.uuidAt(b, 16), p.int64At(b, 32)])).toEqual(
      ids.map((i, n) => [i[0], i[1], times[n]]),
    );
    expect(p.unpackBase64('', 40)).toEqual([]);
  });
});

describe('packed candidate pool read', () => {
  it('returns the same rows and values as reading the columns', async () => {
    const { publishSynthetic } = await import('./helpers');
    const { poolRows, clearPoolCache } = await import('../src/services/plans');
    await publishSynthetic(h, { releaseId: 'r-pack-1', seq: 1 });
    const [some] = await h.admin<{ locale: string; region: string }[]>`
      SELECT locale, region FROM content.release_variants WHERE release_id = 'r-pack-1' LIMIT 1`;
    // make the edge values appear: no review date, a validity window on each side, volatile rows
    await h.admin`
      UPDATE content.release_variants SET
        verified_at = CASE WHEN ascii(variant_id::text) % 5 = 0 THEN NULL ELSE verified_at END,
        valid_from = CASE WHEN ascii(variant_id::text) % 7 = 1 THEN timestamptz '2026-12-01T00:00:00.123456Z' END,
        valid_to = CASE WHEN ascii(variant_id::text) % 7 = 2 THEN timestamptz '2027-01-01T00:00:00Z' END,
        volatile = ascii(variant_id::text) % 3 = 0
      WHERE release_id = 'r-pack-1'`;
    for (const answerMode of ['MULTIPLE_CHOICE', 'TEXT_ENTRY'] as const) {
      clearPoolCache();
      const f = { releaseId: 'r-pack-1', answerMode, locale: some!.locale, region: some!.region };
      const got = await poolRows(h.api, f);
      const want = await h.admin<Record<string, unknown>[]>`
        SELECT DISTINCT question_id, variant_id, fact_family_id, difficulty, category, valid_from, valid_to, verified_at, volatile
        FROM content.release_variants
        WHERE release_id = 'r-pack-1' AND answer_mode = ${answerMode} AND locale = ${f.locale} AND region = ${f.region}
        ORDER BY variant_id`;
      const ms = (d: unknown) => (d === null ? null : (d as Date).getTime());
      expect(got.length).toBeGreaterThan(0);
      expect(got).toEqual(
        want.map((r) => ({
          questionId: r.question_id,
          variantId: r.variant_id,
          factFamilyId: r.fact_family_id,
          difficulty: r.difficulty,
          category: r.category,
          validFrom: ms(r.valid_from),
          validTo: ms(r.valid_to),
          verifiedAt: ms(r.verified_at),
          volatile: r.volatile,
        })),
      );
      expect(got.some((r) => r.verifiedAt === null) && got.some((r) => r.validFrom !== null)).toBe(true);
    }
    clearPoolCache();
  });
});
