/**
 * Crash test for the UNLOGGED flood-limit table (migration 0028, Owner condition 2026-12-11: "測試資料庫異常重啟後的
 * 安全性"). Runs only on a throwaway local PostgreSQL cluster that this script creates and deletes; it never touches
 * any shared or cloud database.
 *
 *   pnpm --filter @ka/api bench:crash      (needs PostgreSQL server binaries; PG_BIN overrides their folder)
 *
 * Steps: create a cluster, apply the paste-ready bundle, write through the real code paths (flood limits of both
 * kinds, a coin credit with its ledger row, a daily counter, an idempotency record, an archive record), commit, then
 * kill PostgreSQL without a checkpoint (pg_ctl stop -m immediate, the same as a power cut or an OOM kill) and start it
 * again so it runs crash recovery. Then check: the UNLOGGED table is empty, every logged row is exactly as committed,
 * the security checks pass and the limiter and the idempotent credit still work.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, chownSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { connect, type Sql } from '@ka/db';
import { buildBundle, verifyDatabase } from '@ka/db/tooling';
import { rateLimit, resetRateLimitTableCache } from '../src/lib/ratelimit';
import { credit, ensureWallets } from '../src/services/wallet';

const PG_BIN = process.env.PG_BIN ?? '/usr/lib/postgresql/16/bin';
const PORT = Number(process.env.CRASH_PORT ?? 54339);
const asRoot = process.getuid?.() === 0;

function pg(cmd: string, args: string[]) {
  const full = `${PG_BIN}/${cmd}`;
  // initdb and postgres refuse to run as root; run them as the postgres user then
  return asRoot
    ? execFileSync('su', ['postgres', '-c', [full, ...args].map((a) => `'${a}'`).join(' ')], { encoding: 'utf8' })
    : execFileSync(full, args, { encoding: 'utf8' });
}

const dir = mkdtempSync('/var/tmp/ka-crash-');
if (asRoot) chownSync(dir, Number(execFileSync('id', ['-u', 'postgres']).toString().trim()), 0);
const data = `${dir}/data`;
const start = () =>
  pg('pg_ctl', [
    '-D',
    data,
    '-o',
    `-p ${PORT} -k ${dir} -c fsync=on -c synchronous_commit=on`,
    '-l',
    `${dir}/log`,
    '-w',
    'start',
  ]);
const url = (user = 'postgres', password = '') =>
  `postgres://${user}${password ? `:${password}` : ''}@localhost:${PORT}/ka_crash`;

type Snapshot = Record<string, unknown>;
async function snapshot(admin: Sql, user: string): Promise<Snapshot> {
  const q = async (s: PromiseLike<readonly unknown[]>) => JSON.stringify(await s);
  return {
    rateLimits: await q(admin`SELECT actor, bucket, hits FROM ops.rate_limits ORDER BY actor, bucket`),
    wallet: await q(
      admin`SELECT currency, balance, revision FROM economy.wallets WHERE user_id = ${user} ORDER BY currency`,
    ),
    ledger: await q(
      admin`SELECT delta, balance_after, source_type, source_id FROM economy.ledger WHERE user_id = ${user}`,
    ),
    daily: await q(admin`SELECT day_key, counter, value FROM economy.daily_counters WHERE user_id = ${user}`),
    idem: await q(admin`SELECT actor, operation, key, status FROM ops.idempotency_keys ORDER BY key`),
    archive: await q(admin`SELECT batch_id, status, row_count FROM ops.archive_batches`),
  };
}

const results: { check: string; passed: boolean; detail: string }[] = [];
const check = (name: string, passed: boolean, detail = '') => {
  results.push({ check: name, passed, detail });
  console.log(`${passed ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

async function main() {
  pg('initdb', ['-D', data, '-U', 'postgres', '--auth=trust', '-E', 'UTF8', '--no-locale']);
  start();
  execFileSync('psql', ['-h', dir, '-p', String(PORT), '-U', 'postgres', '-c', 'CREATE DATABASE ka_crash'], {
    stdio: 'ignore',
  });
  let admin = connect({ url: url(), max: 1 });
  await admin.unsafe(buildBundle());
  await admin.unsafe(`ALTER ROLE quizman_api WITH PASSWORD 'crash_test_only'`);
  let api = connect({ url: url('quizman_api', 'crash_test_only'), max: 2 });

  const now = Date.now();
  const user = randomUUID();
  // flood limits: 5 answers, 2 room tickets, 1 queue ticket (UNLOGGED); 3 nickname tries, 1 room join, 1 guest run
  for (let i = 0; i < 5; i++) await rateLimit(api, `user:${user}`, 'answer', 120, 60_000, now);
  for (let i = 0; i < 2; i++) await rateLimit(api, `user:${user}`, 'room.ticket', 30, 60_000, now);
  await rateLimit(api, `user:${user}`, 'queue', 30, 600_000, now);
  for (let i = 0; i < 3; i++) await rateLimit(api, `user:${user}`, 'nickname', 10, 3_600_000, now);
  await rateLimit(api, `user:${user}`, 'room.join', 20, 60_000, now);
  await rateLimit(api, 'ip:crash', 'guest.run', 20, 3_600_000, now);
  const src = { sourceType: 'crash_test', sourceId: 'grant-1', transactionGroup: randomUUID() };
  await api.begin(async (tx) => {
    await tx`INSERT INTO game.profiles (user_id, nickname, public_alias) VALUES (${user}, 'crash', 'crash')`;
    await ensureWallets(tx, user);
    await credit(tx, user, 'coins', 500, src);
    await tx`INSERT INTO economy.daily_counters (user_id, day_key, counter, value) VALUES (${user}, '2026-12-11', 'ads', 3)`;
    await tx`INSERT INTO ops.idempotency_keys (actor, operation, key, payload_hash, status, http_status, response)
             VALUES (${user}, 'crash.test', 'crash-key-0001', 'h', 'DONE', 200, '{"ok":true}'::jsonb)`;
    await tx`INSERT INTO ops.archive_batches (batch_id, kind, run_ids, first_finished_at, last_finished_at, last_run_id)
             VALUES (${randomUUID()}, 'solo_answers', ARRAY[${randomUUID()}::uuid], now(), now(), ${randomUUID()})`;
  });
  const before = await snapshot(admin, user);
  const [eph] = await admin<{ n: number; hits: number }[]>`
    SELECT count(*)::int AS n, coalesce(sum(hits), 0)::int AS hits FROM ops.rate_limits_ephemeral`;
  check(
    'ephemeral limits written before the crash',
    eph!.n === 3 && eph!.hits === 8,
    `${eph!.n} rows, ${eph!.hits} hits`,
  );
  await api.end();
  await admin.end();

  // crash: no shutdown checkpoint, so everything committed since the last checkpoint comes back only from the WAL
  pg('pg_ctl', ['-D', data, '-m', 'immediate', 'stop']);
  start();
  const log = execFileSync('cat', [`${dir}/log`], { encoding: 'utf8' });
  check(
    'PostgreSQL ran crash recovery',
    /database system was not properly shut down; automatic recovery in progress/.test(log),
    'log: automatic recovery',
  );

  admin = connect({ url: url(), max: 1 });
  api = connect({ url: url('quizman_api', 'crash_test_only'), max: 2 });
  resetRateLimitTableCache();
  const [after] = await admin<{ n: number }[]>`SELECT count(*)::int AS n FROM ops.rate_limits_ephemeral`;
  check('UNLOGGED flood limits are empty after the crash', after!.n === 0, `${after!.n} rows`);
  const restored = await snapshot(admin, user);
  for (const k of Object.keys(before))
    check(`${k} identical after the crash`, before[k] === restored[k], String(restored[k]).slice(0, 120));
  const security = await verifyDatabase(admin);
  const bad = security.filter((r) => !r.passed);
  check(
    'security validation passes after the crash',
    bad.length === 0,
    bad.map((r) => r.check_id).join(', ') || `${security.length} checks`,
  );

  // the limiter starts a fresh window and still enforces its limit
  await rateLimit(api, `user:${user}`, 'room.ticket', 30, 60_000, now);
  const [fresh] = await admin<{ hits: number }[]>`
    SELECT hits FROM ops.rate_limits_ephemeral WHERE actor = ${`user:${user}`} AND bucket = 'room.ticket'`;
  check('ephemeral limiter counts again from 1', fresh?.hits === 1, `hits ${fresh?.hits}`);
  let limited = false;
  try {
    for (let i = 0; i < 31; i++) await rateLimit(api, `user:${user}`, 'room.ticket', 30, 60_000, now);
  } catch (e) {
    limited = (e as { code?: string }).code === 'RATE_LIMITED';
  }
  check('ephemeral limiter still refuses past its limit', limited);
  let nicknameLimited = false;
  try {
    for (let i = 0; i < 8; i++) await rateLimit(api, `user:${user}`, 'nickname', 10, 3_600_000, now);
  } catch (e) {
    nicknameLimited = (e as { code?: string }).code === 'RATE_LIMITED';
  }
  check('logged limit kept its count across the crash (3 + 8 > 10 refused)', nicknameLimited);
  // the same coin grant again is recognised by its source id: no second credit
  const again = await api.begin((tx) => credit(tx, user, 'coins', 500, src));
  const [bal] = await admin<{ balance: number }[]>`
    SELECT balance FROM economy.wallets WHERE user_id = ${user} AND currency = 'coins'`;
  check(
    'repeated grant after the crash pays nothing twice',
    Number(bal!.balance) === 500,
    `balance ${bal!.balance}, ledger id ${again.id}`,
  );
  await api.end();
  await admin.end();
}

main()
  .catch((e) => {
    check('script ran', false, (e as Error).message);
  })
  .finally(() => {
    try {
      pg('pg_ctl', ['-D', data, '-m', 'fast', 'stop']);
    } catch {
      /* already stopped */
    }
    rmSync(dir, { recursive: true, force: true });
    const failed = results.filter((r) => !r.passed).length;
    console.log(`\n${results.length - failed}/${results.length} checks passed`);
    process.exit(failed ? 1 : 0);
  });
