/**
 * Hosted migration tooling (packages/db/src/hosted.ts, docs/DEPLOYMENT_GATES.md): the plan refuses anything that
 * would make the hosted order differ from the tested upgrade paths, and apply refuses when the database changed after
 * the rehearsal. Runs against a scratch database at the observed hosted floor (0040).
 */
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  applyPlanned,
  listMigrations,
  migrate,
  MIGRATIONS_DIR,
  planHosted,
  readApplied,
  verifyThrough,
  verifyDatabase,
} from '@ka/db/tooling';
import { connect, type Sql } from '@ka/db';
import { afterAll, describe, expect, it } from 'vitest';
import { withTestMigrationLock } from './helpers';

const ADMIN_URL = process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@127.0.0.1:54329/postgres';
const DB = 'ka_test_hosted_plan';
const files = listMigrations();
const f = (name: string, checksum = 'c') => ({ name, checksum });

describe('planHosted', () => {
  const repo = [f('0001_a.sql'), f('0002_b.sql'), f('0003_c.sql'), f('0005_e.sql')];
  it('lists the pending tail up to --through', () => {
    expect(planHosted([f('0001_a.sql')], repo)).toEqual({
      appliedThrough: '0001',
      pending: ['0002_b.sql', '0003_c.sql', '0005_e.sql'],
      problems: [],
    });
    expect(planHosted([f('0001_a.sql')], repo, '0003').pending).toEqual(['0002_b.sql', '0003_c.sql']);
    expect(planHosted([], repo).appliedThrough).toBeNull();
    expect(planHosted(repo, repo).pending).toEqual([]);
  });
  it('refuses a modified, unknown or out-of-order migration and an unknown --through', () => {
    expect(planHosted([f('0001_a.sql', 'x')], repo).problems).toEqual(['0001_a.sql was modified after it was applied']);
    expect(planHosted([f('0001_a.sql'), f('0004_z.sql')], repo).problems).toContain(
      '0004_z.sql is applied but not in the repo',
    );
    expect(planHosted([f('0001_a.sql'), f('0003_c.sql')], repo).problems).toEqual([
      '0002_b.sql is missing but sorts before applied 0003_c.sql',
    ]);
    expect(planHosted([f('0001_a.sql')], repo, '0004').problems).toEqual([
      '--through 0004 is not a migration in the repo',
    ]);
  });
});

describe('hosted apply on a 0040 database', () => {
  let adm: Sql | undefined;
  afterAll(async () => adm?.end());

  it('applies exactly the rehearsed list, refuses a drifted one, and passes the security checks', async () => {
    const root = connect({ url: ADMIN_URL, max: 1 });
    const dir = mkdtempSync(join(tmpdir(), 'ka-hosted-plan-'));
    try {
      await withTestMigrationLock(async () => {
        await root.unsafe(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
        await root.unsafe(`CREATE DATABASE ${DB}`);
      });
      for (const m of files.filter((x) => x.name.slice(0, 4) <= '0040'))
        symlinkSync(join(MIGRATIONS_DIR, m.name), join(dir, m.name));
      adm = connect({ url: ADMIN_URL.replace(/\/[^/]*$/, `/${DB}`), max: 1 });
      await withTestMigrationLock(() => migrate(adm!, dir));
    } finally {
      await root.end();
      rmSync(dir, { recursive: true, force: true });
    }
    const plan = planHosted(await readApplied(adm!), files);
    expect(plan.appliedThrough).toBe('0040');
    expect(plan.pending.at(-1)).toBe(files.at(-1)!.name);
    const latest = files.at(-1)!.name.slice(0, 4);
    // a rehearsal that saw a different pending list (the database moved since) is refused before anything runs
    await expect(applyPlanned(adm!, latest, plan.pending.slice(1))).rejects.toThrow(/refused: pending is/);
    expect((await readApplied(adm!)).at(-1)!.name.slice(0, 4)).toBe('0040');
    // through an intermediate migration: the later ones stay pending and are forgiven only as "missing"
    const toMid = planHosted(await readApplied(adm!), files, '0050').pending;
    const mid = await withTestMigrationLock(() => applyPlanned(adm!, '0050', toMid));
    expect(mid.at(-1)!.startsWith('0050')).toBe(true);
    const midChecks = await verifyThrough(adm!, '0050');
    expect(midChecks.find((r) => r.check_id === 'migrations.match_repo')?.passed).toBe(true);
    expect((await verifyDatabase(adm!)).find((r) => r.check_id === 'migrations.match_repo')?.passed).toBe(false);
    const rest = planHosted(await readApplied(adm!), files).pending;
    const all = await withTestMigrationLock(() => applyPlanned(adm!, latest, rest));
    expect(all.at(-1)).toBe(files.at(-1)!.name);
    const checks = await verifyThrough(adm!, latest);
    const failed = checks.filter((r) => !r.passed && !r.check_id.startsWith('role.'));
    expect(failed).toEqual([]);
    expect(planHosted(await readApplied(adm!), files).pending).toEqual([]);
  });
});
