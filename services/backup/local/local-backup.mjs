#!/usr/bin/env node
// QuizMan daily backup run from the Owner's own computer (Owner decision 2026-12-12, docs/OWNER_DECISIONS.md #19):
// while Supabase is on the Free plan, the daily encrypted backup runs here instead of in a paid Cloudflare container.
// It does exactly what the container job does (services/backup/container/backup.mjs: snapshot, checksums, pg_dump,
// restore test into a scratch cluster, encryption for the Owner's public key) and stores the result in the same R2
// bucket and layout (daily/<UTC day>/<target>.qmbk + .manifest.json, status/latest.json), so the restore steps of
// docs/DISASTER_RECOVERY.md and the watchdog do not change.
//
// When the computer was off: the scheduled task also runs at log-on and "as soon as possible after a missed start"
// with the command `if-due`, which backs up only when the last success is older than DUE_HOURS. The cloud watchdog
// (services/backup, BACKUP_MODE=local, no container) alerts when status/latest.json is older than 36 hours.
//
//   node services/backup/local/local-backup.mjs run      back up now
//   node services/backup/local/local-backup.mjs if-due   back up only if the last success is older than DUE_HOURS
//   node services/backup/local/local-backup.mjs status   print the local state
//   node services/backup/local/local-backup.mjs keygen <path>   make the key pair (private key to <path>, outside the state folder)
//   node services/backup/local/local-backup.mjs restore-cosmetics <bucket> [--archive-bucket <b>] [--masters-bucket <b>] [--live]
//                                                     restore drill of the cosmetic art mirror (cosmetics-backup.mjs)
//
// Settings come from the environment, never from this repository (docs/DISASTER_RECOVERY.md "本機每日備份"):
//   GAME_DB_URL, CMS_DB_URL   Session pooler connection strings (a missing CMS_DB_URL skips the CMS database)
//   BACKUP_PUBLIC_KEY         the one-line public key from /keygen (or BACKUP_PUBLIC_KEY_FILE, a PEM file, e.g. from `keygen`)
//   PG_BIN                    folder with PostgreSQL 17 pg_dump, psql, initdb, pg_ctl (the restore test needs them)
//   CLOUDFLARE_API_TOKEN      an API token limited to R2 edit on this account (or a prior `wrangler login`)
//   BACKUP_STATE_DIR          where the state, the lock and the local encrypted copies live (default ~/.quizman-backup)
//   BACKUP_BUCKET             default quizman-backups; DUE_HOURS default 20; KEEP_LOCAL default 7 local copies
//   Cosmetic art (ASSET-16): COSMETIC_CDN_URL (default https://quizman-cdn.codegi.org), MEDIA_BUCKET_NAME (where
//   revoked art is archived, default quizman-media-staging), CMS_BUCKET (masters, default quizman-cms-media);
//   COSMETICS_BACKUP=0 turns the target off.
// Node built-ins only. The connection strings never reach a log line (redact()).
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createHash, generateKeyPairSync } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { backupOne, keyId } from '../container/backup.mjs';
import {
  CMS_SQL,
  COSMETICS_DIR,
  GAME_PROBE_SQL,
  GAME_SQL,
  backupCosmetics,
  loadIndex,
  restoreCosmetics,
} from './cosmetics-backup.mjs';

// ------------------------------------------------------------------------------------------------ pure rules
// The same keys and retention rule as the Worker (src/plan.ts); test/local.test.ts checks they agree.
export const dayKey = (now) => new Date(now).toISOString().slice(0, 10);
export const fileKey = (day, target) => `daily/${day}/${target}.qmbk`;
export const manifestKey = (day, target) => `daily/${day}/${target}.manifest.json`;
export const STATUS_KEY = 'status/latest.json';
const weekOf = (day) => {
  const t = Date.parse(`${day}T00:00:00Z`);
  return dayKey(t - ((new Date(t).getUTCDay() + 6) % 7) * 86_400_000);
};
export function retentionPlan(days, today, keepDaily, keepMonthly, todayOk, keepWeekly = 0) {
  if (!todayOk) return [];
  const sorted = [...new Set(days)].filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= today).sort();
  const keep = new Set(sorted.slice(-Math.max(1, keepDaily)));
  const firstOf = (period, n) => {
    const first = new Map();
    for (const d of sorted) if (!first.has(period(d))) first.set(period(d), d);
    if (n <= 0) return;
    for (const p of [...first.keys()].sort().slice(-n)) keep.add(first.get(p));
  };
  firstOf(weekOf, keepWeekly);
  firstOf((d) => d.slice(0, 7), keepMonthly);
  return sorted.filter((d) => !keep.has(d));
}

