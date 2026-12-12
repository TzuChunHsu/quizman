'use strict';
// QuizMan CMS boot supervisor. The CMS Worker starts the stock directus/directus:12.7.0 image with
// `node -e <this file>` in place of its entrypoint (src/boot-script.generated.ts), so the container reports why it
// stops instead of only an exit code (Owner report 2026-12-12 00:03 UTC: exit code 1 after 10 s, empty database).
//
// 1. Checks the database the way Directus will reach it, one stage at a time, with the image's own `pg` client and the
//    same TLS settings (CA from DB_SSL__CA or DB_SSL__CA_FILE, certificate and host name verified): DNS, TCP, TLS,
//    authentication, a query, and the right to create a table in the schema Directus installs into (rolled back).
// 2. Runs `node cli.js bootstrap` exactly as the image's docker-entrypoint.cjs does, copying its output to the
//    container log and keeping the last lines with every secret value removed.
// 3. On success hands over to pm2-runtime as docker-entrypoint.cjs does. On failure keeps the exit code, holds the
//    report for REPORT_HOLD_MS so the Worker can read it, then exits with that same code.
//
// The report is served on REPORT_PORT inside the container only; the Worker reads it and shows it behind Cloudflare
// Access. It never holds an environment value, a connection string, or any text in which a secret appears.
//
// It loads `pg` and reads Directus's output as 12.7.0 has them: after a Directus upgrade, run it against the real image
// again (docs/CMS_RUNTIME_ROOT_CAUSE.md, cases A to E) before deploying.

const { spawn } = require('node:child_process');
const { createRequire } = require('node:module');
const { realpathSync, readFileSync } = require('node:fs');
const crypto = require('node:crypto');
const dns = require('node:dns');
const http = require('node:http');
const net = require('node:net');
const tls = require('node:tls');

const node = process.execPath;
const env = process.env;
const REPORT_PORT = Number(env.QUIZMAN_REPORT_PORT || 8056);
const REPORT_HOLD_MS = Number(env.QUIZMAN_REPORT_HOLD_MS || 120000);
const STEP_TIMEOUT_MS = 10000;
const KEEP_LINES = 80;

const SECRET_NAME = /KEY|SECRET|PASSWORD|TOKEN/;
const secrets = Object.entries(env)
  .filter(([k, v]) => SECRET_NAME.test(k) && typeof v === 'string' && v.length >= 4)
  .map(([, v]) => v)
  .sort((a, b) => b.length - a.length);

function clean(text) {
  let t = String(text);
  for (const s of secrets) t = t.split(s).join('[redacted]');
  t = t.replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, 'postgres://[redacted]');
  return t.length > 600 ? t.slice(0, 600) + '…' : t;
}

const report = {
  version: 1,
  bootId: crypto.randomUUID(),
  startedAt: new Date().toISOString(),
  state: 'checking', // checking | bootstrapping | running | failed
  phase: 'preflight',
  stages: [],
  bootstrap: { phase: null, exitCode: null, signal: null, seconds: null, error: null, errorCode: null, lines: [] },
  directusTables: null,
};
const t0 = Date.now();
const log = (line) => process.stdout.write(JSON.stringify(Object.assign({ quizman: 'boot' }, line)) + '\n');

function stage(name, status, fields) {
  const s = Object.assign({ stage: name, status }, fields || {});
  if (s.message) s.message = clean(s.message);
  report.stages.push(s);
  log(s);
  return s;
}

function errFields(e) {
  return { code: (e && (e.code || e.name)) || 'ERROR', message: e && e.message ? e.message : String(e) };
}

function withTimeout(promise, ms, what) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(Object.assign(new Error(what + ' took longer than ' + ms + ' ms'), { code: 'ETIMEDOUT' })),
        ms,
      );
    }),
  ]).finally(() => clearTimeout(timer));
}

// --- report server -------------------------------------------------------------------------------------------------
const server = http.createServer((req, res) => {
  if (req.method !== 'GET' || req.url !== '/report') {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(Object.assign({}, report, { uptimeSeconds: Math.round((Date.now() - t0) / 1000) })));
});
server.on('error', (e) => log({ stage: 'report_server', status: 'fail', code: e.code }));
server.listen(REPORT_PORT, '0.0.0.0');

