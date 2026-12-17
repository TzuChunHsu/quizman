// QuizMan daily backup job. Runs inside the backup container (node:22-alpine with PostgreSQL 17 client, server and
// contrib installed at start), and in services/backup/test against a local Postgres. Node built-ins only.
//
// One run for one database ("game" or "cms"):
//   1. open a read-only REPEATABLE READ transaction and export its snapshot;
//   2. list the tables of the backed-up schemas and take a row count and an order-free checksum of every table,
//      inside that snapshot;
//   3. pg_dump the same snapshot (custom format, compressed): a full logical backup of those schemas, structure and
//      data, including Supabase Auth (auth.*), not a partial export;
//   4. restore the dump into a fresh, empty Postgres cluster in the container and check every table's count and
//      checksum against step 2 (the daily restore test);
//   5. encrypt the dump for the Owner's public key (RSA-OAEP-4096 wraps a fresh AES-256-GCM key; the container
//      cannot decrypt it) and hand it to the Worker, which stores it in the private R2 bucket quizman-backups.
// docs/DISASTER_RECOVERY.md has the restore steps; tools/backup/decrypt.mjs decrypts.
import { spawn } from 'node:child_process';
import {
  constants,
  createCipheriv,
  createDecipheriv,
  createHash,
  privateDecrypt,
  publicEncrypt,
  randomBytes,
} from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { chown, mkdtemp, open, rm, stat, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';

// ------------------------------------------------------------------------------------------------ what is backed up
export const TARGETS = {
  game: {
    // Supabase Auth plus every QuizMan schema. Supabase's own internal schemas (storage, realtime, graphql, vault, …)
    // are recreated by Supabase in a new project and hold no QuizMan data.
    schemas: ['auth', 'public', 'content', 'economy', 'game', 'ops', 'analytics', 'cleanup'],
    // the restore test fails if any of these is missing: sign-in, players, wallets, transactions, question bank, audit
    required: [
      'auth.users',
      'auth.identities',
      'game.profiles',
      'economy.wallets',
      'economy.ledger',
      'economy.store_transactions',
      'economy.shop_orders',
      'economy.play_credit_ledger',
      'content.releases',
      'content.question_versions',
      'ops.audit_log',
      'ops.owner_confirmations',
      'public.schema_migrations',
    ],
  },
  cms: {
    // Directus keeps everything in public: its own tables, drafts, review state, mail drafts, access versions
    schemas: ['public'],
    required: [
      'public.directus_users',
      'public.directus_roles',
      'public.directus_policies',
      'public.directus_permissions',
      'public.ka_questions',
      'public.ka_variants',
      'public.ka_options',
      'public.ka_releases',
      'public.ka_mail_campaigns',
      'public.ka_cms_migrations',
    ],
  },
};

const ident = (s) => `"${String(s).replaceAll('"', '""')}"`;
const lit = (s) => `'${String(s).replaceAll("'", "''")}'`;
const qualified = (t) => t.split('.').map(ident).join('.');

// ------------------------------------------------------------------------------------------------ psql session
/** One psql process kept open, so a transaction (and its exported snapshot) lives across several queries. */
export class PsqlSession {
  constructor(bin, url, extraEnv = {}) {
    this.n = 0;
    this.out = '';
    this.err = '';
    this.waiting = null;
    this.p = spawn(join(bin, 'psql'), ['-X', '-q', '-A', '-t', '-F', '\t', '-v', 'ON_ERROR_STOP=1', '-d', url], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, PGAPPNAME: 'quizman-backup', ...extraEnv },
    });
    this.p.stdout.setEncoding('utf8');
    this.p.stderr.setEncoding('utf8');
    this.p.stdout.on('data', (d) => {
      this.out += d;
      this.check();
    });
    this.p.stderr.on('data', (d) => (this.err += d));
    // A failed spawn emits error without exit. Drain stderr and resolve every pending request on close.
    this.p.once('error', (e) => {
      this.err += e.message;
    });
    this.p.stdin.on('error', (e) => {
      this.err += e.message;
    });
    this.exited = new Promise((resolve) =>
      this.p.once('close', (code) => {
        this.code = code ?? -1;
        this.waiting?.reject(new Error(`psql stopped (${code}): ${this.err.trim().slice(-500)}`));
        this.waiting = null;
        resolve();
      }),
    );
  }
  check() {
    if (!this.waiting) return;
    const i = this.out.indexOf(this.waiting.marker);
    if (i < 0) return;
    const text = this.out.slice(0, i);
    this.out = this.out.slice(i + this.waiting.marker.length).replace(/^\r?\n/, '');
    const w = this.waiting;
    this.waiting = null;
    w.resolve(text.split(/\r?\n/).filter((l) => l !== ''));
  }
  /** Rows as arrays of strings. One statement batch at a time. */
  query(sql) {
    if (this.code !== undefined) return Promise.reject(new Error(`psql stopped: ${this.err.trim().slice(-500)}`));
    const marker = `__QUIZMAN_END_${++this.n}__`;
    return new Promise((resolve, reject) => {
      this.waiting = { marker, resolve, reject };
      this.p.stdin.write(`${sql}\n\\echo ${marker}\n`);
    }).then((lines) => lines.map((l) => l.split('\t')));
  }
  async close() {
    this.p.stdin.end('\\q\n');
    await this.exited;
  }
}

