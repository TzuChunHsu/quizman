// Synthetic rehearsal only: real Directus runtime, synthetic upstream that validates the signed Game API contract.
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { signRequest } from '../extensions/ka-publish/src/manifest.js';
import { STAFF_FIELD } from '../extensions/ka-publish/src/setup.js';

const cli = process.env.DIRECTUS_LOCAL_CLI;
const pgPort = Number(process.env.DIRECTUS_FIXTURE_PG_PORT);
if (!cli || !Number.isInteger(pgPort) || pgPort < 1024 || pgPort > 65535) {
  throw new Error('Set DIRECTUS_LOCAL_CLI and DIRECTUS_FIXTURE_PG_PORT for a disposable local runtime.');
}
const temporary = await mkdtemp(join(tmpdir(), 'qa-cms-review-'));
const cms = 'http://127.0.0.1:8057';
const base = '/quizman/moderation/candidates';
const adminEmail = 'fixture-admin@example.com';
const password = randomBytes(24).toString('hex');
const signing = randomBytes(32).toString('hex');
const staffId = randomUUID();
const cid = randomUUID();
const candidate = {
  candidateId: cid,
  categoryId: 'fruit',
  displayAnswer: 'Plum',
  status: 'PENDING',
  revision: 'PENDING:0',
};
let replaced = false;
const calls = [];
const upstream = createServer(async (req, res) => {
  try {
    const parts = [];
    for await (const part of req) parts.push(part);
    const body = Buffer.concat(parts).toString();
    const path = req.url;
    const ts = Number(req.headers['x-ka-timestamp']);
    assert.equal(req.method, 'POST');
    assert.ok(Math.abs(Date.now() - ts) < 60_000);
    assert.equal(req.headers['x-ka-signature'], signRequest(signing, 'POST', path, body, ts));
    const input = JSON.parse(body);
    assert.equal(input.staffId, staffId);
    calls.push(path);
    res.setHeader('content-type', 'application/json');
    if (path === '/internal/admin/survival/candidates/list') {
      res.end(JSON.stringify({ data: { candidates: [candidate] } }));
    } else if (path === '/internal/admin/survival/candidates/export') {
      assert.deepEqual(Object.keys(input).sort(), ['categoryId', 'staffId']);
      assert.equal(input.categoryId, 'fruit');
      res.end(
        JSON.stringify({
          data: {
            candidates: [
              {
                ...candidate,
                status: 'APPROVED',
                state: 'PENDING_NEXT_VERSION',
                reviewedBy: 'must-not-reach-the-browser',
              },
            ],
            currentVersions: { fruit: 3 },
          },
        }),
      );
    } else {
      assert.equal(path, `/internal/admin/survival/candidates/${cid}/review`);
      assert.equal(input.status, 'APPROVED');
      assert.equal(input.expectedRevision, candidate.revision);
      if (replaced) {
        res.writeHead(409).end(JSON.stringify({ error: { code: 'CONFLICT' } }));
      } else {
        replaced = true;
        res.end(JSON.stringify({ data: { candidate: { ...candidate, status: 'APPROVED', revision: 'APPROVED:1' } } }));
      }
    }
  } catch {
    res.writeHead(500).end();
  }
});

