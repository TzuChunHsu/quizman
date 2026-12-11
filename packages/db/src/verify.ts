import type postgres from 'postgres';
import { listMigrations, MIGRATIONS_DIR } from './migrate';
import { readSecurityChecks } from './bundle';

export interface CheckRow {
  check_id: string;
  passed: boolean;
  detail: string;
}

/**
 * Runs supabase/checks/security_validation.sql and compares public.schema_migrations with the files in the repo.
 * Needs a role that can read the catalogs and the migration ledger (the migrator / project owner), not the runtime role.
 */
export async function verifyDatabase(sql: postgres.Sql, dir = MIGRATIONS_DIR): Promise<CheckRow[]> {
  const rows = [...(await sql.unsafe<CheckRow[]>(readSecurityChecks()))];
  const applied = new Map(
    (await sql<{ name: string; checksum: string }[]>`SELECT name, checksum FROM public.schema_migrations`).map((r) => [
      r.name,
      r.checksum,
    ]),
  );
  const files = listMigrations(dir);
  const missing = files.filter((f) => !applied.has(f.name)).map((f) => f.name);
  const changed = files.filter((f) => applied.has(f.name) && applied.get(f.name) !== f.checksum).map((f) => f.name);
  const unknown = [...applied.keys()].filter((n) => !files.some((f) => f.name === n));
  rows.push({
    check_id: 'migrations.match_repo',
    passed: missing.length === 0 && changed.length === 0 && unknown.length === 0,
    detail: `missing: ${missing.join(', ') || 'none'}; modified: ${changed.join(', ') || 'none'}; not in repo: ${unknown.join(', ') || 'none'}`,
  });
  return rows;
}
