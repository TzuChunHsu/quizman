/**
 * Database architecture V6 (DB-01..DB-12): schema, privilege and query-plan contracts on real PostgreSQL.
 *
 * These checks pin the decisions recorded in docs/DATABASE_ARCHITECTURE_V6.md so a later migration cannot quietly
 * reverse them: the ordinal catalog stays read-only and forced-RLS for the API, its hot lookups and the exposure
 * reads are served by primary keys (DB-01, DB-03), the retired timestamp index is gone (0043), quote foreign keys
 * and the archive locator are kept (DB-08, DB-10), and receipt replay evidence stays in the hot table (DB-05/06).
 * Plans are checked with sequential scans disabled, which proves an index can serve the predicate; it says nothing
 * about hosted latency.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '@ka/db';
import { setup, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => {
  h = await setup('v6_db_contract');
});
afterAll(async () => {
  await h?.close();
});

type PlanNode = { 'Node Type': string; 'Index Name'?: string; 'Relation Name'?: string; Plans?: PlanNode[] };

function walk(node: PlanNode, out: PlanNode[] = []): PlanNode[] {
  out.push(node);
  for (const child of node.Plans ?? []) walk(child, out);
  return out;
}

/** Plan a statement with sequential scans disabled and return every node that touches `relation`. */
async function planNodes(sql: Sql, statement: string, relation: string): Promise<PlanNode[]> {
  return sql.begin(async (tx) => {
    await tx.unsafe('SET LOCAL enable_seqscan = off');
    await tx.unsafe('SET LOCAL enable_bitmapscan = off');
    const [row] = await tx.unsafe<{ 'QUERY PLAN': [{ Plan: PlanNode }] }[]>(`EXPLAIN (FORMAT JSON) ${statement}`);
    return walk(row!['QUERY PLAN'][0].Plan).filter((n) => n['Relation Name'] === relation);
  }) as Promise<PlanNode[]>;
}

const ORDINAL_TABLES = ['selection_ordinal_cells', 'selection_ordinals', 'selection_ordinal_families'];

describe('DB-01 ordinal catalog (0042) stays opt-in, read-only and forced-RLS for the API', () => {
  it('enables and forces RLS on every catalog table', async () => {
    const rows = await h.admin<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }[]>`
      SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'content' AND c.relname = ANY(${ORDINAL_TABLES})
      ORDER BY c.relname
    `;
    expect(rows.map((r) => r.relname).sort()).toEqual([...ORDINAL_TABLES].sort());
    for (const r of rows) expect([r.relname, r.relrowsecurity, r.relforcerowsecurity]).toEqual([r.relname, true, true]);
  });

  it('grants the API role SELECT only and keeps the rebuild function away from it', async () => {
    for (const table of ORDINAL_TABLES) {
      const [p] = await h.admin<{ sel: boolean; ins: boolean; upd: boolean; del: boolean; trunc: boolean }[]>`
        SELECT has_table_privilege('ka_api', ${'content.' + table}, 'SELECT') AS sel,
               has_table_privilege('ka_api', ${'content.' + table}, 'INSERT') AS ins,
               has_table_privilege('ka_api', ${'content.' + table}, 'UPDATE') AS upd,
               has_table_privilege('ka_api', ${'content.' + table}, 'DELETE') AS del,
               has_table_privilege('ka_api', ${'content.' + table}, 'TRUNCATE') AS trunc
      `;
      expect([table, p]).toEqual([table, { sel: true, ins: false, upd: false, del: false, trunc: false }]);
    }
    const [f] = await h.admin<{ api: boolean; anyone: boolean }[]>`
      SELECT has_function_privilege('ka_api', 'content.rebuild_selection_ordinals(text)', 'EXECUTE') AS api,
             has_function_privilege('public', 'content.rebuild_selection_ordinals(text)', 'EXECUTE') AS anyone
    `;
    expect(f).toEqual({ api: false, anyone: false });
  });

  it('is empty after migration: nothing is populated automatically', async () => {
    const [c] = await h.admin<{ n: number }[]>`
      SELECT (SELECT count(*) FROM content.selection_ordinal_cells)
           + (SELECT count(*) FROM content.selection_ordinals)
           + (SELECT count(*) FROM content.selection_ordinal_families) AS n
    `;
    expect(Number(c!.n)).toBe(0);
  });

  it('serves the slot draw and the family lookup from their primary keys', async () => {
    const slot = await planNodes(
      h.admin,
      `SELECT fact_family_id FROM content.selection_ordinals
       WHERE release_id = 'r' AND answer_mode = 'MC' AND locale = 'zh-TW' AND region = 'TW'
         AND difficulty = 'EASY' AND category = 'c' AND ordinal = 3`,
      'selection_ordinals',
    );
    expect(slot.map((n) => n['Index Name'])).toEqual(['selection_ordinals_pkey']);
    const family = await planNodes(
      h.admin,
      `SELECT variant_ids FROM content.selection_ordinal_families
       WHERE release_id = 'r' AND answer_mode = 'MC' AND locale = 'zh-TW' AND region = 'TW'
         AND fact_family_id = '00000000-0000-0000-0000-000000000001'`,
      'selection_ordinal_families',
    );
    expect(family.map((n) => n['Index Name'])).toEqual(['selection_ordinal_families_pkey']);
  });
});

