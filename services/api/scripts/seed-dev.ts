/**
 * Local development seed: apply migrations and publish + activate a SYNTHETIC release (placeholder questions
 * "代號N", option A always correct). Refuses to run unless ENVIRONMENT is unset or "development".
 *
 *   DATABASE_URL=postgres://postgres:postgres@127.0.0.1:54329/knowledge_arena pnpm --filter @ka/api seed:dev
 *
 * Synthetic content is for exercising flows only; it is never valid for staging or production.
 */
import { readFileSync } from 'node:fs';
import { connect, migrate } from '@ka/db';
import { syntheticPublishBody, TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import { publish } from '../src/services/releases';

const env = process.env.ENVIRONMENT ?? 'development';
if (env !== 'development') {
  console.error(`seed:dev refuses to run with ENVIRONMENT=${env}`);
  process.exit(1);
}
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Set DATABASE_URL to the local dev database (infra/dev/docker-compose.yml).');
  process.exit(1);
}
if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) {
  throw new Error('seed:dev requires a loopback database');
}
const app = JSON.parse(readFileSync(new URL('../../../apps/mobile/app.json', import.meta.url), 'utf8'));
const config = { ...TEST_CONFIG_LAYER, global: { ...TEST_CONFIG_LAYER.global, minClientVersion: app.expo.version } };

const sql = connect({ url, max: 1 });
try {
  const applied = await migrate(sql);
  console.log(applied.length ? `migrations applied: ${applied.join(', ')}` : 'migrations up to date');

  const [active] = await sql<{ release_id: string }[]>`SELECT release_id FROM content.active_release`;
  const [latest] = await sql<{ seq: string | null }[]>`SELECT MAX(seq) AS seq FROM content.releases`;
  const seq = Number(latest?.seq ?? 0) + 1;
  const releaseId = `dev-synthetic-${seq}`;
  const expectedActive = active?.release_id ?? null;
  const body = await syntheticPublishBody(
    { releaseId, seq, topics: 3, perTier: 40, shop: true, config },
    { expectedActive },
    'seed-dev',
  );
  const r = await publish(sql, body, { poolGate: 'warn', activate: { expectedActive }, actor: 'seed-dev' });
  console.log(`published + activated ${releaseId}`, JSON.stringify(r).slice(0, 300));
} finally {
  await sql.end();
}
