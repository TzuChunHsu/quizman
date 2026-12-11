/**
 * Pure rules behind tools/deploy/deploy.mjs (tested in guard.test.mjs).
 *
 * One main cloud environment ([env.main]) runs the closed test now and becomes production later, with no rebuild.
 * RELEASE_STAGE in that section says which:
 *   "closed-test"  every push to main is deployed (no real players yet)
 *   "public"       real players: a push only uploads a new version; it goes live when the Owner deploys that version
 *                  in the dashboard, or when QUIZMAN_PRODUCTION_DEPLOY_APPROVED=yes is set by a person for one run
 *   "test"         [env.test], feature testing away from real players (its own database)
 * A section with a REPLACE_ placeholder is never deployed or uploaded.
 */

export const ENVIRONMENTS = ['main', 'test'];
export const STAGES = ['closed-test', 'public', 'test'];

/** Lines of wrangler.toml that belong to [env.<name>] and its sub-tables, comments dropped. */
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

/** The string value of `key = "..."` in a section, or null. */
export function varOf(section, key) {
  for (const l of section) {
    const m = l.match(new RegExp(`^\\s*${key}\\s*=\\s*"([^"]*)"`));
    if (m) return m[1];
  }
  return null;
}

/**
 * What a run may do: 'deploy', 'upload' (a version that serves nothing until the Owner deploys it), 'dry-run', or
 * 'refuse' with the reasons.
 */
export function decide(toml, envName, { dryRun = false, approved = false } = {}) {
  if (!ENVIRONMENTS.includes(envName)) return { action: 'refuse', reasons: [`unknown environment "${envName}"`] };
  const section = envSection(toml, envName);
  if (section.length === 0) return { action: 'refuse', reasons: [`wrangler.toml has no [env.${envName}] section`] };
  const stage = varOf(section, 'RELEASE_STAGE');
  const reasons = [];
  if (!STAGES.includes(stage ?? '')) reasons.push(`RELEASE_STAGE must be one of ${STAGES.join(', ')}`);
  if ((envName === 'test') !== (stage === 'test')) reasons.push('only [env.test] may use RELEASE_STAGE "test"');
  // The API states the same stage twice; a half-done promotion must not deploy.
  const environment = varOf(section, 'ENVIRONMENT');
  const store = varOf(section, 'STORE_ENVIRONMENT');
  if (environment !== null || store !== null) {
    const pub = stage === 'public';
    if ((environment === 'production') !== pub)
      reasons.push(`ENVIRONMENT "${environment}" does not match RELEASE_STAGE "${stage}"`);
    if ((store === 'PRODUCTION') !== pub)
      reasons.push(`STORE_ENVIRONMENT "${store}" does not match RELEASE_STAGE "${stage}"`);
  }
  if (section.some((l) => /preview_urls\s*=\s*true/.test(l))) reasons.push('preview_urls must stay false');
  if (dryRun) return reasons.length ? { action: 'refuse', reasons, stage } : { action: 'dry-run', stage };
  const placeholders = section.filter((l) => l.includes('REPLACE_')).map((l) => l.trim());
  if (placeholders.length) reasons.push(...placeholders.map((l) => `fill in first: ${l}`));
  if (reasons.length) return { action: 'refuse', reasons, stage };
  if (stage === 'public' && !approved) return { action: 'upload', stage };
  return { action: 'deploy', stage };
}
