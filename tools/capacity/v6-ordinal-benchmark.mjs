/**
 * Use a NEW disposable local PostgreSQL cluster (Unix socket or loopback TCP). Set cluster_name=quizman-v6-ordinal-bench.
 * node tools/capacity/v6-ordinal-benchmark.mjs /tmp/your-socket 5432 [10000,100000,500000,1000000]
 * Diagnostic-only WASM alternative: --pglite /absolute/path/to/pglite/dist/index.js [sizes].
 * Builds the unchanged 0042 catalog against synthetic membership, then an equivalent
 * integer-key catalog. Successful runs drop the schema. Do not point at an existing app DB.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';

const postgres = createRequire(new URL('../../packages/db/package.json', import.meta.url))('postgres');
const [socket, rawPort, scales = '10000,100000,500000,1000000'] = process.argv.slice(2);
const embedded = socket === '--pglite';
const loopback = socket === '--loopback';
if (!embedded && ((!loopback && !socket?.startsWith('/tmp/')) || !/^\d{1,5}$/.test(rawPort ?? ''))) {
  throw new Error('Supply a disposable PostgreSQL Unix socket under /tmp or --loopback, then the port');
}
const sizes = scales.split(',').map(Number);
if (sizes.some((n) => !Number.isSafeInteger(n) || n < 100 || n > 10_000_000)) throw new Error('Invalid scale');
let sql;
if (embedded) {
  // Optional diagnostic only. Import path is explicit; this adds no project dependency.
  const { PGlite } = await import(rawPort);
  const db = new PGlite();
  sql = Object.assign(
    async (parts, ...values) =>
      (
        await db.query(
          parts.reduce((q, p, i) => q + (i ? '$' + i : '') + p, ''),
          values,
        )
      ).rows,
    {
      unsafe: async (query) => (await db.exec(query)).at(-1).rows,
      begin: async (fn) => {
        await db.exec('BEGIN');
        try {
          const result = await fn(sql);
          await db.exec('COMMIT');
          return result;
        } catch (error) {
          await db.exec('ROLLBACK');
          throw error;
        }
      },
      end: () => db.close(),
    },
  );
} else {
  sql = postgres({
    host: loopback ? '127.0.0.1' : socket,
    ssl: false,
    port: Number(rawPort),
    user: process.env.USER,
    database: 'postgres',
    max: 1,
  });
}
const migration = readFileSync(
  new URL('../../supabase/migrations/0042_release_selection_ordinals.sql', import.meta.url),
  'utf8',
);
const b = ['selection_ordinal_cells', 'selection_ordinals', 'selection_ordinal_families'];
const c = ['bench_pools', 'bench_cells', 'bench_slots', 'bench_families'];

async function timed(label, work) {
  const [{ lsn }] = embedded ? [{}] : await sql`select pg_current_wal_insert_lsn()::text lsn`;
  const start = performance.now();
  await work();
  const ms = performance.now() - start;
  const [{ wal }] = embedded
    ? [{ wal: null }]
    : await sql`select pg_wal_lsn_diff(pg_current_wal_insert_lsn(), ${lsn}::pg_lsn)::float8 wal`;
  return { label, ms, wal };
}

// Batch point lookups for one pool over every stratum. This measures only catalog
// retrieval, not eligibility, exposure, sampling or end-to-end matchmaking.
async function probe(query, slots, sampleCount = 30) {
  const durations = [];
  let rows;
  for (let i = 0; i <= sampleCount; i++) {
    const start = performance.now();
    rows = await query(slots[i % slots.length]);
    if (i > 0) durations.push(performance.now() - start);
  }
  durations.sort((a, b) => a - b);
  const percentile = (p) => durations[Math.ceil(p * durations.length) - 1];
  return { p50Ms: percentile(0.5), p95Ms: percentile(0.95), p99Ms: percentile(0.99), rows: rows.length };
}

try {
  const [{ fresh }] = await sql`select to_regnamespace('content') is null
    and to_regrole('ka_api') is null
    and current_setting('cluster_name') = 'quizman-v6-ordinal-bench'
    and case when ${loopback}::boolean then inet_server_addr() = '127.0.0.1'::inet
      and current_setting('listen_addresses') = '127.0.0.1'
      else inet_server_addr() is null and current_setting('listen_addresses') = '' end as fresh`;
  if (!fresh && !embedded)
    throw new Error(
      'Not a marked disposable local cluster (check cluster_name, listen_addresses, and existing QuizMan objects)',
    );
  await sql.begin(async (tx) => {
    await tx.unsafe(`
      CREATE ROLE ka_api NOLOGIN;
      CREATE SCHEMA content;
      SET LOCAL search_path = content, public;
      CREATE TABLE releases (release_id text PRIMARY KEY, summary jsonb NOT NULL, verified_at timestamptz);
      INSERT INTO releases VALUES ('quizman-v6-synthetic-release-000000000001', '{}', now());
      CREATE TABLE release_variants (release_id text, answer_mode text, locale text, region text, difficulty text,
        category text, fact_family_id uuid, variant_id uuid);`);
    await tx.unsafe(migration);
    await tx.unsafe(`
      CREATE TABLE bench_pools (pool_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        release_id text NOT NULL REFERENCES releases, answer_mode text NOT NULL, locale text NOT NULL, region text NOT NULL,
        UNIQUE (release_id, answer_mode, locale, region));
      CREATE TABLE bench_cells (cell_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        pool_id integer NOT NULL REFERENCES bench_pools, difficulty text NOT NULL, category text NOT NULL,
        population integer NOT NULL CHECK (population > 0), UNIQUE (pool_id, difficulty, category));
      CREATE TABLE bench_slots (cell_id integer NOT NULL REFERENCES bench_cells,
        ordinal integer NOT NULL CHECK (ordinal >= 0), fact_family_id uuid NOT NULL, PRIMARY KEY (cell_id, ordinal));
      CREATE TABLE bench_families (pool_id integer NOT NULL REFERENCES bench_pools, fact_family_id uuid NOT NULL,
        variant_count integer NOT NULL CHECK (variant_count > 0), variant_ids uuid[] NOT NULL,
        CHECK (cardinality(variant_ids) = CASE WHEN variant_count <= 64 THEN variant_count ELSE 0 END),
        PRIMARY KEY (pool_id, fact_family_id));`);
  });
  try {
    for (const n of sizes) {
      await sql.unsafe(`TRUNCATE ${[...c, ...b, 'release_variants'].map((t) => 'content.' + t).join(',')}`);
      // Both modes, one language, one market, shared families across categories/difficulties,
      // and one family above the 64-member overflow threshold. All catalog input is identical.
      await sql`INSERT INTO content.release_variants
        SELECT 'quizman-v6-synthetic-release-000000000001',
          (ARRAY['MULTIPLE_CHOICE', 'TEXT_ENTRY'])[1+g%2], 'zh-TW', 'TW',
          (ARRAY['EASY','NORMAL','HARD'])[1+g%3], 'category-' || (g%7)::text,
          md5('family-' || CASE WHEN g <= 140 THEN 0 ELSE (g-140)/3 END)::uuid,
          md5('variant-' || g)::uuid FROM generate_series(1, ${n}::integer) g`;
      await sql`ANALYZE content.release_variants`;
      const baseline = await timed(
        '0042',
        () => sql`SELECT content.rebuild_selection_ordinals('quizman-v6-synthetic-release-000000000001')`,
      );
      const compact = await timed('integer keys', () =>
        sql.begin(async (tx) => {
          await tx.unsafe(`
          INSERT INTO content.bench_pools(release_id,answer_mode,locale,region)
          SELECT DISTINCT release_id,answer_mode,locale,region FROM content.release_variants;
          CREATE TEMP TABLE bench_members ON COMMIT DROP AS
          SELECT p.pool_id,r.difficulty,r.category,r.fact_family_id,r.variant_id
          FROM content.release_variants r JOIN content.bench_pools p USING (release_id,answer_mode,locale,region);
          INSERT INTO content.bench_families
          SELECT pool_id,fact_family_id,count(*)::int,
                 CASE WHEN count(*) <= 64 THEN array_agg(variant_id ORDER BY variant_id) ELSE ARRAY[]::uuid[] END
          FROM bench_members GROUP BY pool_id,fact_family_id;
          CREATE TEMP TABLE bench_unique ON COMMIT DROP AS
          SELECT DISTINCT pool_id,difficulty,category,fact_family_id FROM bench_members;
          INSERT INTO content.bench_cells(pool_id,difficulty,category,population)
          SELECT pool_id,difficulty,category,count(*)::int FROM bench_unique GROUP BY pool_id,difficulty,category;
          INSERT INTO content.bench_slots
          SELECT c.cell_id,(row_number() OVER (PARTITION BY c.cell_id ORDER BY u.fact_family_id)-1)::int,u.fact_family_id
          FROM bench_unique u JOIN content.bench_cells c USING (pool_id,difficulty,category)
          ORDER BY c.cell_id,u.fact_family_id;`);
        }),
      );
      // Exact bi-directional comparison: same per-cell ordinal, same family membership, same overflow marker.
      const [{ mismatch }] = await sql.unsafe(`
        WITH base AS (SELECT release_id,answer_mode,locale,region,difficulty,category,ordinal,fact_family_id
             FROM content.selection_ordinals),
        compact AS (SELECT release_id,answer_mode,locale,region,difficulty,category,ordinal,fact_family_id
             FROM content.bench_slots JOIN content.bench_cells USING (cell_id) JOIN content.bench_pools USING (pool_id)),
        base_f AS (SELECT * FROM content.selection_ordinal_families),
        compact_f AS (SELECT release_id,answer_mode,locale,region,fact_family_id,variant_count,variant_ids
             FROM content.bench_families JOIN content.bench_pools USING(pool_id)),
        base_c AS (SELECT * FROM content.selection_ordinal_cells),
        compact_c AS (SELECT release_id,answer_mode,locale,region,difficulty,category,population
             FROM content.bench_cells JOIN content.bench_pools USING(pool_id))
        SELECT EXISTS ((SELECT * FROM base EXCEPT SELECT * FROM compact) UNION ALL
          (SELECT * FROM compact EXCEPT SELECT * FROM base)) OR
          EXISTS ((SELECT * FROM base_f EXCEPT SELECT * FROM compact_f) UNION ALL
          (SELECT * FROM compact_f EXCEPT SELECT * FROM base_f)) OR
          EXISTS ((SELECT * FROM base_c EXCEPT SELECT * FROM compact_c) UNION ALL
          (SELECT * FROM compact_c EXCEPT SELECT * FROM base_c)) AS mismatch`);
      if (mismatch) throw new Error('The catalogs are not equivalent');
      for (const table of [...b, ...c]) await sql.unsafe('ANALYZE content.' + table);
      const batchedSlots = Array.from({ length: 31 }, (_, index) =>
        JSON.stringify(
          ['EASY', 'NORMAL', 'HARD'].flatMap((d) =>
            Array.from({ length: 7 }, (_, category) =>
              Array.from({ length: 8 }, (_, i) => ({
                d,
                c: 'category-' + category,
                o: (index * 413 + i * 113) % Math.max(10, Math.floor(n / 70)),
              })),
            ).flat(),
          ),
        ),
      );
      baseline.lookup = await probe(
        (batch) => sql`
        SELECT r.difficulty, r.category, r.ordinal, r.fact_family_id, f.variant_count, f.variant_ids
        FROM jsonb_to_recordset(${batch}::text::jsonb) s(d text,c text,o int)
        JOIN content.selection_ordinals r ON (r.difficulty,r.category,r.ordinal)=(s.d,s.c,s.o)
        JOIN content.selection_ordinal_families f USING (release_id,answer_mode,locale,region,fact_family_id)
        WHERE r.release_id='quizman-v6-synthetic-release-000000000001' AND r.answer_mode='MULTIPLE_CHOICE'
          AND r.locale='zh-TW' AND r.region='TW'`,
        batchedSlots,
      );
      compact.lookup = await probe(
        (batch) => sql`
        SELECT c.difficulty, c.category, r.ordinal, r.fact_family_id, f.variant_count, f.variant_ids
        FROM jsonb_to_recordset(${batch}::text::jsonb) s(d text,c text,o int)
        JOIN content.bench_cells c ON (c.difficulty,c.category)=(s.d,s.c)
        JOIN content.bench_pools p USING(pool_id)
        JOIN content.bench_slots r ON r.cell_id=c.cell_id AND r.ordinal=s.o
        JOIN content.bench_families f ON f.pool_id=p.pool_id AND f.fact_family_id=r.fact_family_id
        WHERE p.release_id='quizman-v6-synthetic-release-000000000001' AND p.answer_mode='MULTIPLE_CHOICE'
          AND p.locale='zh-TW' AND p.region='TW'`,
        batchedSlots,
      );
      if (baseline.lookup.rows !== compact.lookup.rows) throw new Error('Batched lookup row count mismatch');
      const bytes = await sql`SELECT relname,pg_relation_size(oid)::float8 heap,
          pg_indexes_size(oid)::float8 indexes,COALESCE(pg_total_relation_size(reltoastrelid),0)::float8 toast,
          pg_total_relation_size(oid)::float8 total
        FROM pg_class WHERE relnamespace='content'::regnamespace AND relname=ANY(${[...b, ...c]}::text[]) ORDER BY relname`;
      for (const [m, names] of [
        [baseline, b],
        [compact, c],
      ]) {
        m.relations = bytes.filter((x) => names.includes(x.relname));
        m.total = m.relations.reduce((sum, x) => sum + x.total, 0);
      }
      console.log(
        JSON.stringify({
          engine: embedded ? 'PGlite diagnostic' : 'native PostgreSQL',
          size: n,
          baseline,
          compact,
          savings: 1 - compact.total / baseline.total,
          equivalent: true,
        }),
      );
    }
  } finally {
    await sql.unsafe('DROP SCHEMA content CASCADE; DROP ROLE ka_api');
  }
} finally {
  await sql.end();
}
