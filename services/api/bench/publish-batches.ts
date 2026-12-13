/** Local benchmark for first publication, metadata-only publication and idempotent retry. */
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { canonicalJson, sha256 } from '@ka/shared';
import { syntheticPublishBody } from '../src/dev/synthetic';
import { publish } from '../src/services/releases';
import { startWireProxy } from './wire-proxy';

const local = new URL(process.env.BENCH_DATABASE_URL ?? 'postgres://postgres@127.0.0.1:54329/postgres');
if (
  local.protocol !== 'postgres:' ||
  local.hostname !== '127.0.0.1' ||
  local.pathname !== '/postgres' ||
  local.search ||
  local.hash ||
  !local.port
)
  throw new Error('Use a disposable local PostgreSQL cluster on an explicit loopback port');

const reuseContentBanks = process.env.BENCH_REUSE_CONTENT_BANKS === '1';
const perTier = Number(process.env.BENCH_PUBLISH_PER_TIER ?? 835);
if (!Number.isSafeInteger(perTier) || perTier < 30 || perTier > 10000) throw new RangeError('Invalid question count');
const proxy = await startWireProxy({ targetHost: local.hostname, targetPort: Number(local.port) });
local.port = String(proxy.port);
process.env.TEST_DATABASE_URL = local.toString();
try {
  const { setup } = await import('../test/helpers');
  const h = await setup(`publish_bench_${process.pid}`);
  try {
    const opts = { poolGate: 'warn' as const, actor: 'bench', now: h.clock.now(), reuseContentBanks };
    const manifestOptions = { topics: 2, perTier, seed: 'publish-batches-fixture' };
    const first = await syntheticPublishBody(
      { ...manifestOptions, releaseId: 'batch-r1', seq: 1 },
      { expectedActive: null },
    );
    const base = await syntheticPublishBody(
      { ...manifestOptions, releaseId: 'batch-r2', seq: 2 },
      { expectedActive: null },
    );
    const second = {
      ...base,
      manifest: {
        ...base.manifest,
        announcements: [
          {
            announcementId: '00000000-0000-4000-8000-000000000001',
            title: 'Release metadata update',
            body: 'Synthetic announcement',
          },
        ],
      },
    };
    second.manifestHash = await sha256(canonicalJson(second.manifest));
    await h.api`SELECT 1`;
    for (const [operation, body] of [
      ['first', first],
      ['metadata-only', second],
      ['retry', second],
    ] as const) {
      proxy.reset();
      const start = performance.now();
      const result = await publish(h.api, body, opts);
      assert.equal(result.replayed, operation === 'retry');
      const { roundTrips, statements, bytesFromServer, bytesToServer } = proxy.snapshot();
      console.log(
        JSON.stringify({
          operation,
          reuseContentBanks,
          questions: first.manifest.questions.length,
          wallMs: performance.now() - start,
          roundTrips,
          statements,
          bytesFromServer,
          bytesToServer,
        }),
      );
    }
    const [sizes] = await h.admin`
      SELECT pg_total_relation_size('content.release_variants') AS variant_bytes,
        pg_total_relation_size('content.release_topic_variants') AS topic_variant_bytes,
        (SELECT count(*) FROM content.release_variants) AS membership_rows,
        (SELECT count(*) FROM content.release_topic_variants) AS topic_membership_rows`;
    console.log(JSON.stringify(sizes));
  } finally {
    await h.close();
  }
} finally {
  await proxy.close();
}
