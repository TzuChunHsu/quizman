import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { decide, envSection, varOf } from './guard.mjs';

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
  // the Owner's size decision: the cheapest container, one instance, asleep after 5 idle minutes
  const main = envSection(cms, 'main').join('\n');
  assert.match(main, /^instance_type = "basic"$/m);
  assert.match(main, /^max_instances = 1$/m);
  assert.equal(varOf(envSection(cms, 'main'), 'CMS_IDLE_MINUTES'), '5');
});