let directus;
try {
  await mkdir(join(temporary, 'extensions'));
  await writeFile(
    join(temporary, 'package.json'),
    JSON.stringify({ name: 'quizman-cms-review-fixture', private: true }),
  );
  if (process.env.DIRECTUS_FIXTURE_FROM_EMBED === '1') {
    // Exactly the files the hosted CMS Worker syncs into R2 (services/cms/src/extension-files.generated.ts).
    const generated = await readFile(
      resolve(import.meta.dirname, '../../../services/cms/src/extension-files.generated.ts'),
      'utf8',
    );
    const marker = 'EXTENSION_FILES: Record<string, string> = ';
    const json = generated.slice(generated.indexOf(marker) + marker.length, generated.lastIndexOf(';'));
    const files = JSON.parse(json);
    for (const [key, text] of Object.entries(files)) {
      assert.ok(/^extensions\/ka-(publish|candidate-review|settings)\/[\w./-]+$/.test(key) && !key.includes('..'));
      const out = join(temporary, key);
      await mkdir(dirname(out), { recursive: true });
      await writeFile(out, text);
    }
  } else {
    for (const ext of ['ka-publish', 'ka-candidate-review', 'ka-settings']) {
      await cp(resolve(import.meta.dirname, '../extensions', ext), join(temporary, 'extensions', ext), {
        recursive: true,
      });
    }
  }
  await new Promise((ok, fail) => {
    upstream.once('error', fail);
    upstream.listen(0, '127.0.0.1', ok);
  });
  const env = {
    PATH: process.env.PATH,
    HOME: temporary,
    HOST: '127.0.0.1',
    PORT: '8057',
    PUBLIC_URL: cms,
    SECRET: randomBytes(32).toString('hex'),
    DB_CLIENT: 'pg',
    DB_HOST: '127.0.0.1',
    DB_PORT: String(pgPort),
    DB_DATABASE: 'quizman_cms_review_fixture',
    DB_USER: 'postgres',
    ...(process.env.DIRECTUS_FIXTURE_PG_PASSWORD ? { DB_PASSWORD: process.env.DIRECTUS_FIXTURE_PG_PASSWORD } : {}),
    ADMIN_EMAIL: adminEmail,
    ADMIN_PASSWORD: password,
    PROJECT_OWNER: adminEmail,
    EXTENSIONS_PATH: join(temporary, 'extensions'),
    TELEMETRY: 'false',
    PM2_NO_INTERACTION: 'true',
    // Do not contact any host PM2 agent; local sandbox permits TCP but not Unix-domain socket probes.
    PM2_INTERACTOR_RPC_PORT: 'tcp://127.0.0.1:1',
    KA_SCHEMA_SETUP: 'false',
    KA_API_URL: 'http://127.0.0.1:' + upstream.address().port,
    KA_PUBLISH_SIGNING_SECRET: signing,
  };
  const spawnOptions = { cwd: temporary, env };
  await promisify(execFile)(process.execPath, [resolve(cli), 'bootstrap'], { ...spawnOptions, timeout: 120_000 });
  directus = spawn(process.execPath, [resolve(cli), 'start'], {
    ...spawnOptions,
    stdio: ['ignore', 'inherit', 'inherit'],
  });

  const call = (path, { method = 'GET', body, bearer, origin } = {}) =>
    fetch(cms + path, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}),
        ...(origin ? { Origin: origin } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(3500),
      redirect: 'error',
    });
  let ready = false;
  for (let i = 0; i < 100; i++) {
    if (directus.exitCode !== null) break;
    if ((await call('/server/ping').catch(() => null))?.ok) {
      ready = true;
      break;
    }
    await sleep(300);
  }
  assert.ok(ready, 'Directus must start and respond');
  const login = await call('/auth/login', { method: 'POST', body: { email: adminEmail, password } });
  assert.equal(login.status, 200);
  const bearer = (await login.json()).data.access_token;
  const me = await call('/users/me', { bearer });
  assert.equal(me.status, 200);
  const actor = (await me.json()).data.id;
  assert.equal((await call('/fields/directus_users', { method: 'POST', bearer, body: STAFF_FIELD })).status, 200);

  const post = (path, body, token, origin) => call(path, { method: 'POST', body, bearer: token, origin });
  assert.equal((await post(base + '/list', {})).status, 401);
  assert.equal((await post(base + '/list', {}, bearer)).status, 403);
  assert.equal(
    (await call('/users/' + actor, { method: 'PATCH', bearer, body: { ka_staff_id: staffId } })).status,
    200,
  );
  assert.equal((await post(base + '/list', {}, bearer, 'http://example.invalid')).status, 403);
  assert.equal((await post(base + '/list', { staffId }, bearer, cms)).status, 400);
  assert.deepEqual(calls, []);

  const list = await post(base + '/list', { status: 'PENDING' }, bearer, cms);
  assert.equal(list.status, 200);
  const [item] = (await list.json()).data.candidates;
  assert.equal(item.revision, candidate.revision);
  const decision = { status: 'APPROVED', expectedRevision: item.revision };
  const address = base + '/' + cid + '/review';
  const approved = await post(address, decision, bearer, cms);
  assert.equal(approved.status, 200);
  assert.equal((await approved.json()).data.candidate.status, 'APPROVED');
  assert.equal((await post(address, decision, bearer, cms)).status, 409);
  assert.equal(calls.length, 3);

  const exported = await post(base + '/export', { categoryId: 'fruit' }, bearer, cms);
  assert.equal(exported.status, 200);
  const handoff = (await exported.json()).data;
  assert.deepEqual(handoff.currentVersions, { fruit: 3 });
  assert.equal(handoff.candidates.length, 1);
  assert.equal(handoff.candidates[0].state, 'PENDING_NEXT_VERSION');
  assert.equal('reviewedBy' in handoff.candidates[0], false);
  assert.equal((await post(base + '/export', { categoryId: 'fruit', staffId }, bearer, cms)).status, 400);
  assert.equal(calls.length, 4);

  const bundle = await call('/extensions/sources/index.js', { bearer });
  assert.equal(bundle.status, 200);
  const entry = await bundle.text();
  for (const [name, text] of [
    ['ka-candidate-review', /Category Survival Moderation/],
    ['ka-settings', /ka-settings-open/],
  ]) {
    const chunk = entry.match(
      new RegExp(`directus-extension-${name}[^\\n]*?import\\(['"]\\./([a-zA-Z0-9_-]+\\.js)['"]\\)`),
    )?.[1];
    assert.ok(chunk, `${name} must be listed in the served App bundle`);
    const moduleCode = await call('/extensions/sources/' + chunk, { bearer });
    assert.equal(moduleCode.status, 200);
    assert.match(await moduleCode.text(), text);
  }
  console.log(
    `PASS: real Directus authentication, signed review bridge and export, conflict handling, and App module bundling (${process.env.DIRECTUS_FIXTURE_FROM_EMBED === '1' ? 'embedded deploy files' : 'repository folders'})`,
  );
  const browserDriver = process.env.DIRECTUS_FIXTURE_BROWSER_DRIVER;
  if (browserDriver) {
    const moduleBar = [{ type: 'module', id: 'ka-candidate-review', enabled: true }];
    assert.equal((await call('/settings', { method: 'PATCH', bearer, body: { module_bar: moduleBar } })).status, 200);
    const { chromium } = await import(pathToFileURL(resolve(browserDriver)).href);
    const browser = await chromium.launch({
      executablePath: process.env.DIRECTUS_FIXTURE_CHROMIUM || undefined,
      headless: true,
    });
    try {
      const page = await browser.newPage();
      await page.route('**/*', (route) =>
        new URL(route.request().url()).origin === cms ? route.continue() : route.abort(),
      );
      await page.goto(cms + '/admin/ka-candidate-review/', { timeout: 12_000 });
      await page.locator('input[type=email]').fill(adminEmail, { timeout: 10_000 });
      await page.locator('input[type=password]').fill(password);
      const loginResponse = page.waitForResponse((r) => new URL(r.url()).pathname === '/auth/login', {
        timeout: 12_000,
      });
      await page.locator('button[type=submit]').click();
      assert.ok((await loginResponse).ok(), 'the Directus UI must authenticate the synthetic administrator');
      await page.waitForURL((url) => !url.pathname.startsWith('/admin/login'), { timeout: 12_000 });
      if (!new URL(page.url()).pathname.startsWith('/admin/ka-candidate-review')) {
        await page.goto(cms + '/admin/ka-candidate-review/', { timeout: 12_000 });
      }
      const result = page.getByRole('button', { name: 'Plum', exact: true });
      const licenseDialog = page.locator('#dialog-outlet').filter({ hasText: 'Have a license key?' });
      // Directus offers Skip for a disposable Core rehearsal. Do not enter or alter any license key.
      const skip = licenseDialog.getByRole('button', { name: 'Skip', exact: true });
      if (
        await skip.waitFor({ state: 'visible', timeout: 5000 }).then(
          () => true,
          () => false,
        )
      )
        await skip.click();
      await result.click({ timeout: 12_000 });
      await page.getByLabel('Decision').selectOption('APPROVED');
      replaced = false;
      await page.getByRole('button', { name: 'Save decision', exact: true }).click();
      await page.getByRole('status').filter({ hasText: 'Decision saved. No answers were published.' }).waitFor();
      console.log('PASS: Data Studio browser login, candidate display, and saved review');
    } finally {
      await browser.close();
    }
  }
} finally {
  if (directus && directus.exitCode === null) {
    const stopped = new Promise((ok) => directus.once('exit', ok));
    directus.kill('SIGTERM');
    if ((await Promise.race([stopped.then(() => true), sleep(3000).then(() => false)])) === false) {
      directus.kill('SIGKILL');
      await stopped;
    }
  }
  upstream.closeAllConnections();
  await new Promise((ok) => upstream.close(ok));
  await rm(temporary, { recursive: true, force: true });
}
