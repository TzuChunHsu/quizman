import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type postgres from 'postgres';
import { listMigrations, migrate, MIGRATIONS_DIR } from './migrate';
import { verifyDatabase, type CheckRow } from './verify';

/**
 * Planning and applying migrations on a hosted game database (docs/DEPLOYMENT_GATES.md). Pure rules first, so the
 * refusals are unit-tested; the CLI (hosted-cli.ts) and the db-migrate workflow only call these.
 */

export interface HostedPlan {
  /** Last applied 4-digit migration, or null on an empty database */
  appliedThrough: string | null;
  /** Migration file names that would be applied, in order */
  pending: string[];
  /** Reasons the plan must not run; empty means it may */
  problems: string[];
}

const prefix = (name: string) => name.slice(0, 4);

/**
 * What applying through `through` (a 4-digit prefix, default the newest file) would do, from the hosted ledger rows.
 * Refuses: an applied file whose checksum changed, an applied name that is not in the repo, a pending file that sorts
 * before an applied one (the hosted order would differ from every tested upgrade path), and an unknown `through`.
 */
export function planHosted(
  applied: { name: string; checksum: string }[],
  files: { name: string; checksum: string }[],
  through?: string,
): HostedPlan {
  const problems: string[] = [];
  const target = through ?? (files.length ? prefix(files.at(-1)!.name) : null);
  if (through !== undefined && !files.some((f) => prefix(f.name) === through))
    problems.push(`--through ${through} is not a migration in the repo`);
  const byName = new Map(applied.map((r) => [r.name, r.checksum]));
  for (const f of files) {
    const c = byName.get(f.name);
    if (c !== undefined && c !== f.checksum) problems.push(`${f.name} was modified after it was applied`);
  }
  for (const r of applied)
    if (!files.some((f) => f.name === r.name)) problems.push(`${r.name} is applied but not in the repo`);
  const appliedNames = applied.map((r) => r.name).sort();
  const last = appliedNames.at(-1) ?? null;
  const pending = files.filter((f) => !byName.has(f.name) && target !== null && prefix(f.name) <= target);
  for (const p of pending)
    if (last !== null && p.name < last) problems.push(`${p.name} is missing but sorts before applied ${last}`);
  return { appliedThrough: last ? prefix(last) : null, pending: pending.map((p) => p.name), problems };
}

/** The ledger rows of a database (empty when it has never been migrated). */
export async function readApplied(sql: postgres.Sql): Promise<{ name: string; checksum: string }[]> {
  const [t] = await sql<{ t: string | null }[]>`SELECT to_regclass('public.schema_migrations')::text AS t`;
  if (!t?.t) return [];
  return sql<{ name: string; checksum: string }[]>`SELECT name, checksum FROM public.schema_migrations ORDER BY name`;
}

/**
 * Apply exactly the planned migrations (each in its own transaction, as migrate() does), refusing when the database
 * no longer matches the plan that was rehearsed: `expected` must equal the pending list read now.
 */
export async function applyPlanned(sql: postgres.Sql, through: string, expected: string[]): Promise<string[]> {
  const files = listMigrations();
  const plan = planHosted(await readApplied(sql), files, through);
  if (plan.problems.length) throw new Error(`refused: ${plan.problems.join('; ')}`);
  if (plan.pending.join(',') !== expected.join(','))
    throw new Error(
      `refused: pending is ${plan.pending.join(', ') || 'nothing'}, rehearsed ${expected.join(', ') || 'nothing'}`,
    );
  const dir = mkdtempSync(join(tmpdir(), 'ka-hosted-'));
  try {
    for (const f of files.filter((x) => prefix(x.name) <= through))
      symlinkSync(join(MIGRATIONS_DIR, f.name), join(dir, f.name));
    return await migrate(sql, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The security checks after applying through `through`. Migrations after `through` are expected to be missing, so
 * only their absence is forgiven in migrations.match_repo; every other check must pass.
 */
/**
 * Checks about login roles and their settings, which live in the cluster, not in a pg_dump: a restored rehearsal
 * copy only has NOLOGIN stand-ins, so they are checked on the hosted database after applying instead.
 */
export const CLUSTER_ROLE_CHECKS = ['role.ka_api', 'role.quizman_api', 'role.quizman_api_timeouts'];

export async function verifyThrough(
  sql: postgres.Sql,
  through: string,
  { rehearsalCopy = false }: { rehearsalCopy?: boolean } = {},
): Promise<CheckRow[]> {
  const later = listMigrations()
    .filter((f) => prefix(f.name) > through)
    .map((f) => f.name);
  const rows = await verifyDatabase(sql);
  return rows.map((r) => {
    if (rehearsalCopy && !r.passed && CLUSTER_ROLE_CHECKS.includes(r.check_id))
      return { ...r, passed: true, detail: `skipped on the restored copy (cluster role): ${r.detail}` };
    if (r.check_id !== 'migrations.match_repo' || r.passed || later.length === 0) return r;
    const m = r.detail.match(/^missing: (.*); modified: none; not in repo: none$/);
    const missing = m?.[1] === 'none' ? [] : (m?.[1]?.split(', ') ?? null);
    return missing && missing.every((n) => later.includes(n)) ? { ...r, passed: true } : r;
  });
}