export const redact = (text) =>
  String(text)
    .replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, 'postgresql://…')
    .replace(/password[=:]\s*\S+/gi, 'password=…')
    .slice(0, 400);

/**
 * Whether `if-due` should back up now. Due when there was never a success or the last one is DUE_HOURS old; a failed
 * attempt is retried after an hour, so a log-on and a missed daily start right after each other do not both run.
 */
export function isDue(state, now, dueHours = 20) {
  const last = state?.lastSuccessAt ? Date.parse(state.lastSuccessAt) : 0;
  if (now - last < dueHours * 3_600_000) return { due: false, reason: 'recent-success' };
  const attempt = state?.lastAttemptAt ? Date.parse(state.lastAttemptAt) : 0;
  if (state?.lastError && now - attempt < 3_600_000) return { due: false, reason: 'failed-within-hour' };
  return { due: true, reason: last ? 'stale' : 'never' };
}

/** Hours since the last success, or null when there never was one. */
export const hoursSinceSuccess = (state, now) =>
  state?.lastSuccessAt ? Math.round((now - Date.parse(state.lastSuccessAt)) / 360_000) / 10 : null;

// ------------------------------------------------------------------------------------------------ helpers
function publicKey(env) {
  const raw = env.BACKUP_PUBLIC_KEY_FILE
    ? readFileSync(env.BACKUP_PUBLIC_KEY_FILE, 'utf8')
    : (env.BACKUP_PUBLIC_KEY ?? '');
  const b = raw.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  if (!b || !/^[A-Za-z0-9+/]+=*$/.test(b) || b.length < 600)
    throw new Error('BACKUP_PUBLIC_KEY is missing or not a 4096-bit public key');
  return `-----BEGIN PUBLIC KEY-----\n${b.match(/.{1,64}/g).join('\n')}\n-----END PUBLIC KEY-----\n`;
}

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

/** wrangler r2 object put/get/delete against the real bucket (--remote). Needs CLOUDFLARE_API_TOKEN or a login. */
function wrangler(args, env) {
  const here = dirname(fileURLToPath(import.meta.url));
  // Run the pinned local CLI directly. No shell interpretation of Windows user paths or bucket arguments.
  const wranglerPath = join(
    dirname(createRequire(import.meta.url).resolve('wrangler/package.json')),
    'bin',
    'wrangler.js',
  );
  const r = spawnSync(process.execPath, [wranglerPath, ...args], {
    cwd: join(here, '..'),
    env,
    encoding: 'utf8',
    shell: false,
  });
  if (r.status !== 0) throw new Error(`wrangler ${args.slice(0, 3).join(' ')} failed: ${redact(r.stderr || r.stdout)}`);
  return r.stdout;
}

/** One query through psql (PG_BIN), one row per line; the connection string never reaches an error message. */
function psqlLines(env, url, sql) {
  const r = spawnSync(
    join(env.PG_BIN ?? '', 'psql'),
    ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-d', url, '-c', sql],
    { encoding: 'utf8', shell: false, maxBuffer: 256 * 1024 * 1024 },
  );
  if (r.status !== 0) throw new Error(`psql failed: ${redact(r.stderr || r.stdout || r.error?.message || '')}`);
  return r.stdout.split('\n').filter((l) => l.trim());
}

/** Object reads and writes through the pinned wrangler (the same R2 path the backup upload uses). */
function r2Io(env, dir) {
  const tmp = join(dir, COSMETICS_DIR, '.tmp');
  mkdirSync(tmp, { recursive: true });
  let n = 0;
  return {
    async getObject(bucket, key) {
      const file = join(tmp, `get-${process.pid}-${(n += 1)}`);
      try {
        wrangler(['r2', 'object', 'get', `${bucket}/${key}`, `--file=${file}`, '--remote'], env);
        return readFileSync(file);
      } catch {
        return null; // missing objects and read errors both count as "not there"; the caller reports the hash
      } finally {
        rmSync(file, { force: true });
      }
    },
    async putObject(bucket, key, buf, { contentType, cacheControl } = {}) {
      const file = join(tmp, `put-${process.pid}-${(n += 1)}`);
      writeFileSync(file, buf);
      try {
        wrangler(
          [
            'r2',
            'object',
            'put',
            `${bucket}/${key}`,
            `--file=${file}`,
            '--remote',
            ...(contentType ? [`--content-type=${contentType}`] : []),
            ...(cacheControl ? [`--cache-control=${cacheControl}`] : []),
          ],
          env,
        );
      } finally {
        rmSync(file, { force: true });
      }
    },
  };
}

