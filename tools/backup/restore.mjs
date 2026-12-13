#!/usr/bin/env node
/**
 * Restore one QuizMan backup (docs/DISASTER_RECOVERY.md). Needs Node 22 and PostgreSQL 17 client tools; runs anywhere
 * the Owner keeps the private key (a GitHub Codespace in the browser works). Nothing is sent anywhere.
 *
 *   RESTORE_DATABASE_URL='postgresql://…' node tools/backup/restore.mjs \
 *     --key private-key.pem --in game.qmbk --manifest game.manifest.json --mode supabase-data
 *
 * Modes:
 *   supabase-data  the game database into a new Supabase project that already has the QuizMan structure
 *                  (supabase/bundle/apply_migrations.sql, same migrations as the backup) and Supabase's own auth
 *                  schema: puts back the rows of auth and every QuizMan schema, nothing else
 *   full           everything (structure and rows) into an empty database: the CMS database into a new Supabase
 *                  project, or any database into plain PostgreSQL
 * It decrypts, checks the SHA-256 against the manifest, restores, then compares every table's row count with the
 * manifest and prints what differs. The database URL is read from the environment so it stays out of shell history.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { decryptFile } from '../../services/backup/container/backup.mjs';
import { sha256File } from './verify-media.mjs';

// Supabase creates and owns these in every project; their rows must not be copied over the new project's
export const SUPABASE_OWNED_TABLES = ['auth.schema_migrations', 'public.schema_migrations'];
const SUPABASE_DATA_SCHEMAS = ['auth', 'public', 'content', 'economy', 'game', 'ops', 'analytics'];

/** The pg_restore list (TOC) for a mode, from the text of `pg_restore -l`. */
export function restoreList(toc, mode) {
  const out = [];
  for (const line of toc.split('\n')) {
    if (!line.trim() || line.startsWith(';')) continue;
    if (/^\d+; \d+ \d+ (SCHEMA - public|COMMENT - SCHEMA public) /.test(line)) continue; // exists in every database
    if (mode === 'full') {
      out.push(line);
      continue;
    }
    const m = line.match(/^\d+; \d+ \d+ (TABLE DATA|SEQUENCE SET) (\S+) (\S+) /);
    if (!m) continue;
    if (!SUPABASE_DATA_SCHEMAS.includes(m[2])) continue;
    if (SUPABASE_OWNED_TABLES.includes(`${m[2]}.${m[3]}`)) continue;
    out.push(line);
  }
  return out.join('\n') + '\n';
}

export async function restore({ key, input, manifest, url, mode, bin = process.env.PG_BIN ?? '' }) {
  if (!['supabase-data', 'full'].includes(mode)) throw new Error('mode must be supabase-data or full');
  const tool = (n) => (bin ? join(bin, n) : n);
  const dir = mkdtempSync(join(tmpdir(), 'qm-restore-'));
  try {
    const plain = join(dir, 'backup.dump');
    await decryptFile(input, plain, key);
    const hash = await sha256File(plain);
    if (hash !== manifest.dump.sha256) throw new Error('the decrypted dump does not match the manifest (SHA-256)');
    const list = join(dir, 'restore.list');
    writeFileSync(list, restoreList(execFileSync(tool('pg_restore'), ['-l', plain]).toString(), mode));
    const args = ['--exit-on-error', '--single-transaction', '-L', list, '-d', url, plain];
    // rows only: triggers and foreign-key checks off while copying (Supabase allows this setting for postgres)
    const env =
      mode === 'supabase-data'
        ? { ...process.env, PGOPTIONS: `${process.env.PGOPTIONS ?? ''} -c session_replication_role=replica`.trim() }
        : process.env;
    const r = spawnSync(tool('pg_restore'), mode === 'supabase-data' ? ['--data-only', ...args] : args, {
      env,
      encoding: 'utf8',
    });
    if (r.status !== 0) throw new Error(`pg_restore failed: ${r.stderr.trim().slice(-2000)}`);
    // every table's row count against the manifest
    const differences = [];
    for (const [t, n] of Object.entries(manifest.tables)) {
      if (mode === 'supabase-data' && SUPABASE_OWNED_TABLES.includes(t)) continue;
      const [schema, table] = t.split('.');
      const q = `SELECT count(*) FROM "${schema.replaceAll('"', '""')}"."${table.replaceAll('"', '""')}"`;
      const c = spawnSync(tool('psql'), ['-X', '-A', '-t', '-d', url, '-c', q], { encoding: 'utf8' });
      const got = c.status === 0 ? Number(c.stdout.trim()) : null;
      if (got !== n) differences.push(`${t}: backup ${n}, restored ${got ?? 'missing'}`);
    }
    return { differences };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (n) => {
    const i = process.argv.indexOf(`--${n}`);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const url = process.env.RESTORE_DATABASE_URL;
  if (!url || !arg('key') || !arg('in') || !arg('manifest') || !arg('mode')) {
    console.error(
      'usage: RESTORE_DATABASE_URL=… node tools/backup/restore.mjs --key K --in F --manifest M --mode supabase-data|full',
    );
    process.exit(2);
  }
  const res = await restore({
    key: readFileSync(arg('key'), 'utf8'),
    input: arg('in'),
    manifest: JSON.parse(readFileSync(arg('manifest'), 'utf8')),
    url,
    mode: arg('mode'),
  });
  if (res.differences.length) {
    console.error('Restored, but these tables differ from the backup:');
    for (const d of res.differences) console.error(`  ${d}`);
    process.exit(1);
  }
  console.log('Restored. Every table has the same number of rows as the backup.');
}