/** Tables (and partitioned parents) of these schemas, as "schema.table", sorted. */
export async function listTables(session, schemas) {
  const rows = await session.query(
    `SELECT n.nspname || '.' || c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind IN ('r', 'p') AND n.nspname IN (${schemas.map(lit).join(', ')}) ORDER BY 1;`,
  );
  return rows.map((r) => r[0]);
}

/**
 * Row count and an order-free checksum per table: the sum of a 64-bit hash of each row's text. The session must use
 * TimeZone UTC and the same extra_float_digits on both sides, so the same row prints the same text.
 */
export async function tableSums(session, tables) {
  const out = {};
  for (const t of tables) {
    const [[count, sum]] = await session.query(
      `SELECT count(*), coalesce(sum(hashtextextended(x::text, 0)), 0) FROM ${qualified(t)} AS x;`,
    );
    out[t] = { rows: Number(count), sum };
  }
  return out;
}

const SESSION_SETUP = "SET TimeZone = 'UTC'; SET extra_float_digits = 1; SET row_security = off;";

// ------------------------------------------------------------------------------------------------ processes
export function run(bin, cmd, args, { env = {}, stdin, owner } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(join(bin, cmd), args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...env },
      ...(owner ? { uid: owner.uid, gid: owner.gid } : {}),
    });
    let out = '';
    let err = '';
    p.stdout.setEncoding('utf8').on('data', (d) => (out += d));
    p.stderr.setEncoding('utf8').on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('exit', (code) => resolve({ code, out, err }));
    // A tool that never reads stdin (pg_ctl, initdb) may exit before the write lands: that EPIPE is not a failure,
    // the exit code and stderr decide. Without this handler it is an uncaught exception that ends the whole job.
    p.stdin.on('error', (e) => {
      if (e?.code !== 'EPIPE') reject(e);
    });
    p.stdin.end(stdin ?? '');
  });
}

const must = async (what, r) => {
  const res = await r;
  if (res.code !== 0) throw new Error(`${what} failed (${res.code}): ${res.err.trim().slice(-800)}`);
  return res;
};

const sha256File = async (path) => {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(path)) h.update(chunk);
  return h.digest('hex');
};

