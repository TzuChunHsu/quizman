'use strict';
// Secret leakage regression tests for the boot supervisor (boot.cjs): the redaction on its own, and a whole run of the
// supervisor against stand-ins for Directus's CLI and pm2-runtime that print every secret in the ways a real failure
// prints them (split across pipe reads, JSON-escaped, URL-encoded, inside connection strings and stack traces, as
// JWTs, cookies and headers). Nothing may reach the container log or the report. Run: node --test container/boot.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');

const BOOT = path.join(__dirname, 'boot.cjs');
const SECRETS = {
  DB_PASSWORD: 'pw-canary-"quoted"/slash&amp=1',
  KEY: 'directus-key-canary-5f1c9a',
  SECRET: 'directus-secret-canary-0b7e44',
  LICENSE_KEY: 'LICENCE-canary-7f3e1b-aa91',
  STORAGE_R2_SECRET: 'r2-secret-canary-71d0c2e9',
  ADMIN_PASSWORD: 'admin-pw-canary-3c8e',
};
const JWT = 'eyJhbGciOiJSUzI1NiJ9.eyJlbWFpbCI6Inp6QGV4YW1wbGUuY29tIn0.c2lnbmF0dXJlLWNhbmFyeQ';
const forms = (v) => [v, JSON.stringify(v).slice(1, -1), encodeURIComponent(v)];
const ALL_FORMS = [...Object.values(SECRETS).flatMap(forms), JWT, 'sess-canary-91ab', 'refresh-canary-22cd'];

function assertClean(text, where) {
  for (const f of ALL_FORMS) assert.ok(!text.includes(f), `${where} contains ${JSON.stringify(f.slice(0, 12))}…`);
}

process.env.QUIZMAN_BOOT_LIBRARY = '1';
Object.assign(process.env, SECRETS); // the supervisor reads its secrets from its own environment
const { redact, secretValues, pipeLines } = require(BOOT);
const { PassThrough, Writable } = require('node:stream');

test('redact removes each secret in every form, and tokens it was not told about', () => {
  const secrets = secretValues(SECRETS);
  const lines = [
    `connect failed: postgresql://postgres.abc:${SECRETS.DB_PASSWORD}@aws-0.pooler.supabase.com:5432/postgres`,
    JSON.stringify({ level: 50, msg: 'boom', err: { message: `bad key ${SECRETS.LICENSE_KEY}` } }),
    `{"password":"${JSON.stringify(SECRETS.ADMIN_PASSWORD).slice(1, -1)}","email":"a@b.c"}`,
    `GET /x cookie: directus_session_token=sess-canary-91ab; directus_refresh_token=refresh-canary-22cd; CF_Authorization=${JWT}`,
    `authorization: Bearer ${JWT}`,
    `cf-access-jwt-assertion: ${JWT}`,
    `Error: denied\n    at S3 (file.js:1) Credential=AKIAEXAMPLE/20261212/auto/s3/aws4_request url=${encodeURIComponent(SECRETS.STORAGE_R2_SECRET)}`,
    `AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE/20261212/auto/s3/aws4_request, SignedHeaders=host`,
  ];
  for (const l of lines) assertClean(redact(l, secrets), l.slice(0, 30));
  assert.match(redact(lines[0], []), /postgres:\/\/\[redacted\]/);
});

test('values that are not secrets are left alone', () => {
  const secrets = secretValues({
    SESSION_COOKIE_SECURE: 'true',
    REFRESH_TOKEN_COOKIE_SAME_SITE: 'lax',
    KEY_TTL: '900',
  });
  assert.deepEqual(secrets, []);
  assert.equal(
    redact('Server started at http://0.0.0.0:8055 true lax 900', secrets),
    'Server started at http://0.0.0.0:8055 true lax 900',
  );
});

test('a line with no newline is written out in parts, and a secret across a cut or a read never gets through', async () => {
  const input = new PassThrough();
  let out = '';
  const sink = new Writable({ write: (c, e, cb) => ((out += c), cb()) });
  pipeLines(input, sink, 'server');
  const pw = SECRETS.DB_PASSWORD;
  // read 4093 bytes at a time, the first cut falls at 17 * 4093 - 8192 = 61389: put the secret across it
  const cut = Math.ceil(65537 / 4093) * 4093 - 8192;
  for (let pad = cut - pw.length + 1; pad < cut; pad += 3) {
    const text = 'x'.repeat(pad) + pw + 'y'.repeat(70000 - pad);
    for (let i = 0; i < text.length; i += 4093) input.write(text.slice(i, i + 4093));
    input.write('\n');
  }
  input.end();
  await new Promise((r) => setImmediate(r));
  assert.ok(out.includes('[line continues]'));
  assertClean(out, 'piped output');
  // nor any part of it: a cut through a secret would leave its two halves on two lines
  for (let n = 10; n <= pw.length; n++) {
    assert.ok(!out.includes(pw.slice(0, n)), `a ${n}-character start of the secret got through`);
    assert.ok(!out.includes(pw.slice(-n)), `a ${n}-character end of the secret got through`);
  }
});

