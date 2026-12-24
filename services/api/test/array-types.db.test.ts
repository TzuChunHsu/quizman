/** packages/db/src/array-types.ts: known array types instead of a catalogue query on every connection. */
import { ARRAY_TYPES, connect, postgres } from '@ka/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startWireProxy, type WireProxy } from '../bench/wire-proxy';
import { ADMIN_URL, setup, type Harness } from './helpers';

let h: Harness;
let proxy: WireProxy;
beforeAll(async () => {
  h = await setup('array_types');
  const url = new URL(ADMIN_URL);
  proxy = await startWireProxy({ targetHost: url.hostname, targetPort: Number(url.port || 5432) });
});
afterAll(async () => {
  await proxy?.close();
  await h?.close();
});

describe('array types without a catalogue query', () => {
  it('lists the ids PostgreSQL uses', async () => {
    const rows = await h.admin<{ oid: number; typname: string }[]>`
      SELECT oid::int, typname::text FROM pg_catalog.pg_type WHERE oid = ANY(${Object.keys(ARRAY_TYPES).map(Number)}::int[])`;
    expect(Object.fromEntries(rows.map((r) => [r.oid, r.typname]))).toEqual(
      Object.fromEntries(Object.entries(ARRAY_TYPES).map(([oid, t]) => [oid, t.name])),
    );
  });

  it('covers every array column of the schema', async () => {
    const rows = await h.admin<{ column: string; oid: number }[]>`
      SELECT n.nspname || '.' || c.relname || '.' || a.attname AS column, t.oid::int
      FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_type t ON t.oid = a.atttypid
      WHERE t.typcategory = 'A' AND a.attnum > 0 AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')`;
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.filter((r) => !(r.oid in ARRAY_TYPES))).toEqual([]);
  });

  it('writes and reads arrays like the driver does with the catalogue', async () => {
    const theirs = postgres(ADMIN_URL, { max: 1, prepare: false, onnotice: () => {} });
    const ours = connect({ url: ADMIN_URL, max: 1 });
    const words = ['a', '', 'NULL', 'null', '{x}', 'a,b', 'q"uote', 'back\\slash', ' 空白 ', "it's", '題\n目'];
    const ask = (sql: typeof ours) =>
      Promise.all([
        sql`SELECT ${words}::text[] AS w, ${[]}::text[] AS none, ${[1, -2, 3]}::int[] AS n, ARRAY[true, false] AS b`,
        sql`SELECT ${[0.5, 1e21]}::float8[] AS f, ${['1.10', '2']}::numeric[] AS d, ${['(0,1)', '(7,12)']}::tid[] AS t`,
        sql`SELECT ${['2026-12-24T01:02:03.456Z']}::timestamptz[] AS at, ${['2026-12-24']}::date[] AS day`,
        sql`SELECT ARRAY[[1, 2], [3, 4]] AS nested, '{}'::uuid[] AS ids`,
        sql`SELECT array_agg(x ORDER BY x) AS big FROM (VALUES (1::int), (2)) v(x)`,
        sql`SELECT ${[crypto.randomUUID()].map(() => '6f1c0f0e-5b0a-4a53-9a51-5f8f4f0f2c11')}::uuid[] AS u`,
        sql`SELECT ${'{a,b}'}::text[] AS literal, ARRAY['{"a": 1}'::jsonb] AS j`,
      ]);
    try {
      expect((await ask(ours)).map((r) => [...r])).toEqual((await ask(theirs)).map((r) => [...r]));
      expect((await ours`SELECT ${[1, 2 ** 40]}::bigint[] AS big`)[0]).toEqual({ big: [1, 2 ** 40] });
      // the driver reads these as [1, NaN, 3] and [true, false]
      expect((await ours`SELECT ARRAY[1, NULL, 3] AS n, ARRAY[true, NULL] AS b, ARRAY['NULL', NULL] AS t`)[0]).toEqual({
        n: [1, null, 3],
        b: [true, null],
        t: ['NULL', null],
      });
      await expect(ours`SELECT ARRAY[9007199254740993::bigint] AS big`).rejects.toThrow('out of safe range');
    } finally {
      await theirs.end();
      await ours.end();
    }
  });

  it('asks a new connection nothing but the query itself', async () => {
    const url = new URL(ADMIN_URL);
    url.hostname = '127.0.0.1';
    url.port = String(proxy.port);
    const sql = connect({ url: url.toString(), max: 1 });
    proxy.reset();
    await sql`SELECT ${['a']}::text[] AS a`;
    expect(proxy.snapshot().roundTrips).toBe(1);
    await sql.end();
  });
});
