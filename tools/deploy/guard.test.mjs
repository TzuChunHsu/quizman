import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { decide, envSection, ledgerApplied, migrationProblem, smokeBase, smokeVerdict, varOf } from './guard.mjs';
import { runSmoke } from './smoke.mjs';

const toml = (vars, extra = '') => `name = "local"
[vars]
ENVIRONMENT = "development"

[env.main]
name = "quizman-api"
preview_urls = false
${extra}
[env.main.vars]
${vars}

[env.test]
name = "quizman-api-test"
[env.test.vars]
RELEASE_STAGE = "test"
ENVIRONMENT = "staging"
STORE_ENVIRONMENT = "SANDBOX"
JWT_ISSUER = "https://REPLACE_TEST_SUPABASE_PROJECT_REF.supabase.co/auth/v1"
`;
const closed = 'RELEASE_STAGE = "closed-test"\nENVIRONMENT = "staging"\nSTORE_ENVIRONMENT = "SANDBOX"';
const pub = 'RELEASE_STAGE = "public"\nENVIRONMENT = "production"\nSTORE_ENVIRONMENT = "PRODUCTION"';

test('reads only the named section', () => {
  const s = envSection(toml(closed), 'main');
  assert.equal(varOf(s, 'ENVIRONMENT'), 'staging');
  assert.equal(varOf(envSection(toml(closed), 'test'), 'RELEASE_STAGE'), 'test');
});

test('the closed test deploys every push', () => {
  assert.deepEqual(decide(toml(closed), 'main'), { action: 'deploy', stage: 'closed-test' });
});

test('after promotion a push only uploads a version, unless a person approves that run', () => {
  assert.equal(decide(toml(pub), 'main').action, 'upload');
  assert.equal(decide(toml(pub), 'main', { approved: true }).action, 'deploy');
});

test('a half-done promotion is refused', () => {
  const half = 'RELEASE_STAGE = "public"\nENVIRONMENT = "production"\nSTORE_ENVIRONMENT = "SANDBOX"';
  const d = decide(toml(half), 'main', { approved: true });
  assert.equal(d.action, 'refuse');
  assert.match(d.reasons.join(), /STORE_ENVIRONMENT/);
  const back = 'RELEASE_STAGE = "closed-test"\nENVIRONMENT = "production"\nSTORE_ENVIRONMENT = "PRODUCTION"';
  assert.equal(decide(toml(back), 'main').action, 'refuse');
});

test('placeholders block deploys but not dry runs; preview URLs and unknown stages are refused', () => {
  const d = decide(toml(closed), 'test');
  assert.equal(d.action, 'refuse');
  assert.match(d.reasons.join(), /REPLACE_TEST_SUPABASE_PROJECT_REF/);
  assert.equal(decide(toml(closed), 'test', { dryRun: true }).action, 'dry-run');
  assert.equal(decide(toml(closed, 'preview_urls = true'), 'main').action, 'refuse');
  assert.equal(decide(toml('RELEASE_STAGE = "beta"'), 'main').action, 'refuse');
  assert.equal(decide(toml('RELEASE_STAGE = "test"'), 'main').action, 'refuse');
  assert.equal(decide(toml(closed), 'staging').action, 'refuse');
  assert.equal(decide(toml(closed), 'production').action, 'refuse');
});

test('the repository configs: main deploys now, test is not ready, nothing is public', () => {
  for (const dir of ['services/api', 'services/realtime', 'apps/invite-web']) {
    const t = readFileSync(new URL(`../../${dir}/wrangler.toml`, import.meta.url), 'utf8');
    assert.deepEqual(decide(t, 'main'), { action: 'deploy', stage: 'closed-test' }, dir);
    assert.equal(decide(t, 'test').action, dir === 'services/api' ? 'refuse' : 'deploy', dir); // the API holds the test database ids
    assert.equal(decide(t, 'test', { dryRun: true }).action, 'dry-run', dir);
  }
  const cms = readFileSync(new URL('../../services/cms/wrangler.toml', import.meta.url), 'utf8');
  assert.equal(decide(cms, 'main', { dryRun: true }).stage, 'closed-test');
  // every Owner value is filled in (2026-12-11); the container only starts once the Owner connects its build
  assert.deepEqual(decide(cms, 'main'), { action: 'deploy', stage: 'closed-test' });
  // the Owner's size decision: the cheapest container, one instance; asleep after 30 idle minutes (Owner 2026-12-17, was 5)
  const main = envSection(cms, 'main').join('\n');
  assert.match(main, /^instance_type = "basic"$/m);
  assert.match(main, /^max_instances = 1$/m);
  assert.equal(varOf(envSection(cms, 'main'), 'CMS_IDLE_MINUTES'), '30');
});