// --- database preflight -------------------------------------------------------------------------------------------
function caText() {
  if (env.DB_SSL__CA_FILE) return { text: readFileSync(env.DB_SSL__CA_FILE, 'utf8'), source: 'DB_SSL__CA_FILE' };
  if (env.DB_SSL__CA) return { text: env.DB_SSL__CA, source: 'DB_SSL__CA' };
  return { text: null, source: null };
}

function describeCa(text) {
  const blocks = text.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) || [];
  return blocks.map((b) => {
    const c = new crypto.X509Certificate(b);
    return {
      subject: c.subject.replace(/\n/g, ', '),
      issuer: c.issuer.replace(/\n/g, ', '),
      validTo: c.validTo,
      ca: c.ca,
      sha256: c.fingerprint256,
    };
  });
}

function peerChain(cert) {
  const out = [];
  const seen = new Set();
  for (let c = cert; c && c.fingerprint256 && !seen.has(c.fingerprint256); c = c.issuerCertificate) {
    seen.add(c.fingerprint256);
    out.push({
      subject: c.subject && c.subject.CN,
      issuer: c.issuer && c.issuer.CN,
      altNames: c.subjectaltname,
      validTo: c.valid_to,
      sha256: c.fingerprint256,
    });
  }
  return out;
}

// Postgres SSLRequest, then a TLS handshake on the same socket.
function startTls(host, port, address, options) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: address, port });
    socket.once('error', reject);
    socket.once('connect', () => socket.write(Buffer.from([0, 0, 0, 8, 4, 210, 22, 47])));
    socket.once('data', (b) => {
      const answer = String.fromCharCode(b[0]);
      if (answer !== 'S') {
        socket.destroy();
        reject(
          Object.assign(new Error('server answered ' + JSON.stringify(answer) + ' to SSLRequest'), {
            code: 'SSL_NOT_OFFERED',
          }),
        );
        return;
      }
      const t = tls.connect(Object.assign({ socket, servername: net.isIP(host) ? undefined : host }, options));
      t.once('secureConnect', () => {
        const chain = peerChain(t.getPeerCertificate(true));
        const result = {
          authorized: t.authorized,
          authorizationError: t.authorizationError || null,
          protocol: t.getProtocol(),
          chain,
        };
        t.destroy();
        resolve(result);
      });
      t.once('error', (e) => {
        t.destroy();
        reject(e);
      });
    });
  });
}

