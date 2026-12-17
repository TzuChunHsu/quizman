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
 *
 * Migration gate: a Worker that needs a game-database migration says so in its package.json
 * (quizman.requiresGameMigration). supabase/hosted-ledger.json records the last migration applied in each hosted
 * environment. Code never reaches a database that lacks its migrations: a deploy or an upload is refused while the
 * requirement is above the ledger, or the ledger has no entry for that environment.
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

const MIGRATION = /^\d{4}$/;

/** Why the migration gate refuses, or null. `required` null means the Worker needs no game migration. */
export function migrationProblem(required, applied) {
  if (required === null || required === undefined) return null;
  if (!MIGRATION.test(String(required)))
    return `quizman.requiresGameMigration "${required}" is not a 4-digit migration`;
  if (applied === null || applied === undefined)
    return `requires game migration ${required}, but supabase/hosted-ledger.json records none for this environment`;
  if (!MIGRATION.test(String(applied))) return `supabase/hosted-ledger.json appliedThrough "${applied}" is invalid`;
  if (required > applied)
    return (
      `requires game migration ${required}, but supabase/hosted-ledger.json records ${applied}: ` +
      'apply and verify the migrations first (the db-migrate workflow), then update the ledger'
    );
  return null;
}

/** The ledger entry's appliedThrough for an environment (null when missing). */
export function ledgerApplied(ledger, envName) {
  return ledger?.environments?.[envName]?.appliedThrough ?? null;
}

/**
 * What a run may do: 'deploy', 'upload' (a version that serves nothing until the Owner deploys it), 'dry-run', or
 * 'refuse' with the reasons.
 */
export function decide(toml, envName, { dryRun = false, approved = false, migration } = {}) {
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
  // A dry run only bundles; a real run must not put code in front of a database without its migrations.
  const gate = migrationProblem(migration?.required ?? null, migration?.applied ?? null);
  if (gate) reasons.push(gate);
  const placeholders = section.filter((l) => l.includes('REPLACE_')).map((l) => l.trim());
  if (placeholders.length) reasons.push(...placeholders.map((l) => `fill in first: ${l}`));
  if (reasons.length) return { action: 'refuse', reasons, stage };
  if (stage === 'public' && !approved) return { action: 'upload', stage };
  return { action: 'deploy', stage };
}

/**
 * Whether one smoke response is good: HTTP 200, a JSON body with ok semantics, and for /health the commit that was just
 * deployed when one was passed (the edge may still serve the old version for a few seconds).
 */
export function smokeVerdict(path, status, body, commit) {
  // The API answers this only after the database returned no active release row, so the database is reachable and the
  // new code works; there is simply no published content yet (a fresh environment). Rolling back would not change it.
  if (
    path === '/v1/config' &&
    status === 503 &&
    body?.error?.code === 'TEMPORARY_UNAVAILABLE' &&
    body.error.message === 'no active content release'
  )
    return { good: true, note: '/v1/config: database reachable, no content release is active yet' };
  if (status !== 200) return { good: false, retry: status >= 500 || status === 0, why: `${path} answered ${status}` };
  const data = body && typeof body === 'object' && 'data' in body ? body.data : body;
  if (path === '/health') {
    if (data?.status !== 'ok') return { good: false, retry: true, why: '/health did not report ok' };
    if (commit && data.commit !== commit)
      return { good: false, retry: true, why: `/health reports ${data.commit ?? 'no commit'}, expected ${commit}` };
  }
  if (path === '/v1/config' && typeof data?.releaseId !== 'string')
    return { good: false, retry: true, why: '/v1/config returned no active release' };
  return { good: true };
}

/** The https base URL for the smoke, from a wrangler var (wss:// becomes https://), or null. */
export function smokeBase(section, varName) {
  const v = varName ? varOf(section, varName) : null;
  if (!v || v.includes('REPLACE_')) return null;
  const url = v.replace(/^wss:/, 'https:').replace(/\/+$/, '');
  return /^https:\/\/[a-z0-9.-]+$/.test(url) ? url : null;
}