/** The ASSET-16 target: the mirror of cosmetic art into BACKUP_STATE_DIR/cosmetics (cosmetics-backup.mjs). */
async function cosmeticsTarget(env, dir, log) {
  const r2 = r2Io(env, dir);
  try {
    const out = await backupCosmetics({
      dir,
      cdn: env.COSMETIC_CDN_URL,
      archiveBucket: env.MEDIA_BUCKET_NAME ?? 'quizman-media-staging',
      cmsBucket: env.CMS_BUCKET ?? 'quizman-cms-media',
      log,
      io: {
        gameProbe: async () => psqlLines(env, env.GAME_DB_URL, GAME_PROBE_SQL)[0] === 't',
        gameRows: async () => psqlLines(env, env.GAME_DB_URL, GAME_SQL).map((l) => JSON.parse(l)),
        cmsRows: async () =>
          env.CMS_DB_URL ? psqlLines(env, env.CMS_DB_URL, CMS_SQL).map((l) => JSON.parse(l)) : null,
        async fetchCdn(url) {
          const res = await fetch(url, { redirect: 'error' });
          if (res.status === 404) return null;
          if (!res.ok) throw new Error(`CDN ${res.status} for ${url}`);
          return Buffer.from(await res.arrayBuffer());
        },
        getObject: r2.getObject,
      },
    });
    return out.result;
  } catch (e) {
    return { target: 'cosmetics', ok: false, stage: 'mirror', error: redact(e?.message ?? e) };
  }
}

function loadState(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'));
  } catch {
    return {};
  }
}
const saveState = (dir, state) => writeFileSync(join(dir, 'state.json'), JSON.stringify(state, null, 2));

/** One run at a time on this computer; a lock older than 6 hours is from a run that died and is taken over. */
function lock(dir) {
  const file = join(dir, 'run.lock');
  if (existsSync(file)) {
    if (Date.now() - statSync(file).mtimeMs < 6 * 3_600_000) return null;
    rmSync(file, { force: true });
  }
  try {
    writeFileSync(file, String(process.pid), { flag: 'wx' });
  } catch (e) {
    if (e.code === 'EEXIST') return null;
    throw e;
  }
  return () => rmSync(file, { force: true });
}