// ------------------------------------------------------------------------------------------------ dump
/** Snapshot, checksums and pg_dump of one database. Returns the dump path and the source checksums. */
export async function dumpDatabase({ bin, url, schemas, dir, name }) {
  const s = new PsqlSession(bin, url);
  try {
    await s.query(`${SESSION_SETUP} BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;`);
    const [[snapshot]] = await s.query('SELECT pg_export_snapshot();');
    const [[serverVersion]] = await s.query("SELECT current_setting('server_version');");
    const tables = await listTables(s, schemas);
    const sums = await tableSums(s, tables);
    const roles = await s.query("SELECT rolname FROM pg_roles WHERE rolname !~ '^pg_' ORDER BY 1;");
    const extensions = await s.query(
      'SELECT e.extname, n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace ORDER BY 1;',
    );
    const cleanup = schemas.includes('cleanup') ? await cleanupFunctions(s) : [];
    const file = join(dir, `${name}.dump`);
    await must(
      'pg_dump',
      run(bin, 'pg_dump', [
        '--format=custom',
        '--compress=6',
        `--snapshot=${snapshot}`,
        ...schemas.map((x) => `--schema=${x}`),
        `--file=${file}`,
        '-d',
        url,
      ]),
    );
    await s.query('COMMIT;');
    return {
      file,
      serverVersion,
      cleanup,
      tables,
      sums,
      roles: roles.map((r) => r[0]),
      extensions: extensions.map(([extname, schema]) => ({ extname, schema })),
    };
  } finally {
    await s.close().catch(() => {});
  }
}

// ------------------------------------------------------------------------------------------------ restore test
/**
 * A fresh, empty Postgres cluster in dir (private socket, or SCRAM on loopback for Windows), for the restore test. Postgres refuses to run as root,
 * so when this process is root the cluster runs as `owner` ({uid, gid}; the container passes the "node" user).
 */
async function cleanupFunctions(s) {
  const rows = await s.query(
    "SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='cleanup' ORDER BY 1;",
  );
  return rows.map(([name]) => name);
}
export async function scratchCluster(bin, dir, { port = 54399, owner, tcp = process.platform === 'win32' } = {}) {
  const password = tcp ? randomBytes(32).toString('hex') : null;
  const pwfile = join(dir, 'init.pw');
  const auth = tcp ? ['--auth=scram-sha-256', '--pwfile=' + pwfile] : ['--auth=trust'];
  const options = tcp
    ? `-p ${port} -h 127.0.0.1 -c unix_socket_directories=`
    : `-k "${dir}" -p ${port} -c listen_addresses=''`;
  const data = join(dir, 'pgdata');
  if (owner) await chown(dir, owner.uid, owner.gid);
  try {
    if (tcp) {
      await writeFile(pwfile, password + '\n', { mode: 0o600, flag: 'wx' });
      if (owner) await chown(pwfile, owner.uid, owner.gid);
    }
    await must(
      'initdb',
      run(bin, 'initdb', ['-D', data, '-U', 'postgres', ...auth, '-E', 'UTF8', '--locale=C'], { owner }),
    );
  } finally {
    if (tcp) await rm(pwfile, { force: true });
  }
  await must(
    'pg_ctl start',
    run(bin, 'pg_ctl', ['-D', data, '-w', '-l', join(dir, 'pg.log'), '-o', options, 'start'], { owner }),
  );
  return {
    env: tcp ? { PGPASSWORD: password } : {},
    url: tcp
      ? `postgresql://postgres@127.0.0.1:${port}/postgres`
      : `postgresql://postgres@/postgres?host=${encodeURIComponent(dir)}&port=${port}`,
    stop: () => run(bin, 'pg_ctl', ['-D', data, '-m', 'immediate', 'stop'], { owner }),
  };
}

/**
 * Restore the dump into an empty cluster and compare every table with the source checksums. Roles are created as
 * empty NOLOGIN stand-ins (pg_dump does not carry roles); extensions that exist in plain PostgreSQL are created in
 * the same schema as the source. Errors from Supabase-only objects are kept as warnings: the test passes only when
 * every table of the backed-up schemas came back with the same rows.
 */
