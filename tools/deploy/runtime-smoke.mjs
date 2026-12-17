#!/usr/bin/env node
/**
 * Runtime smoke test: runs the exact bundle `wrangler deploy` would upload in workerd (the Workers runtime, through
 * wrangler's local dev server), so module start-up and the first requests are checked the way Cloudflare runs them.
 * Node tests and `wrangler deploy --dry-run` cannot catch code that only fails inside workerd (Node-only APIs at
 * module scope, missing bindings, bad imports).
 *
 *   cd services/api && node ../../tools/deploy/runtime-smoke.mjs main
 *
 * Bindings are local: R2 and Durable Objects are simulated, Hyperdrive connects to
 * SMOKE_DATABASE_URL when set (a migrated database; otherwise the DB checks only require "no crash"), and secrets are
 * throwaway values. Nothing is uploaded and no Cloudflare account is used.
 */
import { spawnSync } from 'node:child_process';
import { request } from 'node:http';
import { createHash, createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CHECKS, SMOKE_SECRETS } from './runtime-smoke-checks.mjs';

const envName = process.argv[2] ?? 'main';
const cwd = process.cwd();
const worker = cwd.split('/').slice(-2).join('/');
const checks = CHECKS[worker];
if (!checks) {
  console.error(`no runtime smoke checks for ${worker}`);
  process.exit(1);
}

const out = mkdtempSync(join(tmpdir(), 'qm-smoke-'));
const build = spawnSync('npx', ['wrangler', 'deploy', '--env', envName, '--dry-run', '--outdir', out], {
  encoding: 'utf8',
  env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
});
if (build.status !== 0) {
  console.error(build.stdout, build.stderr);
  process.exit(1);
}

// Upload size of the exact bundle (ADR 0029 added the Apple library to the API). Cloudflare limits a Worker to 3 MiB
// compressed on the Free plan and 10 MiB on Paid; the budget keeps the Free limit reachable with room to spare.
const BUNDLE_GZIP_BUDGET = 2 * 1024 * 1024;
const modules = readdirSync(out).filter((f) => /\.(m?js|wasm)$/.test(f));
const raw = modules.reduce((n, f) => n + readFileSync(join(out, f)).length, 0);
const gzip = modules.reduce((n, f) => n + gzipSync(readFileSync(join(out, f)), { level: 9 }).length, 0);
const kib = (n) => `${(n / 1024).toFixed(1)} KiB`;
console.log(
  `${worker}: bundle ${kib(raw)} raw, ${kib(gzip)} gzip (budget ${kib(BUNDLE_GZIP_BUDGET)} gzip, Free limit 3 MiB)`,
);
if (gzip > BUNDLE_GZIP_BUDGET) {
  console.error(`${worker}: bundle is over the ${kib(BUNDLE_GZIP_BUDGET)} gzip budget`);
  process.exit(1);
}

// wrangler resolves [[containers]] settings even with containers off, and asks for an account to do it. The smoke never
// starts a container and never calls Cloudflare, so a dummy account id keeps it offline instead of failing on login.
if (worker === 'services/cms') process.env.CLOUDFLARE_ACCOUNT_ID ??= '0'.repeat(32);

const wrangler = await import(pathToFileURL(createRequire(join(cwd, 'package.json')).resolve('wrangler')).href);
if (process.env.SMOKE_DATABASE_URL)
  process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE = process.env.SMOKE_DATABASE_URL;
else process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ??= 'postgres://smoke:smoke@127.0.0.1:9/none';

// the same signature as @ka/shared signRequest: HMAC-SHA256 over "<ms>.<METHOD>.<path>.<sha256(body)>"
const signed = (c) => {
  if (!c.sign) return c.init;
  const ts = Date.now();
  const body = c.init?.body ?? '';
  const bodyHash = createHash('sha256').update(body).digest('hex');
  const sig = createHmac('sha256', SMOKE_SECRETS[worker][c.sign])
    .update(`${ts}.${(c.init?.method ?? 'GET').toUpperCase()}.${c.path}.${bodyHash}`)
    .digest('hex');
  return { ...c.init, headers: { ...c.init?.headers, 'X-KA-Timestamp': String(ts), 'X-KA-Signature': sig } };
};
const plain = async (d, c) => {
  const res = await d.fetch(c.path, signed(c));
  return { status: res.status, body: await res.text() };
};
// fetch() cannot send a websocket upgrade, so this one goes over plain HTTP/1.1
const upgrade = (d, path) =>
  new Promise((done, fail) => {
    const req = request({
      host: d.address,
      port: d.port,
      path,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': 'c21va2Utc21va2Utc21va2U=',
      },
    });
    req.on('upgrade', (res, socket) => {
      socket.destroy();
      done({ status: res.statusCode, body: '' });
    });
    req.on('response', (res) => {
      let body = '';
      res.on('data', (b) => (body += b));
      res.on('end', () => done({ status: res.statusCode, body }));
    });
    req.on('error', fail);
    req.end();
  });

let dev;
let failed = 0;
try {
  // wrangler keeps waiting when the module throws at start-up, so give it a deadline and report the failure
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('workerd did not start within 90 s (see the error above)')), 90_000);
  });
  const starting = wrangler.unstable_dev(join(out, 'index.js'), {
    config: resolve(cwd, 'wrangler.toml'),
    env: envName,
    bundle: false,
    local: true,
    ip: '127.0.0.1',
    port: 0,
    inspectorPort: 0,
    vars: SMOKE_SECRETS[worker] ?? {},
    logLevel: process.env.SMOKE_LOG ?? 'error',
    persist: false,
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true, testScheduled: true },
  });
  starting.then((d) => (dev = d)).catch(() => {});
  dev = await Promise.race([starting, deadline]).finally(() => clearTimeout(timer));
  for (const c of checks) {
    if (c.needsDb && !process.env.SMOKE_DATABASE_URL) {
      console.log(`- skip ${c.name} (no SMOKE_DATABASE_URL)`);
      continue;
    }
    try {
      const { status, body } = c.upgrade ? await upgrade(dev, c.path) : await plain(dev, c);
      const problem = c.expect(status, body);
      if (problem) throw new Error(`${problem} (HTTP ${status}: ${body.slice(0, 200)})`);
      console.log(`✓ ${c.name}`);
    } catch (e) {
      failed += 1;
      console.error(`✗ ${c.name}: ${e.message}`);
    }
  }
} catch (e) {
  failed += 1;
  console.error(`✗ worker did not start in workerd: ${e.stack ?? e}`);
} finally {
  await dev?.stop().catch(() => {});
  rmSync(out, { recursive: true, force: true });
}
const exit = (code) => {
  // wrangler may leave its dev server handles open after a failed start
  setTimeout(() => process.exit(code), 200);
};
if (failed) {
  console.error(`${worker}: ${failed} runtime smoke check(s) failed`);
  exit(1);
} else {
  console.log(`${worker}: runtime smoke passed`);
  exit(0);
}