async function preflight() {
  const host = env.DB_HOST;
  const port = Number(env.DB_PORT || 5432);
  const verify = String(env.DB_SSL__REJECT_UNAUTHORIZED) !== 'false';
  const ca = caText();
  let caPem = null;
  if (!ca.text) {
    stage('cms_db_ca', 'fail', { code: 'CA_MISSING', message: 'no DB_SSL__CA or DB_SSL__CA_FILE' });
  } else {
    try {
      const certs = describeCa(ca.text);
      if (!certs.length) throw Object.assign(new Error('no PEM certificate block'), { code: 'CA_NOT_PEM' });
      caPem = ca.text;
      stage('cms_db_ca', 'pass', { source: ca.source, verify, certificates: certs });
    } catch (e) {
      stage('cms_db_ca', 'fail', Object.assign({ source: ca.source }, errFields(e)));
    }
  }

  let address;
  try {
    const all = await withTimeout(dns.promises.lookup(host, { all: true }), STEP_TIMEOUT_MS, 'DNS lookup');
    address = all[0].address;
    stage('cms_db_dns', 'pass', { host, addresses: all.map((a) => a.address + ' (IPv' + a.family + ')') });
  } catch (e) {
    stage('cms_db_dns', 'fail', Object.assign({ host }, errFields(e)));
    return;
  }

  const t = Date.now();
  try {
    await withTimeout(
      new Promise((resolve, reject) => {
        const s = net.connect({ host: address, port });
        s.once('connect', () => (s.destroy(), resolve()));
        s.once('error', reject);
      }),
      STEP_TIMEOUT_MS,
      'TCP connect',
    );
    stage('cms_db_tcp', 'pass', { address, port, ms: Date.now() - t });
  } catch (e) {
    stage('cms_db_tcp', 'fail', Object.assign({ address, port }, errFields(e)));
    return;
  }

  try {
    const r = await withTimeout(
      startTls(host, port, address, { ca: caPem || undefined, rejectUnauthorized: true }),
      STEP_TIMEOUT_MS,
      'TLS handshake',
    );
    stage('cms_db_tls', 'pass', {
      verified: r.authorized,
      hostnameChecked: !net.isIP(host),
      protocol: r.protocol,
      serverChain: r.chain,
    });
  } catch (e) {
    // Read what the server presents, without verifying and without sending anything, so the report can show which
    // CA its certificate needs. Directus itself keeps verification on.
    let presented = null;
    try {
      presented = (
        await withTimeout(
          startTls(host, port, address, { rejectUnauthorized: false }),
          STEP_TIMEOUT_MS,
          'TLS handshake',
        )
      ).chain;
    } catch {
      presented = null;
    }
    stage('cms_db_tls', 'fail', Object.assign({ serverChain: presented }, errFields(e)));
    return;
  }

  const api = realpathSync(require.resolve('/directus/node_modules/@directus/api/package.json'));
  const { Client } = createRequire(api)('pg');
  const variants = [{ name: 'DB_SSL__CA', ssl: { ca: caPem || undefined, rejectUnauthorized: verify } }];
  const client = new Client({
    host,
    port,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    database: env.DB_DATABASE,
    ssl: variants[0].ssl,
    connectionTimeoutMillis: STEP_TIMEOUT_MS,
    application_name: 'quizman-cms-preflight',
  });
  try {
    await withTimeout(client.connect(), STEP_TIMEOUT_MS + 1000, 'Postgres connect');
    stage('cms_db_auth', 'pass', { user: env.DB_USER, database: env.DB_DATABASE });
  } catch (e) {
    stage(
      'cms_db_auth',
      'fail',
      Object.assign({ user: env.DB_USER, database: env.DB_DATABASE, severity: e.severity }, errFields(e)),
    );
    client.end().catch(() => {});
    return;
  }
  try {
    const q = await client.query(
      "select 1 as one, current_database() as db, current_user as usr, current_schema() as sch, current_setting('search_path') as path, " +
        "split_part(version(), ' ', 2) as pg, has_schema_privilege(current_schema(), 'USAGE') as can_use, has_schema_privilege(current_schema(), 'CREATE') as can_create, " +
        "(select count(*)::int from information_schema.tables where table_schema = current_schema() and table_name like 'directus\\_%') as directus_tables, " +
        "to_regclass('directus_collections') is not null as installed",
    );
    const r = q.rows[0];
    report.directusTables = r.directus_tables;
    stage('cms_db_select', 'pass', {
      select1: r.one,
      currentDatabase: r.db,
      currentUser: r.usr,
      currentSchema: r.sch,
      searchPath: r.path,
      postgres: r.pg,
      directusTables: r.directus_tables,
      installed: r.installed,
    });
    if (!r.can_use || !r.can_create) {
      stage('cms_db_schema_permissions', 'fail', {
        schema: r.sch,
        usage: r.can_use,
        create: r.can_create,
        code: '42501',
      });
    } else {
      // A real CREATE TABLE in the schema Directus installs into, rolled back so nothing is left behind.
      await client.query('begin');
      try {
        await client.query('create table quizman_preflight_check (id int)');
        stage('cms_db_schema_permissions', 'pass', {
          schema: r.sch,
          usage: true,
          create: true,
          createTable: 'ok (rolled back)',
        });
      } catch (e) {
        stage(
          'cms_db_schema_permissions',
          'fail',
          Object.assign({ schema: r.sch, usage: r.can_use, create: r.can_create }, errFields(e)),
        );
      } finally {
        await client.query('rollback').catch(() => {});
      }
    }
  } catch (e) {
    stage('cms_db_select', 'fail', errFields(e));
  } finally {
    await client.end().catch(() => {});
  }
}

// --- bootstrap and hand-over --------------------------------------------------------------------------------------
const PHASES = [
  [/Initializing bootstrap/, 'waiting_for_database'],
  [/Installing Directus system tables/, 'install'],
  [/Database already initialized/, 'already_installed'],
  [/Running migrations/, 'migrations'],
  [/^Done$/, 'done'],
];

// The first error Directus or Node printed, and its code: what the report leads with.
function noteError(message, code) {
  const b = report.bootstrap;
  if (message && !b.error) b.error = clean(message);
  if (code && !b.errorCode) b.errorCode = clean(code);
}

