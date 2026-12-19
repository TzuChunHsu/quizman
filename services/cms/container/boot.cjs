'use strict';
// QuizMan CMS boot supervisor. The CMS Worker starts the stock directus/directus:12.7.0 image with
// `node -e <this file>` in place of its entrypoint (src/boot-script.generated.ts). It runs the same two steps as the
// image's own /directus/docker-entrypoint.cjs, in the same way, and adds what that file cannot give:
//
//   docker-entrypoint.cjs (12.7.0)                      this file
//   spawnSync(node, ['cli.js', 'bootstrap'], inherit)   spawn(node, ['cli.js', 'bootstrap']), output piped
//   exit(status) when bootstrap fails                   same exit code, after holding the report for the Worker
//   spawn(node, [pm2-runtime, 'start',                  same command and cwd, output piped instead of inherited
//     'ecosystem.config.cjs'], inherit)
//   forward SIGINT/SIGTERM/SIGHUP/SIGQUIT to pm2        same
//   exit with pm2's code or signal                      same; when Directus never answered, after holding the report
//
// Added before step 1: a database check one stage at a time (DNS, TCP, TLS with the CA and host name verified, login,
// round trips, CREATE TABLE rolled back) with the image's own `pg` client. Added after step 2: Directus counts as ready
// only when GET /server/ping on its own port answers 200 "pong"; pm2 calling the app "online" is not enough.
//
// Every line a child prints goes through clean() before it reaches the container log or the report, whole lines only,
// so a secret split across two reads of the pipe is still caught. The report is served on REPORT_PORT inside the
// container only; the Worker reads it and shows it behind Cloudflare Access.
//
// Directus's log lines are matched as 12.7.0 prints them (docs/CMS_RUNTIME_ROOT_CAUSE.md). After a Directus upgrade,
// run the real image again before deploying.

const { spawn } = require('node:child_process');
const { createRequire } = require('node:module');
const { realpathSync, readFileSync } = require('node:fs');
const { StringDecoder } = require('node:string_decoder');
const crypto = require('node:crypto');
const dns = require('node:dns');
const http = require('node:http');
const net = require('node:net');
const tls = require('node:tls');

const env = process.env;
const node = process.execPath;
const DIR = env.QUIZMAN_DIRECTUS_DIR || '/directus';
const REPORT_PORT = Number(env.QUIZMAN_REPORT_PORT || 8056);
const REPORT_HOLD_MS = Number(env.QUIZMAN_REPORT_HOLD_MS || 120000);
const DIRECTUS_PORT = Number(env.PORT || 8055);
const STEP_TIMEOUT_MS = 10000;
const READY_POLL_MS = Number(env.QUIZMAN_READY_POLL_MS || 1000);
const HEALTH_EVERY_MS = 30000;
const KEEP_LINES = 120;
const LINE_MAX = 600;
// A line still open after this many characters is written out except for its tail, so a child that never prints a
// newline cannot grow the buffer without end; the tail kept back is longer than any secret or token.
const OPEN_LINE_MAX = 65536;
const OPEN_LINE_KEEP = 8192;

// --- secrets -------------------------------------------------------------------------------------------------------
const SECRET_NAME = /KEY|SECRET|PASSWORD|TOKEN/;
const NOT_A_SECRET = /^(?:true|false|null|undefined|\d+)$/i;

/** Every form in which a secret value can show up in a log line: as is, JSON-escaped and URL-encoded. */
function secretValues(source) {
  const out = new Set();
  for (const [k, v] of Object.entries(source)) {
    if (!SECRET_NAME.test(k) || typeof v !== 'string' || v.length < 4 || NOT_A_SECRET.test(v)) continue;
    for (const form of [v, JSON.stringify(v).slice(1, -1), encodeURIComponent(v)]) if (form.length >= 4) out.add(form);
  }
  return [...out].sort((a, b) => b.length - a.length);
}