test('migration gate: a Worker never deploys or uploads ahead of the hosted ledger', () => {
  assert.equal(migrationProblem(null, '0040'), null);
  assert.equal(migrationProblem('0040', '0040'), null);
  assert.equal(migrationProblem('0039', '0040'), null);
  assert.match(migrationProblem('0053', '0040'), /requires game migration 0053.*records 0040/);
  assert.match(migrationProblem('0041', null), /records none/);
  assert.match(migrationProblem('41', '0040'), /not a 4-digit/);
  assert.match(migrationProblem('0041', 'x'), /invalid/);
  const ahead = { required: '0053', applied: '0040' };
  const d = decide(toml(closed), 'main', { migration: ahead });
  assert.equal(d.action, 'refuse');
  assert.match(d.reasons.join(), /0053/);
  // public stage: the upload is refused too, so an Owner cannot promote a version that needs a missing migration
  assert.equal(decide(toml(pub), 'main', { migration: ahead }).action, 'refuse');
  assert.equal(decide(toml(pub), 'main', { migration: ahead, approved: true }).action, 'refuse');
  // a dry run only bundles and stays allowed
  assert.equal(decide(toml(closed), 'main', { dryRun: true, migration: ahead }).action, 'dry-run');
  assert.equal(decide(toml(closed), 'main', { migration: { required: '0040', applied: '0040' } }).action, 'deploy');
});

test('the repository ledger and requirements are consistent with the migrations', () => {
  const ledger = JSON.parse(readFileSync(new URL('../../supabase/hosted-ledger.json', import.meta.url), 'utf8'));
  const names = readdirSync(new URL('../../supabase/migrations/', import.meta.url))
    .filter((f) => /^\d{4}_.*\.sql$/.test(f))
    .map((f) => f.slice(0, 4))
    .sort();
  for (const env of ['main', 'test']) {
    const applied = ledgerApplied(ledger, env);
    if (applied !== null) assert.ok(names.includes(applied), `${env} ledger ${applied} is a migration`);
  }
  for (const dir of ['services/api', 'services/realtime', 'services/cms', 'services/backup']) {
    const pkg = JSON.parse(readFileSync(new URL(`../../${dir}/package.json`, import.meta.url), 'utf8'));
    const req = pkg.quizman?.requiresGameMigration;
    if (req !== undefined) assert.ok(names.includes(req), `${dir} requires an existing migration`);
    const t = readFileSync(new URL(`../../${dir}/wrangler.toml`, import.meta.url), 'utf8');
    // main must stay deployable with the code on this branch: the requirement never runs ahead of the ledger
    const d = decide(t, 'main', { migration: { required: req ?? null, applied: ledgerApplied(ledger, 'main') } });
    assert.notEqual(d.action, 'refuse', `${dir}: ${d.reasons?.join('; ')}`);
    if (pkg.quizman?.smoke) {
      assert.ok(smokeBase(envSection(t, 'main'), pkg.quizman.smoke.baseUrlVar), `${dir} smoke URL`);
      assert.ok(pkg.quizman.smoke.paths.includes('/health'), `${dir} smokes /health`);
    }
  }
});