function keep(line) {
  if (!line.trim()) return;
  let msg = line;
  try {
    const j = JSON.parse(line);
    msg = typeof j.msg === 'string' ? j.msg : line;
    if (j.level >= 50 && typeof j.msg === 'string') noteError(j.msg, null);
    if (j.err) {
      msg += ' | ' + (j.err.type || '') + ': ' + (j.err.message || '') + (j.err.code ? ' (' + j.err.code + ')' : '');
      noteError(
        (j.err.type || 'Error') + ': ' + (j.err.message || ''),
        j.err.code || (/^(\w+):/.exec(j.err.stack || '') || [])[1],
      );
    }
  } catch {
    // not a pino line: console.error(err) from the CLI prints "error: <message>" or "Error: <message>", then "code: '...'"
    const m = /^\s*((?:[A-Za-z]*Error|error)(?: \[[A-Z_]+\])?: .+)$/.exec(line);
    if (m) noteError(m[1], null);
    const c = /^\s*code: '([^']+)'/.exec(line);
    if (c) noteError(null, c[1]);
  }
  for (const [re, phase] of PHASES) if (re.test(msg)) report.bootstrap.phase = phase;
  const lines = report.bootstrap.lines;
  lines.push(clean(line));
  if (lines.length > KEEP_LINES) lines.shift();
}

function pipe(stream, out) {
  let buf = '';
  stream.on('data', (chunk) => {
    out.write(chunk);
    buf += chunk.toString('utf8');
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      keep(buf.slice(0, i));
      buf = buf.slice(i + 1);
    }
  });
  stream.on('end', () => buf && keep(buf));
}

function bootstrap() {
  return new Promise((resolve) => {
    report.state = 'bootstrapping';
    report.phase = 'bootstrap';
    // before "Initializing bootstrap" the CLI is loading: createCli() -> loadExtensions() -> isInstalled() (a query)
    report.bootstrap.phase = 'cli_init';
    const b0 = Date.now();
    const child = spawn(node, ['cli.js', 'bootstrap'], { cwd: '/directus', stdio: ['ignore', 'pipe', 'pipe'] });
    pipe(child.stdout, process.stdout);
    pipe(child.stderr, process.stderr);
    child.on('close', (code, signal) => {
      report.bootstrap.exitCode = code;
      report.bootstrap.signal = signal;
      report.bootstrap.seconds = Math.round((Date.now() - b0) / 100) / 10;
      resolve(code === null ? 1 : code);
    });
  });
}

function handOver() {
  const api = realpathSync(require.resolve('/directus/node_modules/@directus/api/package.json'));
  const pm2Runtime = createRequire(api).resolve('pm2/bin/pm2-runtime');
  report.state = 'running';
  report.phase = 'directus';
  log({ stage: 'handover', status: 'pass', seconds: Math.round((Date.now() - t0) / 1000) });
  const pm2 = spawn(node, [pm2Runtime, 'start', 'ecosystem.config.cjs'], { cwd: '/directus', stdio: 'inherit' });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT']) process.on(signal, () => pm2.kill(signal));
  pm2.on('exit', (code, signal) => {
    report.state = 'failed';
    report.phase = 'directus_exited';
    log({ stage: 'directus', status: 'fail', exitCode: code, signal });
    if (signal) process.kill(process.pid, signal);
    else process.exit(code === null ? 0 : code);
  });
  pm2.on('error', (err) => {
    log({ stage: 'directus', status: 'fail', code: err.code, message: clean(err.message) });
    process.exit(1);
  });
}

(async () => {
  try {
    await preflight();
  } catch (e) {
    stage('preflight', 'fail', errFields(e));
  }
  const code = await bootstrap();
  if (code === 0) {
    stage('cms_bootstrap', 'pass', { seconds: report.bootstrap.seconds, phase: report.bootstrap.phase });
    handOver();
    return;
  }
  report.state = 'failed';
  report.phase = 'bootstrap_failed';
  stage('cms_bootstrap', 'fail', {
    exitCode: code,
    seconds: report.bootstrap.seconds,
    phase: report.bootstrap.phase,
    code: 'EXIT_' + code,
  });
  // stop on the Worker's word or after the hold, always with Directus's own exit code
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(code));
  setTimeout(() => process.exit(code), REPORT_HOLD_MS).unref();
  server.ref();
})();