export async function restoreTest({ bin, dump, scratch, required }) {
  const warnings = [];
  const s = new PsqlSession(bin, scratch.url, scratch.env);
  try {
    for (const role of dump.roles) {
      if (role === 'postgres') continue;
      await s.query(
        `DO $$ BEGIN CREATE ROLE ${ident(role)} NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;`,
      );
    }
    for (const { extname, schema } of dump.extensions) {
      if (extname === 'plpgsql') continue;
      await s.query(
        `DO $$ BEGIN CREATE SCHEMA IF NOT EXISTS ${ident(schema)}; ` +
          `CREATE EXTENSION IF NOT EXISTS ${ident(extname)} WITH SCHEMA ${ident(schema)}; ` +
          `EXCEPTION WHEN others THEN NULL; END $$;`,
      );
      const [[found]] = await s.query(`SELECT count(*) FROM pg_extension WHERE extname = ${lit(extname)};`);
      if (found === '0') warnings.push(`extension ${extname} is not in plain PostgreSQL (Supabase-only), skipped`);
    }
  } finally {
    await s.close().catch(() => {});
  }
  // initdb already created public. Keep its ACL, owner comments and every object inside it,
  // omitting just the redundant CREATE SCHEMA entry in the disposable restore.
  const list = await must('pg_restore --list', run(bin, 'pg_restore', ['--list', dump.file]));
  const selection = list.out
    .split(/\r?\n/)
    .filter((line) => !/^\d+; \d+ \d+ SCHEMA - public /.test(line))
    .join('\n');
  const toc = dump.file + '.toc';
  await writeFile(toc, selection, { mode: 0o600 });
  const r = await run(bin, 'pg_restore', ['--no-password', '--use-list', toc, '-d', scratch.url, dump.file], {
    env: scratch.env,
  });
  const errors = r.err
    .split('\n')
    .filter((l) => /error:/i.test(l))
    .map((l) => l.replace(/^pg_restore:\s*/, '').slice(0, 300));
  warnings.push(...errors.slice(0, 20));
  if (errors.length > 20) warnings.push(`… ${errors.length - 20} more restore errors`);
  const v = new PsqlSession(bin, scratch.url, scratch.env);
  try {
    await v.query(SESSION_SETUP);
    const restored = await listTables(v, [...new Set(dump.tables.map((t) => t.split('.')[0]))]);
    const sums = await tableSums(
      v,
      restored.filter((t) => dump.tables.includes(t)),
    );
    const problems = compareSums(dump.sums, sums, required);
    if (dump.cleanup?.length) {
      const restoredFunctions = await cleanupFunctions(v);
      for (const name of dump.cleanup) if (!restoredFunctions.includes(name)) problems.push('missing function ' + name);
    }
    return { ok: problems.length === 0, problems, warnings, restoreExit: r.code, tables: Object.keys(sums).length };
  } finally {
    await v.close().catch(() => {});
  }
}

/** Differences between the source and the restored copy, and required tables that are missing or absent. */
export function compareSums(source, restored, required = []) {
  const problems = [];
  for (const t of required) if (!(t in source)) problems.push(`required table ${t} is not in the source database`);
  for (const [t, v] of Object.entries(source)) {
    const r = restored[t];
    if (!r) problems.push(`${t} was not restored`);
    else if (r.rows !== v.rows) problems.push(`${t}: ${v.rows} rows in the source, ${r.rows} restored`);
    else if (r.sum !== v.sum) problems.push(`${t}: same row count but different content`);
  }
  return problems;
}

// ------------------------------------------------------------------------------------------------ encryption
// File format "QMBK1": magic line, 4-byte header length, JSON header, then chunks of
// [4-byte plaintext length][12-byte IV][ciphertext][16-byte tag]. Each chunk's additional data is
// "QMBK1|<index>|<1 if last>", so a reordered, dropped or cut chunk fails to decrypt. The last chunk is always marked.
export const MAGIC = Buffer.from('QMBK1\n');
const CHUNK = 1 << 20;