const PATTERNS = [
  [/postgres(?:ql)?:\/\/[^\s"'<>]+/gi, 'postgres://[redacted]'],
  [/\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}/g, '[redacted-jwt]'],
  [/\b((?:directus_session_token|directus_refresh_token|CF_Authorization)=)[^;\s"',]+/gi, '$1[redacted]'],
  [
    /((?:authorization|cf-access-jwt-assertion|x-amz-security-token)["']?\s*[:=]\s*["']?)(?:Bearer\s+)?[^\s"',;]+/gi,
    '$1[redacted]',
  ],
  [
    /(\b(?:password|access_token|refresh_token|token|secret|license_key)["']?\s*[:=]\s*["'])[^"']*(["'])/gi,
    '$1[redacted]$2',
  ],
  [/(AWS4-HMAC-SHA256 Credential=)[^\s,"]+/g, '$1[redacted]'],
];

/** The text with every secret value, connection string, token and cookie value replaced. */
function redact(text, secrets) {
  let t = String(text);
  for (const s of secrets) if (t.includes(s)) t = t.split(s).join('[redacted]');
  for (const [re, to] of PATTERNS) t = t.replace(re, to);
  return t;
}

const SECRETS = secretValues(env);
const clean = (text) => redact(text, SECRETS);
const short = (text, max) => {
  const t = clean(text);
  const m = max || LINE_MAX;
  return t.length > m ? t.slice(0, m) + '…' : t;
};

// --- report --------------------------------------------------------------------------------------------------------
const t0 = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const since = () => Date.now() - t0;
const seconds = (ms) => Math.round(ms / 100) / 10;

function imageIdentity() {
  const id = { directusVersion: null, entrypointSha256: null, node: process.version };
  try {
    id.directusVersion = JSON.parse(readFileSync(DIR + '/package.json', 'utf8')).version || null;
  } catch {
    // reported as null
  }
  try {
    id.entrypointSha256 = crypto
      .createHash('sha256')
      .update(readFileSync(DIR + '/docker-entrypoint.cjs'))
      .digest('hex');
  } catch {
    // reported as null
  }
  return id;
}

const report = {
  version: 2,
  bootId: crypto.randomUUID(),
  startedAt: iso(t0),
  updatedAt: iso(t0),
  state: 'starting', // starting | ready | failed
  phase: 'container_starting',
  phases: [],
  stages: [],
  image: imageIdentity(),
  bootstrap: { phase: null, exitCode: null, signal: null, seconds: null, error: null, errorCode: null },
  server: {
    pm2Exits: [],
    events: [],
    exitCode: null,
    signal: null,
    listeningAt: null,
    readyAt: null,
    lastPing: null,
    lastSuccessfulPingAt: null,
    error: null,
    errorCode: null,
    licence: null,
  },
  timings: { dbRoundTripMs: null, readySeconds: null },
  resources: null,
  directusTables: null,
  acceptance: null,
  lines: [],
};
// Cleaned value by value, not as serialized text: a pattern run over JSON text can eat an escape and break the JSON.
const cleanJson = (value) => JSON.stringify(value, (k, v) => (typeof v === 'string' ? clean(v) : v));
const log = (line) => process.stdout.write(cleanJson(Object.assign({ quizman: 'boot' }, line)) + '\n');
const touch = () => (report.updatedAt = iso(Date.now()));

// Phases, in the order a healthy start goes through them, each with when it started and ended, so the report shows
// where the time went and where a start stopped.
const PHASE_ORDER = [
  'container_starting',
  'db_preflight',
  'cli_init',
  'extensions_init',
  'db_bootstrap',
  'db_migrations',
  'admin_init',
  'bootstrap_completed',
  'pm2_starting',
  'server_starting',
  'http_listening',
  'http_ready',
  'application_ready',
];

function current() {
  const p = report.phases[report.phases.length - 1];
  return p && p.status === 'running' ? p : null;
}

function closePhase(status, fields) {
  const p = current();
  if (!p) return;
  const now = since();
  Object.assign(p, { status, endedAt: iso(t0 + now), ms: now - p.startMs }, fields || {});
}

/** Starts a phase, closing the one before as passed. A phase earlier than the last one is ignored. */
function enter(name, fields) {
  const last = report.phases[report.phases.length - 1];
  if (last && PHASE_ORDER.indexOf(last.name) >= PHASE_ORDER.indexOf(name)) return;
  closePhase('pass');
  const now = since();
  report.phases.push(Object.assign({ name, status: 'running', startedAt: iso(t0 + now), startMs: now }, fields || {}));
  report.phase = name;
  touch();
  log({ stage: 'phase', phase: name, atSeconds: seconds(now) });
}

/** A point in time rather than a span: enters and passes at once. */
function reach(name, fields) {
  enter(name, fields);
  if (current() && current().name === name) closePhase('pass');
}

function fail(code, message) {
  const p = current();
  const failedIn = p ? p.name : report.phase;
  closePhase('fail', { code });
  report.state = 'failed';
  report.phase = 'application_failed';
  report.phases.push({
    name: 'application_failed',
    status: 'fail',
    startedAt: iso(Date.now()),
    startMs: since(),
    failedIn,
    code,
    error: message ? short(message) : null,
  });
  touch();
  log({ stage: 'application_failed', failedIn, code, message: message ? short(message) : null });
}

function stage(name, status, fields) {
  const s = Object.assign({ stage: name, status }, fields || {});
  if (s.message) s.message = short(s.message);
  report.stages.push(s);
  touch();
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

// CPU and memory of the whole container, as its cgroup counts them (v2, then v1). Null where it cannot be read.
function readNumber(path) {
  try {
    const t = readFileSync(path, 'utf8').trim();
    return t === 'max' ? null : Number(t);
  } catch {
    return undefined;
  }
}
function resources() {
  const r = { memoryMb: null, memoryPeakMb: null, memoryLimitMb: null, cpuSeconds: null, oomKills: null };
  const mb = (n) => (typeof n === 'number' && Number.isFinite(n) && n < 2 ** 50 ? Math.round(n / 1048576) : null);
  const v2 = readNumber('/sys/fs/cgroup/memory.current');
  if (v2 !== undefined) {
    r.memoryMb = mb(v2);
    r.memoryPeakMb = mb(readNumber('/sys/fs/cgroup/memory.peak'));
    r.memoryLimitMb = mb(readNumber('/sys/fs/cgroup/memory.max'));
    try {
      const m = /usage_usec (\d+)/.exec(readFileSync('/sys/fs/cgroup/cpu.stat', 'utf8'));
      if (m) r.cpuSeconds = seconds(Number(m[1]) / 1000);
    } catch {
      // left null
    }
    try {
      const m = /oom_kill (\d+)/.exec(readFileSync('/sys/fs/cgroup/memory.events', 'utf8'));
      if (m) r.oomKills = Number(m[1]);
    } catch {
      // left null
    }
  } else {
    r.memoryMb = mb(readNumber('/sys/fs/cgroup/memory/memory.usage_in_bytes'));
    r.memoryPeakMb = mb(readNumber('/sys/fs/cgroup/memory/memory.max_usage_in_bytes'));
    r.memoryLimitMb = mb(readNumber('/sys/fs/cgroup/memory/memory.limit_in_bytes'));
    const cpu = readNumber('/sys/fs/cgroup/cpuacct/cpuacct.usage');
    if (typeof cpu === 'number') r.cpuSeconds = seconds(cpu / 1e6);
  }
  return r;
}

// --- report server -------------------------------------------------------------------------------------------------
const server = http.createServer((req, res) => {
  if (req.method !== 'GET' || req.url !== '/report') {
    res.writeHead(404).end();
    return;
  }
  report.resources = resources();
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(cleanJson(Object.assign({}, report, { uptimeSeconds: Math.round(since() / 1000) })));
});
server.on('error', (e) => log({ stage: 'report_server', status: 'fail', code: e.code }));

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

  const api = realpathSync(require.resolve(DIR + '/node_modules/@directus/api/package.json'));
  const { Client } = createRequire(api)('pg');
  const client = new Client({
    host,
    port,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    database: env.DB_DATABASE,
    ssl: { ca: caPem || undefined, rejectUnauthorized: verify },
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
    // three plain round trips: the least every query Directus sends costs
    const rtt = [];
    for (let i = 0; i < 3; i++) {
      const q0 = Date.now();
      await client.query('select 1');
      rtt.push(Date.now() - q0);
    }
    report.timings.dbRoundTripMs = rtt.sort((a, b) => a - b)[1];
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
      roundTripMs: report.timings.dbRoundTripMs,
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

// --- child output --------------------------------------------------------------------------------------------------
// What Directus 12.7.0 prints at each step of `cli.js bootstrap` (at LOG_LEVEL=debug), and what pm2 7 prints.
const BOOTSTRAP_MARKS = [
  [/^Syncing extensions from configured storage location/, 'extensions_init'],
  [/^Extensions loaded$|^Loaded extensions:/, 'extensions_loaded'],
  [/^Initializing bootstrap/, 'db_bootstrap'],
  [/^Installing Directus system tables/, 'install'],
  [/^Database already initialized/, 'already_installed'],
  [/^Running migrations/, 'db_migrations'],
  [/^Setting up first admin role|^Adding first admin user|^Skipping creation of default Admin/, 'admin_init'],
  [/^Done$/, 'done'],
];
// Points in the server's start, for how long its extension load and licence check take.
const SERVER_EVENTS = [
  [/PM2 log: App \[[^\]]+\] online/, 'pm2_online'],
  [/^Extensions loaded$/, 'extensions_loaded'],
  [/licen[cs]e/i, 'licence_check'],
  [/^Server started at /, 'server_started'],
  // ka-publish adds missing QuizMan tables, then roles and permissions, after the server starts (its index.js)
  [/^ka-publish table setup: /, 'ka_tables_done'],
  [/^ka-publish access /, 'ka_access_done'],
  [/^ka-publish (?:setup failed|access setup skipped|table setup skipped)/, 'ka_setup_failed'],
];
/** ka-publish's setup is over (done, skipped or failed): the acceptance check can look at roles and collections. */
const KA_SETUP_OVER = new Set(['ka_access_done', 'ka_setup_failed']);
let kaSetupOver = null;
const BOOTSTRAP_PHASES = new Set(['extensions_init', 'db_bootstrap', 'db_migrations', 'admin_init']);

/**
 * An error line from a child. The latest one is kept as `error` (the one just before an exit is the one that ended it)
 * and the last few in `errors`, so an earlier warning-level error does not hide the cause.
 */
function noteError(target, message, code) {
  if (message) {
    target.error = short(message);
    target.errorCode = code ? short(code, 80) : null;
    target.errors = (target.errors || []).concat(target.error).slice(-5);
  } else if (code && !target.errorCode) target.errorCode = short(code, 80);
}

/** One cleaned line from a child: what it says about the start, the first error, and a copy in the report. */
function observe(source, line) {
  if (!line.trim()) return;
  report.lines.push(short('[' + source + '] ' + line));
  if (report.lines.length > KEEP_LINES) report.lines.shift();
  touch();
  const target = source === 'bootstrap' ? report.bootstrap : report.server;
  let msg = line;
  try {
    const j = JSON.parse(line);
    msg = typeof j.msg === 'string' ? j.msg : line;
    const serious = typeof j.level !== 'number' || j.level >= 50;
    if (serious && (typeof j.msg === 'string' || j.err)) {
      const parts = [typeof j.msg === 'string' ? j.msg : null];
      if (j.err) parts.push((j.err.type || 'Error') + ': ' + (j.err.message || ''));
      noteError(
        target,
        parts.filter(Boolean).join(' | '),
        (j.err && (j.err.code || (/^(\w+):/.exec(j.err.stack || '') || [])[1])) || null,
      );
    }
    if (source === 'server' && (/licen[cs]e/i.test(msg) || /^License/.test((j.err && j.err.type) || '')))
      report.server.licence = short(
        msg + (j.err ? ' | ' + (j.err.type || '') + ': ' + (j.err.message || '') : ''),
        300,
      );
  } catch {
    // not a pino line: console.error(err) from the CLI prints "error: <message>" or "Error: <message>", then "code: '...'"
    const m = /^\s*((?:[A-Za-z]*Error|error)(?: \[[A-Z_]+\])?: .+)$/.exec(line);
    if (m) noteError(target, m[1], null);
    const c = /^\s*code: '([^']+)'/.exec(line);
    if (c) noteError(target, null, c[1]);
  }
  if (source === 'bootstrap') {
    for (const [re, mark] of BOOTSTRAP_MARKS) {
      if (!re.test(msg)) continue;
      report.bootstrap.phase = mark;
      if (BOOTSTRAP_PHASES.has(mark)) enter(mark);
    }
    return;
  }
  if (/PM2 log: App \[[^\]]+\] starting in/.test(msg)) enter('server_starting');
  for (const [re, what] of SERVER_EVENTS) {
    if (!re.test(msg)) continue;
    const seen = report.server.events.some((e) => e.what === what);
    if (!seen && report.server.events.length < 30) report.server.events.push({ what, atSeconds: seconds(since()) });
    if (what === 'ka_setup_failed') report.server.kaSetupError = short(msg, 300);
    if (KA_SETUP_OVER.has(what) && kaSetupOver) kaSetupOver();
  }
  const exit = /PM2 log: App \[[^\]]+\] exited with code \[(\d+)\] via signal \[(\w+)\]/.exec(msg);
  if (exit) {
    report.server.pm2Exits.push({ at: iso(Date.now()), code: Number(exit[1]), signal: exit[2] });
    if (report.server.pm2Exits.length > 10) report.server.pm2Exits.shift();
  }
  if (/too many unstable restarts/.test(msg)) noteError(report.server, msg, 'PM2_RESTART_LOOP');
}

/** Copies a child's output to the container log one whole, cleaned line at a time, and hands it to observe(). */
function pipeLines(stream, out, source) {
  const decoder = new StringDecoder('utf8');
  let buf = '';
  const emit = (line) => {
    const safe = clean(line);
    out.write(safe + '\n');
    observe(source, safe);
  };
  stream.on('data', (chunk) => {
    buf += decoder.write(chunk);
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      emit(buf.slice(0, i).replace(/\r$/, ''));
      buf = buf.slice(i + 1);
    }
    if (buf.length > OPEN_LINE_MAX) {
      // cleaned before it is cut, so a secret that lies across the cut is already gone; one that is still arriving
      // is in the tail kept back, which is longer than any secret
      buf = clean(buf);
      emit(buf.slice(0, buf.length - OPEN_LINE_KEEP) + ' [line continues]');
      buf = buf.slice(buf.length - OPEN_LINE_KEEP);
    }
  });
  stream.on('end', () => {
    buf += decoder.end();
    if (buf) emit(buf);
    buf = '';
  });
}

// --- bootstrap -----------------------------------------------------------------------------------------------------
function bootstrap() {
  return new Promise((resolve) => {
    enter('cli_init');
    report.bootstrap.phase = 'cli_init';
    const b0 = Date.now();
    // debug for this short step only, for the "Syncing extensions" line that separates loading the CLI from the
    // extension download; the server keeps the configured level
    const childEnv = Object.assign({}, env, { LOG_LEVEL: env.LOG_LEVEL || 'debug' });
    const child = spawn(node, ['cli.js', 'bootstrap'], { cwd: DIR, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
    pipeLines(child.stdout, process.stdout, 'bootstrap');
    pipeLines(child.stderr, process.stderr, 'bootstrap');
    child.on('error', (e) => noteError(report.bootstrap, e.message, e.code));
    child.on('close', (code, signal) => {
      report.bootstrap.exitCode = code;
      report.bootstrap.signal = signal;
      report.bootstrap.seconds = seconds(Date.now() - b0);
      touch();
      resolve(code === null ? 1 : code);
    });
  });
}

// --- server --------------------------------------------------------------------------------------------------------
function tcpOpen(port) {
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port });
    const done = (ok) => (s.destroy(), resolve(ok));
    s.setTimeout(2000, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}

function ping() {
  return new Promise((resolve) => {
    const req = http.get(
      { host: '127.0.0.1', port: DIRECTUS_PORT, path: '/server/ping', headers: { 'user-agent': 'quizman-boot' } },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => {
          if (body.length < 64) body += c;
        });
        res.on('end', () => resolve({ status: res.statusCode, body: short(body.trim(), 64) }));
      },
    );
    req.setTimeout(3000, () => req.destroy(Object.assign(new Error('no answer within 3 s'), { code: 'ETIMEDOUT' })));
    req.on('error', (e) => resolve({ status: null, error: e.code || e.message }));
  });
}

const isPong = (r) => r.status === 200 && r.body === 'pong';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Watches Directus's port until /server/ping answers 200 "pong", then checks it every HEALTH_EVERY_MS. */
async function watchServer() {
  while (report.state === 'starting') {
    if (!report.server.listeningAt && (await tcpOpen(DIRECTUS_PORT))) {
      report.server.listeningAt = iso(Date.now());
      reach('http_listening');
    }
    if (report.server.listeningAt) {
      const r = await ping();
      report.server.lastPing = Object.assign({ at: iso(Date.now()) }, r);
      if (report.state === 'starting' && isPong(r)) {
        report.server.readyAt = report.server.lastSuccessfulPingAt = report.server.lastPing.at;
        reach('http_ready');
        report.state = 'ready';
        report.timings.readySeconds = seconds(since());
        reach('application_ready', { seconds: report.timings.readySeconds });
        afterKaSetup().then(() =>
          acceptance().catch((e) => (report.acceptance = { login: 'fail', errors: [short(e.message)] })),
        );
        break;
      }
    }
    touch();
    await pause(READY_POLL_MS);
  }
  while (report.state === 'ready') {
    await new Promise((r) => setTimeout(r, HEALTH_EVERY_MS).unref());
    if (report.state !== 'ready') break;
    const r = await ping();
    report.server.lastPing = Object.assign({ at: iso(Date.now()) }, r);
    if (isPong(r)) report.server.lastSuccessfulPingAt = report.server.lastPing.at;
    touch();
  }
}

// --- acceptance ----------------------------------------------------------------------------------------------------
// Once Directus answers, one check of what an editor needs, with the admin account the Owner configured (if any):
// sign in, the licence Directus reports, the QuizMan collections and the roles, sign out. Only names, counts and the
// licence's status go in the report; the token stays in this function and is never logged.
const ACCEPT_AFTER_MS = Number(env.QUIZMAN_ACCEPT_AFTER_MS || 5000);
const ACCEPT_WAIT_MAX_MS = Number(env.QUIZMAN_ACCEPT_WAIT_MAX_MS || 600000);

/** Resolves once ka-publish says its setup is over, or after ACCEPT_WAIT_MAX_MS, then a short pause. */
function afterKaSetup() {
  return new Promise((resolve) => {
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      setTimeout(resolve, ACCEPT_AFTER_MS);
    };
    if (report.server.events.some((e) => KA_SETUP_OVER.has(e.what))) return go();
    kaSetupOver = go;
    setTimeout(go, ACCEPT_WAIT_MAX_MS).unref();
  });
}

function api(method, path, token, body) {
  return new Promise((resolve) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const headers = { 'user-agent': 'quizman-boot', accept: 'application/json' };
    if (data) headers['content-type'] = 'application/json';
    if (token) headers.authorization = 'Bearer ' + token;
    const req = http.request({ host: '127.0.0.1', port: DIRECTUS_PORT, method, path, headers }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => {
        if (text.length < 1048576) text += c;
      });
      res.on('end', () => {
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
        resolve({ status: res.statusCode, json });
      });
    });
    req.setTimeout(15000, () => req.destroy(Object.assign(new Error('no answer within 15 s'), { code: 'ETIMEDOUT' })));
    req.on('error', (e) => resolve({ status: null, error: e.code || e.message, json: null }));
    if (data) req.write(data);
    req.end();
  });
}

const apiError = (r) =>
  short(
    r.error ||
      'HTTP ' +
        r.status +
        ((r.json && r.json.errors && r.json.errors[0] && ': ' + (r.json.errors[0].extensions || {}).code) || ''),
    120,
  );

async function acceptance() {
  const a = {
    at: iso(Date.now()),
    kaSetup: report.server.kaSetupError
      ? 'failed: ' + report.server.kaSetupError
      : report.server.events.some((e) => e.what === 'ka_access_done')
        ? 'done'
        : 'not finished',
    login: 'skipped',
    licence: null,
    collections: null,
    roles: null,
    errors: [],
  };
  report.acceptance = a;
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD) {
    a.reason = 'no ADMIN_EMAIL / ADMIN_PASSWORD in the container (DIRECTUS_ADMIN_EMAIL / _PASSWORD not set)';
    touch();
    return;
  }
  const login = await api('POST', '/auth/login', null, {
    email: env.ADMIN_EMAIL,
    password: env.ADMIN_PASSWORD,
    mode: 'json',
  });
  const data = login.json && login.json.data;
  if (login.status !== 200 || !data || !data.access_token) {
    a.login = 'fail';
    a.errors.push('login: ' + apiError(login));
    touch();
    return;
  }
  a.login = 'pass';
  const token = data.access_token;
  try {
    const lic = await api('GET', '/license', token);
    const l = lic.json && lic.json.data;
    if (lic.status === 200 && l)
      a.licence = {
        name: l.name || null,
        status: l.status || null,
        source: l.source || null,
        invalidReason: l.invalid_reason || null,
        expiresAt: l.expires_at || null,
        offline: l.offline === undefined ? null : l.offline,
        // limits and what is used against them (e.g. collections): numbers only
        entitlements:
          l.entitlements && typeof l.entitlements === 'object' ? JSON.parse(cleanJson(l.entitlements)) : null,
        usage: l.usage && typeof l.usage === 'object' ? JSON.parse(cleanJson(l.usage)) : null,
      };
    else a.errors.push('licence: ' + apiError(lic));
    const cols = await api('GET', '/collections?limit=-1', token);
    if (cols.status === 200 && cols.json && Array.isArray(cols.json.data)) {
      const ours = cols.json.data.filter(
        (c) => typeof c.collection === 'string' && !c.collection.startsWith('directus_'),
      );
      const names = ours.map((c) => c.collection);
      // Directus 12 deactivates collections over the licence limit; a deactivated one opens as "page not found"
      const inactive = ours
        .filter((c) => c.meta && c.meta.status && c.meta.status !== 'active')
        .map((c) => short(c.collection, 60));
      a.collections = {
        count: names.length,
        names: names.slice(0, 40).map((n) => short(n, 60)),
        ...(inactive.length ? { inactive: inactive.slice(0, 40) } : {}),
      };
      if (inactive.length)
        a.errors.push(`collections deactivated (licence limit): ${inactive.slice(0, 10).join(', ')}`);
    } else a.errors.push('collections: ' + apiError(cols));
    const roles = await api('GET', '/roles?limit=-1&fields=name', token);
    if (roles.status === 200 && roles.json && Array.isArray(roles.json.data))
      a.roles = roles.json.data.map((r) => short(String(r.name), 60));
    else a.errors.push('roles: ' + apiError(roles));
  } finally {
    const out = await api('POST', '/auth/logout', null, { refresh_token: data.refresh_token, mode: 'json' });
    a.logout = out.status === 204 || out.status === 200 ? 'pass' : 'fail: ' + apiError(out);
    a.at = iso(Date.now());
    touch();
    log({
      stage: 'acceptance',
      login: a.login,
      licence: a.licence && a.licence.status,
      collections: a.collections && a.collections.count,
      roles: a.roles && a.roles.length,
    });
  }
}