// ------------------------------------------------------------------------------------------------ one run
export async function runLocal({ env = process.env, now = () => Date.now(), log = console.log } = {}) {
  const dir = env.BACKUP_STATE_DIR ?? join(homedir(), '.quizman-backup');
  mkdirSync(join(dir, 'copies'), { recursive: true });
  const unlock = lock(dir);
  if (!unlock) {
    log('另一個備份正在執行，這次略過。');
    return { ok: true, skipped: true };
  }
  const bucket = env.BACKUP_BUCKET ?? 'quizman-backups';
  const state = loadState(dir);
  const started = now();
  const day = dayKey(started);
  state.lastAttemptAt = new Date(started).toISOString();
  const results = [];
  try {
    const targets = [];
    if (env.GAME_DB_URL) targets.push(['game', env.GAME_DB_URL]);
    else results.push({ target: 'game', ok: false, stage: 'config', error: 'GAME_DB_URL 未設定' });
    if (env.CMS_DB_URL) targets.push(['cms', env.CMS_DB_URL]);
    const pem = publicKey(env);
    for (const [target, url] of targets) {
      let job;
      try {
        job = await backupOne({ target, url, bin: env.PG_BIN ?? '', publicKeyPem: pem, workdir: dir });
        if (!job.ok)
          throw new Error('restore test failed: ' + job.manifest.restoreTest.problems.slice(0, 3).join('; '));
        const file = job.file;
        if (sha256(file) !== job.manifest.encrypted.sha256) throw new Error('encrypted file changed before upload');
        wrangler(
          [
            'r2',
            'object',
            'put',
            `${bucket}/${fileKey(day, target)}`,
            `--file=${file}`,
            '--remote',
            '--content-type=application/octet-stream',
          ],
          env,
        );
        // read it back and compare, as the Worker does with head(): a day folder is complete only when this matches
        const back = join(job.dir, 'readback.qmbk');
        wrangler(['r2', 'object', 'get', `${bucket}/${fileKey(day, target)}`, `--file=${back}`, '--remote'], env);
        if (sha256(back) !== job.manifest.encrypted.sha256) throw new Error('R2 copy differs from the local file');
        const man = join(job.dir, 'manifest.json');
        writeFileSync(man, JSON.stringify({ ...job.manifest, runner: 'local' }, null, 2));
        wrangler(
          [
            'r2',
            'object',
            'put',
            `${bucket}/${manifestKey(day, target)}`,
            `--file=${man}`,
            '--remote',
            '--content-type=application/json',
          ],
          env,
        );
        // a second copy on this computer (still encrypted; the private key is not here)
        copyFileSync(file, join(dir, 'copies', `${day}-${target}.qmbk`));
        copyFileSync(man, join(dir, 'copies', `${day}-${target}.manifest.json`));
        const rt = job.manifest.restoreTest;
        results.push({
          target,
          ok: rt.ok === true,
          stage: rt.ok ? 'verify' : 'restore-test',
          ...(rt.ok ? {} : { error: (rt.problems ?? []).slice(0, 3).join('; ') }),
          bytes: job.manifest.encrypted.bytes,
          tables: rt.tables,
        });
      } catch (e) {
        results.push({ target, ok: false, stage: 'backup', error: redact(e?.message ?? e) });
      } finally {
        if (job?.dir) rmSync(job.dir, { recursive: true, force: true });
      }
    }
    if (env.GAME_DB_URL && env.COSMETICS_BACKUP !== '0') results.push(await cosmeticsTarget(env, dir, log));
    const allOk = results.length > 0 && results.every((r) => r.ok);
    // retention of R2 days this computer uploaded, only after a fully good day (the Worker's rule)
    const days = [...new Set([...(state.days ?? []), ...(allOk ? [day] : [])])];
    const remove = retentionPlan(
      days,
      day,
      Number(env.KEEP_DAILY ?? 14),
      Number(env.KEEP_MONTHLY ?? 6),
      allOk,
      Number(env.KEEP_WEEKLY ?? 8),
    );
    for (const d of remove)
      for (const t of ['game', 'cms'])
        for (const k of [fileKey(d, t), manifestKey(d, t)])
          try {
            wrangler(['r2', 'object', 'delete', `${bucket}/${k}`, '--remote'], env);
          } catch {
            // the CMS file of a day may not exist
          }
    state.days = days.filter((d) => !remove.includes(d));
    // local copies: the newest KEEP_LOCAL days
    const keepLocal = Number(env.KEEP_LOCAL ?? 7);
    const copyDays = [...new Set(readdirSync(join(dir, 'copies')).map((f) => f.slice(0, 10)))].sort();
    for (const d of copyDays.slice(0, Math.max(0, copyDays.length - keepLocal)))
      for (const f of readdirSync(join(dir, 'copies')).filter((x) => x.startsWith(d)))
        rmSync(join(dir, 'copies', f), { force: true });
    const status = {
      day,
      at: new Date(now()).toISOString(),
      script: 'local',
      runner: 'local',
      results,
      removed: remove,
    };
    const statusFile = join(dir, 'status.json');
    writeFileSync(statusFile, JSON.stringify(status, null, 2));
    try {
      wrangler(
        [
          'r2',
          'object',
          'put',
          `${bucket}/${STATUS_KEY}`,
          `--file=${statusFile}`,
          '--remote',
          '--content-type=application/json',
        ],
        env,
      );
    } catch (e) {
      results.push({ target: 'game', ok: false, stage: 'upload', error: `status: ${redact(e?.message ?? e)}` });
    }
    const ok = results.every((r) => r.ok);
    if (ok) {
      state.lastSuccessAt = status.at;
      delete state.lastError;
    } else state.lastError = results.filter((r) => !r.ok).map((r) => `${r.target} ${r.stage}: ${r.error ?? ''}`)[0];
    saveState(dir, state);
    for (const r of results)
      log(
        `${r.target}: ${r.ok ? (r.stage === 'skipped' ? `略過（${r.note}）` : '成功') : `失敗（${r.stage}）${r.error ?? ''}`}`,
      );
    return { ok, results, removed: remove };
  } catch (e) {
    state.lastError = redact(e?.message ?? e);
    saveState(dir, state);
    log(`備份失敗：${state.lastError}`);
    return { ok: false, results, error: state.lastError };
  } finally {
    unlock();
  }
}

// ------------------------------------------------------------------------------------------------ key pair
/**
 * Makes the backup key pair on the Owner's computer, the same RSA-OAEP 4096 / SHA-256 key as the /keygen page, so
 * plan A does not need the backup Worker. The public key goes to the state folder; the private key goes only to the
 * path the Owner names, which must be outside the state folder. Never overwrites a file.
 */