// --- whole supervisor --------------------------------------------------------------------------------------------
const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });

/** A stand-in /directus: cli.js bootstrap prints secrets in pieces; the "pm2-runtime" serves Directus's ping. */
function fakeDirectus({ bootstrapExit = 0, serverCrash = false }) {
  const dir = mkdtempSync(path.join(tmpdir(), 'cms-boot-'));
  mkdirSync(path.join(dir, 'node_modules/@directus/api'), { recursive: true });
  writeFileSync(path.join(dir, 'node_modules/@directus/api/package.json'), '{"name":"@directus/api","version":"0"}');
  writeFileSync(path.join(dir, 'package.json'), '{"version":"12.7.0"}');
  writeFileSync(path.join(dir, 'docker-entrypoint.cjs'), '// stand-in');
  const pw = SECRETS.DB_PASSWORD;
  writeFileSync(
    path.join(dir, 'cli.js'),
    `const out = process.stdout, err = process.stderr;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  out.write(JSON.stringify({ level: 20, msg: 'Syncing extensions from configured storage location...' }) + '\\n');
  // a secret split across two writes, with a pause so the supervisor reads them separately
  const line = 'connecting with password ${JSON.stringify(pw).slice(1, -1).replace(/'/g, "\\'")} to db';
  out.write(line.slice(0, 30)); await wait(80); out.write(line.slice(30) + '\\n');
  out.write(JSON.stringify({ level: 50, msg: 'license check', err: { type: 'Error', message: 'key ${SECRETS.LICENSE_KEY}', stack: 'Error\\n at postgres://u:${encodeURIComponent(pw)}@h/db' } }) + '\\n');
  err.write('Error: connect failed postgresql://postgres:${encodeURIComponent(pw)}@host:5432/postgres\\n    at Client (pg.js:1:1)\\n');
  out.write(JSON.stringify({ level: 30, msg: 'Initializing bootstrap...' }) + '\\n');
  out.write(JSON.stringify({ level: 30, msg: 'Database already initialized, skipping install' }) + '\\n');
  out.write(JSON.stringify({ level: 30, msg: 'Running migrations...' }) + '\\n');
  if (${bootstrapExit}) { err.write('error: password authentication failed (${SECRETS.SECRET})\\n'); process.exit(${bootstrapExit}); }
  out.write(JSON.stringify({ level: 30, msg: 'Done' }) + '\\n');
})();
`,
  );
  const pm2 = path.join(dir, 'pm2-runtime.js');
  writeFileSync(
    pm2,
    `const http = require('node:http');
const out = process.stdout;
out.write('2026-12-12T00:00:00: PM2 log: Launching in no daemon mode\\n');
out.write('2026-12-12T00:00:00: PM2 log: App [directus:0] starting in -cluster mode-\\n');
${
  serverCrash
    ? `out.write(JSON.stringify({ level: 60, msg: 'fatal', err: { type: 'Error', message: 'cannot start ${SECRETS.KEY}' } }) + '\\n');
out.write('2026-12-12T00:00:01: PM2 log: App [directus:0] exited with code [1] via signal [SIGINT]\\n');
setTimeout(() => process.exit(2), 200);`
    : `const sessions = [];
http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
    out.write(JSON.stringify({ level: 30, req: { method: req.method, url: req.url, headers: { cookie: 'directus_session_token=sess-canary-91ab', 'cf-access-jwt-assertion': '${JWT}' } } }) + '\\n');
    if (req.url === '/server/ping') return res.end('pong');
    if (req.url === '/auth/login') { const b = JSON.parse(body); out.write('login body ' + JSON.stringify(b) + '\\n');
      return res.end(JSON.stringify({ data: { access_token: '${JWT}', refresh_token: 'refresh-canary-22cd' } })); }
    if (req.url === '/license') return res.end(JSON.stringify({ data: { name: 'Open Innovation Grant', status: 'active', source: 'key', expires_at: null, offline: false } }));
    if (req.url.startsWith('/collections')) return res.end(JSON.stringify({ data: [{ collection: 'directus_users' }, { collection: 'ka_question' }, { collection: 'ka_topic' }] }));
    if (req.url.startsWith('/roles')) return res.end(JSON.stringify({ data: [{ name: 'Owner' }, { name: 'ContentEditor' }] }));
    if (req.url === '/auth/logout') { res.statusCode = 204; return res.end(); }
    res.statusCode = 404; res.end();
  });
}).listen(Number(process.env.PORT), '127.0.0.1', () => {
  out.write('2026-12-12T00:00:01: PM2 log: App [directus:0] online\\n');
  out.write(JSON.stringify({ level: 30, msg: 'Server started at http://0.0.0.0:' + process.env.PORT }) + '\\n');
  setTimeout(() => {
    out.write(JSON.stringify({ level: 30, msg: 'ka-publish table setup: 3 changes applied' }) + '\\n');
    out.write(JSON.stringify({ level: 30, msg: 'ka-publish access versions: 0001, 0002' }) + '\\n');
  }, 300);
});
process.on('SIGTERM', () => process.exit(0));`
}
`,
  );
  return { dir, pm2 };
}