export const keyId = (publicKeyPem) =>
  createHash('sha256').update(publicKeyPem.replace(/\s+/g, '')).digest('hex').slice(0, 16);

const aad = (i, last) => Buffer.from(`QMBK1|${i}|${last ? 1 : 0}`);
const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};

export async function encryptFile(input, output, publicKeyPem) {
  const key = randomBytes(32);
  const wrapped = publicEncrypt(
    { key: publicKeyPem, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
    key,
  );
  const header = Buffer.from(
    JSON.stringify({
      alg: 'RSA-OAEP-256/A256GCM',
      keyId: keyId(publicKeyPem),
      wrappedKey: wrapped.toString('base64'),
      chunk: CHUNK,
    }),
  );
  const out = createWriteStream(output);
  const write = async (b) => {
    if (!out.write(b)) await once(out, 'drain');
  };
  await write(Buffer.concat([MAGIC, u32(header.length), header]));
  const fh = await open(input, 'r');
  try {
    const size = (await fh.stat()).size;
    let offset = 0;
    let last = false;
    for (let i = 0; !last; i += 1) {
      const len = Math.min(CHUNK, size - offset);
      const buf = Buffer.alloc(len);
      if (len) await fh.read(buf, 0, len, offset);
      offset += len;
      last = offset >= size;
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', key, iv);
      c.setAAD(aad(i, last));
      const ct = Buffer.concat([c.update(buf), c.final()]);
      await write(Buffer.concat([u32(len), iv, ct, c.getAuthTag()]));
    }
  } finally {
    await fh.close();
  }
  out.end();
  await once(out, 'finish');
}

export async function decryptFile(input, output, privateKeyPem) {
  const fh = await open(input, 'r');
  const out = createWriteStream(output);
  try {
    const read = async (pos, len) => {
      const b = Buffer.alloc(len);
      const { bytesRead } = await fh.read(b, 0, len, pos);
      if (bytesRead !== len) throw new Error('backup file is cut short');
      return b;
    };
    if (!(await read(0, MAGIC.length)).equals(MAGIC)) throw new Error('not a QuizMan backup file (QMBK1)');
    let pos = MAGIC.length;
    const hlen = (await read(pos, 4)).readUInt32BE();
    const header = JSON.parse((await read(pos + 4, hlen)).toString());
    pos += 4 + hlen;
    const key = privateDecrypt(
      { key: privateKeyPem, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
      Buffer.from(header.wrappedKey, 'base64'),
    );
    const size = (await fh.stat()).size;
    for (let i = 0; ; i += 1) {
      const len = (await read(pos, 4)).readUInt32BE();
      const iv = await read(pos + 4, 12);
      const ct = await read(pos + 16, len);
      const tag = await read(pos + 16 + len, 16);
      pos += 32 + len;
      const last = pos >= size;
      const d = createDecipheriv('aes-256-gcm', key, iv);
      d.setAAD(aad(i, last));
      d.setAuthTag(tag);
      const pt = Buffer.concat([d.update(ct), d.final()]); // throws if anything was changed, reordered or cut
      if (!out.write(pt)) await once(out, 'drain');
      if (last) break;
    }
    return header;
  } finally {
    await fh.close();
    out.end();
    await once(out, 'finish');
  }
}

// ------------------------------------------------------------------------------------------------ one job
/** The whole job for one database. Returns the encrypted file and the manifest the Worker stores beside it. */
export async function backupOne({ target, url, bin, publicKeyPem, workdir, owner, port, tcp, now = () => new Date() }) {
  const spec = TARGETS[target];
  if (!spec) throw new Error(`unknown target ${target}`);
  const startedAt = now().toISOString();
  const dir = await mkdtemp(join(workdir ?? tmpdir(), `qm-${target}-`));
  // the scratch cluster may run as another user, so it lives under the system temp directory, not in workdir
  const scratchDir = await mkdtemp(join(tmpdir(), `qm-${target}-restore-`));
  let scratch;
  try {
    const dump = await dumpDatabase({ bin, url, schemas: spec.schemas, dir, name: target });
    scratch = await scratchCluster(bin, scratchDir, { owner, port, tcp });
    const test = await restoreTest({ bin, dump, scratch, required: spec.required });
    const plainSha256 = await sha256File(dump.file);
    const plainBytes = (await stat(dump.file)).size;
    const encrypted = join(dir, `${target}.qmbk`);
    await encryptFile(dump.file, encrypted, publicKeyPem);
    await rm(dump.file, { force: true }); // only the encrypted copy is kept, until the Worker has stored it
    const manifest = {
      format: 'quizman-backup/1',
      target,
      startedAt,
      finishedAt: now().toISOString(),
      serverVersion: dump.serverVersion,
      schemas: spec.schemas,
      dump: { format: 'pg_dump custom', bytes: plainBytes, sha256: plainSha256 },
      encrypted: {
        bytes: (await stat(encrypted)).size,
        sha256: await sha256File(encrypted),
        keyId: keyId(publicKeyPem),
      },
      tables: Object.fromEntries(Object.entries(dump.sums).map(([t, v]) => [t, v.rows])),
      restoreTest: { ok: test.ok, problems: test.problems, warnings: test.warnings, tables: test.tables },
    };
    return { ok: test.ok, file: encrypted, dir, manifest };
  } catch (e) {
    await rm(dir, { recursive: true, force: true });
    throw e;
  } finally {
    await scratch?.stop().catch(() => {});
    await rm(scratchDir, { recursive: true, force: true });
  }
}

// ------------------------------------------------------------------------------------------------ container server
// The Worker calls this over the container's port 8080: POST /run {"target"} runs a job; GET /file?target= streams the
// encrypted file; POST /forget?target= deletes it. One job at a time.
export function serve({ port = 8080, env = process.env } = {}) {
  const bin = env.PG_BIN ?? '/usr/bin';
  const results = new Map();
  let busy = false;
  const send = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://backup');
    const target = u.searchParams.get('target') ?? '';
    try {
      if (req.method === 'GET' && u.pathname === '/ping') return send(res, 200, { ok: true });
      if (req.method === 'POST' && u.pathname === '/run') {
        if (busy) return send(res, 409, { ok: false, error: 'a backup is already running' });
        const url = target === 'game' ? env.GAME_DB_URL : target === 'cms' ? env.CMS_DB_URL : undefined;
        if (!url) return send(res, 400, { ok: false, error: `no database URL for target "${target}"` });
        busy = true;
        try {
          const r = await backupOne({
            target,
            url,
            bin,
            publicKeyPem: env.BACKUP_PUBLIC_KEY,
            workdir: env.BACKUP_WORKDIR,
          });
          results.set(target, r);
          return send(res, 200, { ok: r.ok, manifest: r.manifest });
        } finally {
          busy = false;
        }
      }
      if (req.method === 'GET' && u.pathname === '/file') {
        const r = results.get(target);
        if (!r) return send(res, 404, { ok: false, error: 'no file for this target' });
        res.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-length': String(r.manifest.encrypted.bytes),
        });
        return createReadStream(r.file).pipe(res);
      }
      if (req.method === 'POST' && u.pathname === '/forget') {
        const r = results.get(target);
        if (r) await rm(r.dir, { recursive: true, force: true });
        results.delete(target);
        return send(res, 200, { ok: true });
      }
      return send(res, 404, { ok: false, error: 'not found' });
    } catch (e) {
      return send(res, 500, { ok: false, error: String(e?.message ?? e).slice(0, 2000) });
    }
  });
  server.listen(port);
  return server;
}

if (process.argv[2] === 'serve') serve();