export function makeKeyPair(stateDir, privatePath) {
  if (!privatePath) throw new Error('請指定私密金鑰要存的位置，例如隨身碟：keygen E:\\quizman-backup-private-key.pem');
  const priv = resolve(privatePath);
  const state = resolve(stateDir);
  if (priv === state || priv.startsWith(state + sep))
    throw new Error('私密金鑰不能放在備份資料夾裡，請存到別的地方（例如加密隨身碟或密碼管理器）。');
  const pub = join(state, 'backup-public-key.pem');
  for (const f of [priv, pub]) if (existsSync(f)) throw new Error(`${f} 已經存在，不會覆蓋。`);
  const k = generateKeyPairSync('rsa', {
    modulusLength: 4096,
    publicExponent: 0x10001,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  mkdirSync(state, { recursive: true });
  mkdirSync(dirname(priv), { recursive: true });
  writeFileSync(priv, k.privateKey, { mode: 0o600, flag: 'wx' });
  writeFileSync(pub, k.publicKey, { flag: 'wx' });
  return { publicKeyFile: pub, privateKeyFile: priv, keyId: keyId(k.publicKey) };
}

// ------------------------------------------------------------------------------------------------ command line
/** `restore-cosmetics <bucket> [--archive-bucket <b>] [--masters-bucket <b>] [--live]` */
export function cosmeticRestoreArgs(args) {
  const out = { bucket: undefined, archiveBucket: undefined, mastersBucket: undefined, live: false };
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--live') out.live = true;
    else if (a === '--archive-bucket' || a === '--masters-bucket') {
      const v = args[(i += 1)];
      if (!v || v.startsWith('--')) throw new Error(`${a} 後面要接 bucket 名稱`);
      out[a === '--archive-bucket' ? 'archiveBucket' : 'mastersBucket'] = v;
    } else if (a.startsWith('--')) throw new Error(`不認得的選項 ${a}`);
    else if (!out.bucket) out.bucket = a;
    else throw new Error(`多了一個參數 ${a}`);
  }
  for (const b of [out.bucket, out.archiveBucket, out.mastersBucket])
    if (b && !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(b)) throw new Error(`bucket 名稱不合法：${b}`);
  return out;
}

async function main(cmd, arg) {
  const dir = process.env.BACKUP_STATE_DIR ?? join(homedir(), '.quizman-backup');
  if (cmd === 'keygen') {
    try {
      const r = makeKeyPair(dir, arg);
      console.log(`公開金鑰：${r.publicKeyFile}（在 backup.env 設 BACKUP_PUBLIC_KEY_FILE=${r.publicKeyFile}）`);
      console.log(`私密金鑰：${r.privateKeyFile}（離線保存，遺失就無法還原任何備份）`);
      console.log(`金鑰識別碼：${r.keyId}`);
      return 0;
    } catch (e) {
      console.log(String(e.message ?? e));
      return 2;
    }
  }
  if (cmd === 'restore-cosmetics') {
    try {
      const opt = cosmeticRestoreArgs(process.argv.slice(3));
      const r = await restoreCosmetics({ dir, io: r2Io(process.env, dir), ...opt, log: console.log });
      const file = join(dir, COSMETICS_DIR, `restore-${r.at.replace(/[:.]/g, '-')}.json`);
      writeFileSync(file, JSON.stringify({ ...r, bucket: opt.bucket }, null, 2));
      for (const p of r.problems.slice(0, 20)) console.log(`- ${p}`);
      console.log(`演練紀錄：${file}（記到 docs/DISASTER_RECOVERY.md）`);
      return r.ok ? 0 : 1;
    } catch (e) {
      console.log(String(e.message ?? e));
      return 2;
    }
  }
  const state = loadState(dir);
  const now = Date.now();
  const since = hoursSinceSuccess(state, now);
  if (cmd === 'status') {
    const idx = loadIndex(join(dir, COSMETICS_DIR));
    const cosmetics = idx
      ? {
          at: idx.at,
          versions: idx.versions.length,
          files: Object.keys(idx.files).length,
          masters: idx.masters.length,
          problems: idx.problems.length,
        }
      : null;
    console.log(JSON.stringify({ ...state, hoursSinceSuccess: since, cosmetics }, null, 2));
    return 0;
  }
  if (since !== null && since > 36) console.log(`注意：上次成功的備份是 ${since} 小時前。`);
  if (cmd === 'if-due') {
    const d = isDue(state, now, Number(process.env.DUE_HOURS ?? 20));
    if (!d.due) {
      console.log(`不需要備份（${d.reason}）。`);
      return 0;
    }
  } else if (cmd !== 'run') {
    console.log(
      '用法：local-backup.mjs run | if-due | status | keygen <私密金鑰存放路徑> | restore-cosmetics <bucket> [--archive-bucket <b>] [--masters-bucket <b>] [--live]',
    );
    return 2;
  }
  const r = await runLocal();
  return r.ok ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
  main(process.argv[2], process.argv[3]).then((code) => process.exit(code));