test('smoke verdicts and base URLs', () => {
  const sha = 'a'.repeat(40);
  assert.equal(smokeVerdict('/health', 200, { data: { status: 'ok', commit: sha } }, sha).good, true);
  assert.equal(smokeVerdict('/health', 200, { status: 'ok', commit: sha }, sha).good, true); // realtime: bare JSON
  assert.equal(smokeVerdict('/health', 200, { data: { status: 'ok' } }, null).good, true);
  const old = smokeVerdict('/health', 200, { data: { status: 'ok', commit: 'b'.repeat(40) } }, sha);
  assert.deepEqual([old.good, old.retry], [false, true]);
  assert.deepEqual(smokeVerdict('/v1/config', 404, null, sha), {
    good: false,
    retry: false,
    why: '/v1/config answered 404',
  });
  assert.equal(smokeVerdict('/v1/config', 503, null, sha).retry, true);
  // a fresh environment with no published release: the database answered, so the deploy stands
  const noRelease = { data: null, error: { code: 'TEMPORARY_UNAVAILABLE', message: 'no active content release' } };
  assert.equal(smokeVerdict('/v1/config', 503, noRelease, sha).good, true);
  // any other 503, or the same message on another path or status, still fails and rolls back
  const other = { data: null, error: { code: 'TEMPORARY_UNAVAILABLE', message: 'database busy' } };
  assert.equal(smokeVerdict('/v1/config', 503, other, sha).good, false);
  assert.equal(
    smokeVerdict('/v1/config', 500, { error: { code: 'INTERNAL', message: 'internal error' } }, sha).good,
    false,
  );
  assert.equal(smokeVerdict('/health', 503, noRelease, sha).good, false);
  assert.equal(smokeVerdict('/v1/config', 200, { data: { releaseId: 'r1' } }, sha).good, true);
  assert.equal(smokeVerdict('/v1/config', 200, { data: {} }, sha).good, false);
  assert.equal(smokeBase(['U = "wss://quizman-realtime.example.dev/"'], 'U'), 'https://quizman-realtime.example.dev');
  assert.equal(smokeBase(['U = "https://REPLACE_X.example.dev"'], 'U'), null);
  assert.equal(smokeBase(['U = "http://insecure.example.dev"'], 'U'), null);
  assert.equal(smokeBase(['U = "https://a.example.dev/path"'], 'U'), null);
});

test('runSmoke waits for the new commit, stops on a hard failure, and gives up after the attempts', async () => {
  const sha = 'c'.repeat(40);
  const res = (status, body) => ({ status, json: async () => body });
  let n = 0;
  const rolling = async (url) => {
    n++;
    if (url.endsWith('/health')) return res(200, { data: { status: 'ok', commit: n < 3 ? 'd'.repeat(40) : sha } });
    return res(200, { data: { releaseId: 'r1' } });
  };
  const sleep = async () => {};
  assert.deepEqual(await runSmoke(rolling, 'https://x', ['/health', '/v1/config'], sha, { sleep }), {
    good: true,
    attempts: 3,
    notes: [],
  });
  const fresh = await runSmoke(
    async (u) =>
      u.endsWith('/health')
        ? res(200, { data: { status: 'ok', commit: sha } })
        : res(503, { error: { code: 'TEMPORARY_UNAVAILABLE', message: 'no active content release' } }),
    'https://x',
    ['/health', '/v1/config'],
    sha,
    { sleep },
  );
  assert.deepEqual([fresh.good, fresh.attempts, fresh.notes.length], [true, 1, 1]);
  const hard = await runSmoke(async () => res(404, null), 'https://x', ['/health'], sha, { sleep });
  assert.deepEqual([hard.good, hard.attempts], [false, 1]);
  const down = await runSmoke(
    async () => {
      throw new Error('ECONNRESET');
    },
    'https://x',
    ['/health'],
    sha,
    { sleep, attempts: 3 },
  );
  assert.deepEqual([down.good, down.attempts], [false, 3]);
  assert.match(down.why, /unreachable/);
  const dbDown = await runSmoke(
    async (u) => (u.endsWith('/health') ? res(200, { data: { status: 'ok', commit: sha } }) : res(500, null)),
    'https://x',
    ['/health', '/v1/config'],
    sha,
    { sleep, attempts: 2 },
  );
  assert.deepEqual([dbDown.good, dbDown.why], [false, '/v1/config answered 500']);
});