function getReport(port) {
  return new Promise((resolve) => {
    http
      .get({ host: '127.0.0.1', port, path: '/report' }, (res) => {
        let t = '';
        res.on('data', (c) => (t += c));
        res.on('end', () => resolve(t));
      })
      .on('error', () => resolve(null));
  });
}

async function run(opts, until) {
  const { dir, pm2 } = fakeDirectus(opts);
  const [reportPort, directusPort, dbPort] = await Promise.all([freePort(), freePort(), freePort()]);
  const env = Object.assign({}, process.env, SECRETS, {
    QUIZMAN_BOOT_LIBRARY: '',
    QUIZMAN_DIRECTUS_DIR: dir,
    QUIZMAN_PM2_RUNTIME: pm2,
    QUIZMAN_REPORT_PORT: String(reportPort),
    QUIZMAN_REPORT_HOLD_MS: '4000',
    QUIZMAN_READY_POLL_MS: '100',
    QUIZMAN_ACCEPT_AFTER_MS: '100',
    PORT: String(directusPort),
    DB_HOST: '127.0.0.1',
    DB_PORT: String(dbPort), // nothing listens: the preflight stops at TCP, as a database outage would
    DB_USER: 'postgres',
    DB_DATABASE: 'postgres',
    ADMIN_EMAIL: 'owner@example.com',
  });
  delete env.DB_SSL__CA;
  const child = spawn(process.execPath, ['-e', require('node:fs').readFileSync(BOOT, 'utf8')], { env });
  let output = '';
  child.stdout.on('data', (c) => (output += c));
  child.stderr.on('data', (c) => (output += c));
  let report = null;
  const t0 = Date.now();
  try {
    while (Date.now() - t0 < 15000) {
      await new Promise((r) => setTimeout(r, 150));
      const text = await getReport(reportPort);
      if (text) {
        report = text;
        if (until(JSON.parse(text))) break; // also proves every report served is valid JSON
      }
    }
  } finally {
    child.kill('SIGTERM');
  }
  const exitCode = await new Promise((r) =>
    child.exitCode !== null ? r(child.exitCode) : child.on('exit', (c) => r(c)),
  );
  rmSync(dir, { recursive: true, force: true });
  return { output, reportText: report, report: report && JSON.parse(report), exitCode };
}

test('a healthy start: every phase in order, ready only on "pong", acceptance, and no secret anywhere', async () => {
  const r = await run({}, (rep) => rep.acceptance && rep.acceptance.logout);
  assert.ok(r.report, 'report served');
  assert.equal(r.report.state, 'ready');
  const names = r.report.phases.map((p) => p.name);
  for (const p of [
    'db_preflight',
    'cli_init',
    'extensions_init',
    'db_bootstrap',
    'db_migrations',
    'bootstrap_completed',
    'pm2_starting',
    'server_starting',
    'http_listening',
    'http_ready',
    'application_ready',
  ])
    assert.ok(names.includes(p), `phase ${p}`);
  assert.equal(r.report.bootstrap.exitCode, 0);
  assert.equal(r.report.server.lastPing.body, 'pong');
  assert.equal(r.report.acceptance.login, 'pass');
  const ev = r.report.server.events.map((e) => e.what);
  assert.ok(ev.indexOf('ka_access_done') >= 0, 'waited for ka-publish access setup');
  assert.equal(r.report.acceptance.licence.status, 'active');
  assert.deepEqual(r.report.acceptance.roles, ['Owner', 'ContentEditor']);
  assert.equal(r.report.acceptance.collections.count, 2);
  assert.equal(r.report.stages.find((s) => s.stage === 'cms_db_tcp').status, 'fail');
  assertClean(r.output, 'container log');
  assertClean(r.reportText, 'report');
});

test('a bootstrap failure: the report is held with the exit code and the error, without the secret', async () => {
  const r = await run({ bootstrapExit: 1 }, (rep) => rep.state === 'failed');
  assert.equal(r.report.state, 'failed');
  assert.equal(r.report.bootstrap.exitCode, 1);
  const f = r.report.phases.find((p) => p.name === 'application_failed');
  assert.equal(f.code, 'BOOTSTRAP_EXIT_1');
  assert.match(r.report.bootstrap.error, /password authentication failed/);
  assertClean(r.output, 'container log');
  assertClean(r.reportText, 'report');
  assert.equal(r.exitCode, 1); // the Worker's stop ends the hold with bootstrap's own code
});

test('Directus crashing under pm2: the server error and pm2 exit are in the held report', async () => {
  const r = await run({ serverCrash: true }, (rep) => rep.state === 'failed');
  assert.equal(r.report.state, 'failed');
  assert.equal(r.report.server.exitCode, 2);
  assert.equal(r.report.server.pm2Exits[0].code, 1);
  assert.match(r.report.server.error, /cannot start/);
  assert.equal(r.report.phases.find((p) => p.name === 'application_failed').failedIn, 'server_starting');
  assertClean(r.output, 'container log');
  assertClean(r.reportText, 'report');
});
