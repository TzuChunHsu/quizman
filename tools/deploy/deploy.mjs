#!/usr/bin/env node
/**
 * Guarded `wrangler deploy` for hosted environments. Run from a Worker's directory:
 *   node ../../tools/deploy/deploy.mjs staging              deploy (Workers Builds runs this)
 *   node ../../tools/deploy/deploy.mjs staging --dry-run    bundle and validate only, no upload
 *
 * It refuses to deploy while the environment's section of wrangler.toml still has a REPLACE_ placeholder, and it never
 * deploys production unless QUIZMAN_PRODUCTION_DEPLOY_APPROVED=yes is set by a person for that one run. Workers Builds
 * must not have that variable, so a push can never reach production.
 */
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const [envName, ...rest] = process.argv.slice(2);
const dryRun = rest.includes('--dry-run');
if (!['staging', 'production'].includes(envName ?? '')) {
  console.error('usage: deploy.mjs <staging|production> [--dry-run]');
  process.exit(2);
}

/** Lines of wrangler.toml that belong to [env.<name>] and its sub-tables. */
export function envSection(toml, name) {
  const out = [];
  let inside = false;
  for (const line of toml.split('\n')) {
    const header = line.match(/^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*$/);
    if (header) inside = header[1] === `env.${name}` || header[1].startsWith(`env.${name}.`);
    if (inside && !line.trim().startsWith('#')) out.push(line);
  }
  return out;
}

const toml = readFileSync('wrangler.toml', 'utf8');
const section = envSection(toml, envName);
if (section.length === 0) {
  console.error(`wrangler.toml has no [env.${envName}] section`);
  process.exit(1);
}
const placeholders = section.filter((l) => l.includes('REPLACE_'));
if (placeholders.length && !dryRun) {
  console.error(`Not deploying ${envName}: fill these values first (docs/OWNER_SETUP_REQUIRED.md):`);
  for (const l of placeholders) console.error(`  ${l.trim()}`);
  process.exit(1);
}
if (envName === 'production' && !dryRun && process.env.QUIZMAN_PRODUCTION_DEPLOY_APPROVED !== 'yes') {
  console.error("Not deploying production: it needs the Owner's explicit approval for this run.");
  process.exit(1);
}

const args = ['wrangler', 'deploy', '--env', envName];
if (dryRun) args.push('--dry-run', '--outdir', '.wrangler/dry-run');
const r = spawnSync('npx', args, { stdio: 'inherit', env: { WRANGLER_SEND_METRICS: 'false', ...process.env } });
process.exit(r.status ?? 1);