/** Keeps the report readable for REPORT_HOLD_MS, or until the Worker stops the container, then exits with `code`. */
function holdThenExit(code) {
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT']) {
    process.removeAllListeners(s);
    process.on(s, () => process.exit(code));
  }
  setTimeout(() => process.exit(code), REPORT_HOLD_MS).unref();
  server.ref();
}

function handOver() {
  const api = realpathSync(require.resolve(DIR + '/node_modules/@directus/api/package.json'));
  const pm2Runtime = env.QUIZMAN_PM2_RUNTIME || createRequire(api).resolve('pm2/bin/pm2-runtime');
  enter('pm2_starting');
  const pm2 = spawn(node, [pm2Runtime, 'start', 'ecosystem.config.cjs'], {
    cwd: DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  pipeLines(pm2.stdout, process.stdout, 'server');
  pipeLines(pm2.stderr, process.stderr, 'server');
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT']) process.on(signal, () => pm2.kill(signal));
  watchServer().catch((e) => log({ stage: 'watch_server', status: 'fail', code: e.code, message: short(e.message) }));
  pm2.on('exit', (code, signal) => {
    report.server.exitCode = code;
    report.server.signal = signal;
    if (report.state === 'ready') {
      // a stop after Directus answered (the Worker's idle stop, or a crash later on): exit as the image does
      report.state = 'failed';
      report.phase = 'directus_exited';
      touch();
      log({ stage: 'directus_exited', exitCode: code, signal });
      if (signal) process.kill(process.pid, signal);
      else process.exit(code === null ? 0 : code);
      return;
    }
    fail(
      code === null ? 'PM2_SIGNAL_' + signal : 'PM2_EXIT_' + code,
      report.server.error || 'pm2-runtime exited before Directus answered /server/ping',
    );
    holdThenExit(code === null ? 1 : code);
  });
  pm2.on('error', (err) => {
    fail(err.code || 'PM2_SPAWN', err.message);
    holdThenExit(1);
  });
}

// --- main ----------------------------------------------------------------------------------------------------------
async function main() {
  server.listen(REPORT_PORT, '0.0.0.0');
  enter('db_preflight');
  try {
    await preflight();
  } catch (e) {
    stage('preflight', 'fail', errFields(e));
  }
  const bad = report.stages.find((s) => s.status === 'fail');
  closePhase(bad ? 'fail' : 'pass', bad ? { code: bad.code || 'ERROR' } : undefined);
  // Directus runs whatever the preflight found, as the image would run it: its own error is the one that counts
  const code = await bootstrap();
  if (code === 0) {
    reach('bootstrap_completed', { seconds: report.bootstrap.seconds });
    stage('cms_bootstrap', 'pass', { seconds: report.bootstrap.seconds, phase: report.bootstrap.phase });
    handOver();
    return;
  }
  stage('cms_bootstrap', 'fail', {
    exitCode: code,
    seconds: report.bootstrap.seconds,
    phase: report.bootstrap.phase,
    code: 'EXIT_' + code,
  });
  fail('BOOTSTRAP_EXIT_' + code, report.bootstrap.error || 'directus bootstrap exited with code ' + code);
  holdThenExit(code);
}

// The tests load the redaction as a library (container/boot.test.cjs); the container runs main().
if (env.QUIZMAN_BOOT_LIBRARY === '1') module.exports = { redact, secretValues, pipeLines };
else main();
