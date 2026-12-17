/**
 * Hosted game-database migrations, in three steps the db-migrate workflow runs in order (docs/DEPLOYMENT_GATES.md):
 *
 *   plan      read public.schema_migrations and print what would be applied; refuse a modified, unknown or
 *             out-of-order migration
 *   rehearse  take a consistent pg_dump, restore it into a private scratch cluster and compare every table (the
 *             backup's restore test), apply the pending migrations to that copy and run the security checks on it,
 *             then keep the dump only encrypted for the Owner's backup public key (BACKUP_PUBLIC_KEY)
 *   apply     apply exactly the rehearsed migrations to the hosted database (refused if anything changed since the
 *             rehearsal), run the security checks, and print the new ledger entry
 *
 * The connection is MIGRATOR_DATABASE_URL (a short-lived migrator credential, never the runtime role). Nothing here
 * deletes data: migrations are forward-only and each runs in its own transaction.
 *
 *   node --import tsx src/hosted-cli.ts plan [--through 0053]
 *   node --import tsx src/hosted-cli.ts rehearse --out DIR [--through 0053] [--pg-bin /usr/lib/postgresql/17/bin]
 *   node --import tsx src/hosted-cli.ts apply --through 0053 --expect 0041_x.sql,0042_y.sql
 */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from './index';
import { listMigrations, migrate, MIGRATIONS_DIR } from './migrate';
import { applyPlanned, planHosted, readApplied, verifyThrough } from './hosted';

const [mode, ...argv] = process.argv.slice(2);
const opt = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const url = process.env.MIGRATOR_DATABASE_URL;
if (!url) {
  console.error('Set MIGRATOR_DATABASE_URL (short-lived migrator credential; never the runtime API role).');
  process.exit(1);
}
const files = listMigrations();
const through = opt('through') ?? files.at(-1)!.name.slice(0, 4);
if (!/^\d{4}$/.test(through)) {
  console.error('--through must be a 4-digit migration');
  process.exit(1);
}

function printChecks(rows: { check_id: string; passed: boolean; detail: string }[]) {
  for (const r of rows) console.log(`${r.passed ? 'PASS' : 'FAIL'}  ${r.check_id}  ${r.detail}`);
  return rows.filter((r) => !r.passed).length;
}

async function plan() {
  const sql = connect({ url: url!, max: 1 });
  try {
    const [v] = await sql<{ v: string }[]>`SELECT current_setting('server_version') AS v`;
    const p = planHosted(await readApplied(sql), files, through);
    console.log(JSON.stringify({ serverVersion: v!.v, through, ...p }, null, 2));
    return p;
  } finally {
    await sql.end();
  }
}

/** One-line base64 SPKI (as /keygen on the backup Worker shows it) to PEM; refuses anything short of RSA-4096. */
function publicKeyPem(oneLine: string | undefined): string {
  const b = (oneLine ?? '').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  if (!b || !/^[A-Za-z0-9+/]+=*$/.test(b) || b.length < 600)
    throw new Error('BACKUP_PUBLIC_KEY is missing or not a 4096-bit public key');
  return `-----BEGIN PUBLIC KEY-----\n${b.match(/.{1,64}/g)!.join('\n')}\n-----END PUBLIC KEY-----\n`;
}

