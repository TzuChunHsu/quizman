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
 */
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { decide } from './guard.mjs';

const [envName, ...rest] = process.argv.slice(2);
const dryRun = rest.includes('--dry-run');
const approved = process.env.QUIZMAN_PRODUCTION_DEPLOY_APPROVED === 'yes';
const d = decide(readFileSync('wrangler.toml', 'utf8'), envName ?? '', { dryRun, approved });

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

const r = spawnSync('npx', args, { stdio: 'inherit', env: { WRANGLER_SEND_METRICS: 'false', ...process.env } });
process.exit(r.status ?? 1);
