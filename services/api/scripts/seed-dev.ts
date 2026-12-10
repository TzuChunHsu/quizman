/**
 * Local development seed: apply migrations and publish + activate a SYNTHETIC release (placeholder questions
 * "代號N", option A always correct). Refuses to run unless ENVIRONMENT is unset or "development".
 *
 *   DATABASE_URL=postgres://postgres:postgres@127.0.0.1:54329/knowledge_arena pnpm --filter @ka/api seed:dev
 *
 * Synthetic content is for exercising flows only; it is never valid for staging or production.
 */
import { connect, migrate } from '@ka/db';
import { syntheticPublishBody } from '../src/dev/synthetic';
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

const sql = connect({ url, max: 1 });
try {
  const applied = await migrate(sql);
  console.log(applied.length ? `migrations applied: ${applied.join(', ')}` : 'migrations up to date');

  const active = await sql<{ release_id: string; seq: string }[]>`
    SELECT release_id, seq FROM content.active_release`;
  const seq = active.length ? Number(active[0]!.seq) + 1 : 1;
  const releaseId = `dev-synthetic-${seq}`;
  const expectedActive = active[0]?.release_id ?? null;
  const body = await syntheticPublishBody(
    { releaseId, seq, topics: 3, perTier: 40, shop: true },
    { expectedActive },
    'seed-dev',
  );
  const r = await publish(sql, body, { poolGate: 'warn', activate: { expectedActive }, actor: 'seed-dev' });
  console.log(`published + activated ${releaseId}`, JSON.stringify(r).slice(0, 300));
} finally {
  await sql.end();
}