describe('DB-03 exposure stores keep their primary-key read path without the retired index (0043)', () => {
  it('no longer has the timestamp index and still keeps updated_at for inspection', async () => {
    const idx = await h.admin<{ indexname: string }[]>`
      SELECT indexname FROM pg_indexes WHERE schemaname = 'game' AND tablename = 'player_long_term_exposures'
    `;
    expect(idx.map((i) => i.indexname)).toEqual(['player_long_term_exposures_pkey']);
    const [col] = await h.admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM information_schema.columns
      WHERE table_schema = 'game' AND table_name = 'player_long_term_exposures' AND column_name = 'updated_at'
    `;
    expect(col!.n).toBe(1);
  });

  it('reads a player bitmap and a batch of players by primary key', async () => {
    const single = await planNodes(
      h.admin,
      `SELECT payload FROM game.player_long_term_exposures
       WHERE user_id = '00000000-0000-0000-0000-000000000001'::uuid AND segment_id = ANY('{0,1,2}'::integer[])`,
      'player_long_term_exposures',
    );
    expect(single.map((n) => n['Index Name'])).toEqual(['player_long_term_exposures_pkey']);
    const batch = await planNodes(
      h.admin,
      `SELECT payload FROM game.player_long_term_exposures
       WHERE user_id = ANY('{00000000-0000-0000-0000-000000000001,00000000-0000-0000-0000-000000000002}'::uuid[])
         AND segment_id = ANY('{0}'::integer[])`,
      'player_long_term_exposures',
    );
    expect(batch.map((n) => n['Index Name'])).toEqual(['player_long_term_exposures_pkey']);
    const ids = await planNodes(
      h.admin,
      `SELECT exposure_id FROM game.fact_family_exposure_ids WHERE fact_family_id = ANY('{a,b}'::text[])`,
      'fact_family_exposure_ids',
    );
    expect(ids).toHaveLength(1);
    expect(ids[0]!['Index Name']).toMatch(/fact_family_id_key$/);
  });

  it('keeps the exposure tables forced-RLS and denies the API role TRUNCATE', async () => {
    for (const table of ['player_long_term_exposures', 'fact_family_exposure_ids']) {
      const [r] = await h.admin<{ force: boolean; trunc: boolean }[]>`
        SELECT c.relforcerowsecurity AS force, has_table_privilege('ka_api', ${'game.' + table}, 'TRUNCATE') AS trunc
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'game' AND c.relname = ${table}
      `;
      expect([table, r]).toEqual([table, { force: true, trunc: false }]);
    }
  });
});

describe('DB-08 quote foreign keys are kept', () => {
  it('every consumer of an economy quote still references it, uniquely and without cascade', async () => {
    const rows = await h.admin<{ quote: string; consumer: string; on_delete: string; unique_cols: boolean }[]>`
      SELECT q.relname AS quote, t.relname AS consumer, con.confdeltype::text AS on_delete,
             EXISTS (
               SELECT 1 FROM pg_constraint u
               WHERE u.conrelid = con.conrelid AND u.contype IN ('u', 'p') AND u.conkey = con.conkey
             ) AS unique_cols
      FROM pg_constraint con
      JOIN pg_class q ON q.oid = con.confrelid
      JOIN pg_class t ON t.oid = con.conrelid
      JOIN pg_namespace n ON n.oid = q.relnamespace
      WHERE con.contype = 'f' AND n.nspname = 'economy'
        AND q.relname IN ('entry_quotes', 'credit_exchange_quotes', 'price_quotes')
      ORDER BY 1, 2
    `;
    const quotes = new Set(rows.map((r) => r.quote));
    expect([...quotes].sort()).toEqual(['credit_exchange_quotes', 'entry_quotes', 'price_quotes']);
    for (const r of rows) {
      // a = NO ACTION, r = RESTRICT: deleting a used quote fails instead of erasing the consumer's link.
      expect(['a', 'r']).toContain(r.on_delete);
      expect([r.consumer, r.unique_cols]).toEqual([r.consumer, true]);
    }
  });

  it('refuses to delete a used price quote while its shop order exists', async () => {
    const code = await h.admin
      .begin(async (tx) => {
        const [q] = await tx<{ id: string }[]>`
          INSERT INTO economy.price_quotes (quote_id, user_id, item_id, release_id, currency, price, price_version,
                                            expires_at, used_at)
          VALUES (gen_random_uuid(), gen_random_uuid(), 'contract.item', 'contract.release', 'COIN', 10, 1,
                  now() - interval '1 day', now() - interval '2 days')
          RETURNING quote_id::text AS id
        `;
        await tx`INSERT INTO economy.shop_orders (quote_id, user_id, item_id, currency, price)
                 SELECT quote_id, user_id, item_id, currency, price FROM economy.price_quotes WHERE quote_id = ${q!.id}::uuid`;
        await tx`DELETE FROM economy.price_quotes WHERE quote_id = ${q!.id}::uuid`;
        return 'deleted';
      })
      .catch((e: { code?: string }) => e.code ?? 'error');
    expect(code).toBe('23503');
  });
});

describe('DB-10 legacy answer-archive locator is retained', () => {
  it('keeps ops.archive_batches with its object locator and checksum columns', async () => {
    const cols = await h.admin<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'ops' AND table_name = 'archive_batches'
    `;
    const names = new Set(cols.map((c) => c.column_name));
    for (const c of ['batch_id', 'object_key', 'content_sha256', 'row_count', 'status'])
      expect(names.has(c)).toBe(true);
  });
});

describe('DB-05/DB-06 receipt shadow stays out of the deploy bundle', () => {
  it('creates no shadow receipt table and no cutover function in a migrated database', async () => {
    const rows = await h.admin<{ name: string }[]>`
      SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND c.relname ILIKE '%receipt%shadow%'
      UNION ALL
      SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND p.proname ILIKE '%receipt%shadow%'
    `;
    expect(rows).toEqual([]);
  });
});
