#!/usr/bin/env node
/**
 * Guarded `wrangler deploy` for the hosted environments. Run from a Worker's directory:
 *   node ../../tools/deploy/deploy.mjs main              Workers Builds runs this on every push to main
 *   node ../../tools/deploy/deploy.mjs main --dry-run    bundle and validate only, no upload
 *   node ../../tools/deploy/deploy.mjs test              the post-launch test environment (its own database)
 *
 * The rules are in guard.mjs: never with a REPLACE_ placeholder; during the closed test it deploys; once
 * RELEASE_STAGE is "public" it only uploads a version (`wrangler versions upload`), which serves no traffic until the
 * Owner deploys it in the dashboard, unless QUIZMAN_PRODUCTION_DEPLOY_APPROVED=yes is set by a person for that one
 * run. Workers Builds must not have that variable, so a push can never put a version live for real players.
 *
 * Migration gate: a Worker whose package.json declares quizman.requiresGameMigration is never deployed or uploaded
 * while supabase/hosted-ledger.json records an earlier migration for that environment.
 * Post-deploy smoke: after a real deploy, the declared paths (quizman.smoke) must answer on the Worker's public URL
 * with the new commit; otherwise the Worker is rolled back to the previous version and the build fails.
 * docs/DEPLOYMENT_GATES.md
 */
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { decide, envSection, ledgerApplied, smokeBase } from './guard.mjs';
import { runSmoke } from './smoke.mjs';

const [envName, ...rest] = process.argv.slice(2);
const dryRun = rest.includes('--dry-run');
const approved = process.env.QUIZMAN_PRODUCTION_DEPLOY_APPROVED === 'yes';
const toml = readFileSync('wrangler.toml', 'utf8');
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const ledger = JSON.parse(readFileSync(new URL('../../supabase/hosted-ledger.json', import.meta.url), 'utf8'));
const migration = {
  required: pkg.quizman?.requiresGameMigration ?? null,
  applied: ledgerApplied(ledger, envName),
};
const d = decide(toml, envName ?? '', { dryRun, approved, migration });

if (d.action === 'refuse') {
  console.error(`Not deploying ${envName ?? '(no environment)'} (docs/OWNER_SETUP_REQUIRED.md):`);
  for (const r of d.reasons) console.error(`  ${r}`);
  process.exit(1);
}

let args;
if (d.action === 'dry-run')
  args = ['wrangler', 'deploy', '--env', envName, '--dry-run', '--outdir', '.wrangler/dry-run'];
else if (d.action === 'upload') {
  console.log(
    'RELEASE_STAGE is "public": uploading a new version only. It serves no traffic until the Owner deploys it ' +
      '(Workers & Pages → this Worker → Deployments → the new version → Deploy). docs/PRODUCTION_PROMOTION.md',
  );
  args = ['wrangler', 'versions', 'upload', '--env', envName];
} else args = ['wrangler', 'deploy', '--env', envName];

// The commit Workers Builds checked out, as a plain var, so a running Worker can say which commit it is (the CMS shows
// it on its boot report). Only a full hex commit id is passed; nothing secret, nothing a person types.
const commit = process.env.WORKERS_CI_COMMIT_SHA;
if (d.action !== 'dry-run' && commit && /^[0-9a-f]{40}$/.test(commit)) args.push('--var', `BUILD_COMMIT:${commit}`);

const env = { WRANGLER_SEND_METRICS: 'false', ...process.env };
const r = spawnSync('npx', args, { stdio: 'inherit', env });
if (r.status !== 0 || d.action !== 'deploy') process.exit(r.status ?? 1);

const smoke = pkg.quizman?.smoke;
const base = smoke ? smokeBase(envSection(toml, envName), smoke.baseUrlVar) : null;
if (!smoke || !base) process.exit(0);
const expected = commit && /^[0-9a-f]{40}$/.test(commit) ? commit : null;
const verdict = await runSmoke(fetch, base, smoke.paths, expected);
if (verdict.good) {
  console.log(`Post-deploy smoke passed on ${base} (${smoke.paths.join(', ')}).`);
  for (const note of verdict.notes ?? []) console.log(`Note: ${note}`);
  process.exit(0);
}
console.error(`Post-deploy smoke failed on ${base}: ${verdict.why}. Rolling back to the previous version.`);
const rb = spawnSync(
  'npx',
  [
    'wrangler',
    'rollback',
    '--env',
    envName,
    '--yes',
    '--message',
    `post-deploy smoke failed: ${verdict.why}`.slice(0, 100),
  ],
  { stdio: 'inherit', env },
);
console.error(
  rb.status === 0
    ? 'Rolled back. The database is untouched (migrations are forward-only and the previous code supports it).'
    : 'Rollback failed: roll back in the dashboard (Workers & Pages → this Worker → Deployments). docs/DEPLOYMENT_GATES.md',
);
process.exit(1);