async function rehearse() {
  const out = opt('out');
  if (!out) throw new Error('--out DIR is required');
  const pem = publicKeyPem(process.env.BACKUP_PUBLIC_KEY);
  const bin = opt('pg-bin') ?? '';
  const p = await plan();
  if (p.problems.length) throw new Error(`plan refused: ${p.problems.join('; ')}`);
  mkdirSync(out, { recursive: true });
  // The backup job's own building blocks (services/backup/container/backup.mjs), so the dump, restore test and
  // encryption are the same code the daily backup runs.
  const modulePath = new URL('../../../services/backup/container/backup.mjs', import.meta.url).href;
  const b = await import(modulePath);
  const work = mkdtempSync(join(tmpdir(), 'ka-rehearse-'));
  const scratchDir = mkdtempSync(join(tmpdir(), 'ka-rehearse-db-'));
  let scratch: { url: string; env: Record<string, string>; stop: () => Promise<unknown> } | undefined;
  try {
    const spec = b.TARGETS.game;
    const dump = await b.dumpDatabase({ bin, url, schemas: spec.schemas, dir: work, name: 'game' });
    // PostgreSQL refuses to run as root: on a root shell, --run-as UID:GID names the account for the scratch cluster
    const runAs = opt('run-as')?.match(/^(\d+):(\d+)$/);
    const owner = runAs ? { uid: Number(runAs[1]), gid: Number(runAs[2]) } : undefined;
    if (process.getuid?.() === 0 && !owner)
      throw new Error('running as root: pass --run-as UID:GID for the scratch cluster');
    scratch = await b.scratchCluster(bin, scratchDir, { port: Number(opt('port') ?? 54398), tcp: true, owner });
    const test = await b.restoreTest({ bin, dump, scratch, required: spec.required });
    for (const w of test.warnings) console.log(`restore warning: ${w}`);
    if (!test.ok) throw new Error(`restore test failed: ${test.problems.join('; ')}`);
    console.log(`restore test passed: ${test.tables} tables match the source`);
    // the same migrations on the restored copy
    const copy = connect({ url: scratch!.url.replace('postgres@', `postgres:${scratch!.env.PGPASSWORD}@`), max: 1 });
    const dir = mkdtempSync(join(tmpdir(), 'ka-rehearse-mig-'));
    try {
      for (const f of files.filter((x) => x.name.slice(0, 4) <= through))
        symlinkSync(join(MIGRATIONS_DIR, f.name), join(dir, f.name));
      const applied = await migrate(copy, dir);
      if (applied.join(',') !== p.pending.join(','))
        throw new Error(`rehearsal applied ${applied.join(', ')}, planned ${p.pending.join(', ')}`);
      console.log(`rehearsal applied: ${applied.join(', ') || 'nothing'}`);
      if (printChecks(await verifyThrough(copy, through, { rehearsalCopy: true })))
        throw new Error('security checks failed on the rehearsal');
    } finally {
      await copy.end();
      rmSync(dir, { recursive: true, force: true });
    }
    const encrypted = join(out, 'game-before-migration.qmbk');
    await b.encryptFile(dump.file, encrypted, pem);
    rmSync(dump.file, { force: true });
    writeFileSync(
      join(out, 'rehearsal.json'),
      JSON.stringify(
        {
          through,
          appliedThrough: p.appliedThrough,
          pending: p.pending,
          serverVersion: dump.serverVersion,
          tables: Object.fromEntries(Object.entries(dump.sums).map(([t, v]) => [t, (v as { rows: number }).rows])),
          restoreTest: { ok: test.ok, tables: test.tables, warnings: test.warnings },
          encrypted: { file: 'game-before-migration.qmbk', keyId: b.keyId(pem) },
          finishedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
    );
    console.log(`encrypted pre-migration backup written to ${encrypted}`);
  } finally {
    await scratch?.stop().catch(() => {});
    rmSync(work, { recursive: true, force: true });
    rmSync(scratchDir, { recursive: true, force: true });
  }
}

async function apply() {
  const expected = (opt('expect') ?? '').split(',').filter(Boolean);
  const sql = connect({ url: url!, max: 1 });
  try {
    const applied = await applyPlanned(sql, through, expected);
    console.log(`applied: ${applied.join(', ') || 'nothing'}`);
    const failed = printChecks(await verifyThrough(sql, through));
    const ledger = { appliedThrough: through, recordedAt: new Date().toISOString().slice(0, 10) };
    console.log(`LEDGER ${JSON.stringify(ledger)}`);
    if (failed) throw new Error(`${failed} security check(s) failed after applying; see docs/DEPLOYMENT_GATES.md`);
  } finally {
    await sql.end();
  }
}

try {
  if (mode === 'plan') {
    const p = await plan();
    process.exitCode = p.problems.length ? 1 : 0;
  } else if (mode === 'rehearse') await rehearse();
  else if (mode === 'apply') await apply();
  else {
    console.error('usage: hosted-cli.ts plan|rehearse|apply [--through NNNN] (see the header)');
    process.exitCode = 1;
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
}
