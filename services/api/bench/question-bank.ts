/** Local scale benchmark for PostgreSQL candidate selection on a migrated disposable database. */
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import type { AnySql } from '@ka/db';
import { DIFFICULTIES, selectQuestions, type AnswerMode, type Candidate } from '@ka/game-engine';
import { clearPoolCache, loadCandidates, type PoolFilter } from '../src/services/plans';
import { indexedCandidates, samplingAnchor } from './indexed-candidates';
import { startWireProxy } from './wire-proxy';
import { installOrdinalCatalog, ordinalCandidates, ordinalStrata, rebuildOrdinalCatalog } from './ordinal-candidates';

const DEFAULT_SIZES = [5_000, 10_000, 50_000, 100_000, 500_000, 1_000_000];
const sizes = process.env.BENCH_BANK_SIZES?.split(',').map(Number) ?? DEFAULT_SIZES;
const uniqueSizes = new Set(sizes);
if (sizes.some((n) => !DEFAULT_SIZES.includes(n)) || uniqueSizes.size !== sizes.length)
  throw new Error('BENCH_BANK_SIZES must contain distinct supported sizes');
sizes.sort((a, b) => a - b);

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

const releaseId = 'dbopt-scale-bench';
const categories = ['life', 'geography', 'science', 'history_culture', 'entertainment', 'sports', 'technology'];
const difficultyQuota = { EASY: 4, NORMAL: 4, HARD: 2 };
const categoryQuota = {
  life: 2,
  geography: 2,
  science: 2,
  history_culture: 1,
  entertainment: 1,
  sports: 1,
  technology: 1,
};
const baseTime = '2026-12-13T00:00:00Z';

// Fixed-seed PRNG for comparison runs only. Actual gameplay uses Web Crypto.
function benchmarkRng(seed: number) {
  return {
    nextUint32() {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return seed >>> 0;
    },
  };
}

async function seed(sql: AnySql, previous: number, size: number, variantCount: number) {
  const first = previous + 1;
  const chunkSize = 25_000;
  for (let start = first; start <= size; start += chunkSize) {
    const end = Math.min(size, start + chunkSize - 1);
    await sql`
      INSERT INTO content.question_versions
        (question_version_id, question_id, version, fact_family_id, primary_category, locale, region, explanation,
         source_text, license, verified_at, reviewer)
      SELECT md5('qv' || g)::uuid, md5('q' || g)::uuid, 1, md5('f' || g)::uuid,
        (${categories}::text[])[1 + (g / 3) % 7], 'zh-TW', 'TW',
        'Synthetic explanation', 'Synthetic source', 'fixture', ${baseTime}, 'fixture'
      FROM generate_series(${start}::int,${end}::int) g`;
    await sql`
      INSERT INTO content.prompt_versions (prompt_version_id, question_version_id, prompt_type, prompt_text)
      SELECT md5('p' || g)::uuid, md5('qv' || g)::uuid, 'TEXT', 'Synthetic prompt'
      FROM generate_series(${start}::int,${end}::int) g`;
    await sql`
      INSERT INTO content.answer_variants
        (variant_id, question_version_id, prompt_version_id, answer_mode, difficulty, ranked_eligible,
         canonical_answer, normalization_profile)
      SELECT md5('v' || v || ':' || g)::uuid, md5('qv' || g)::uuid, md5('p' || g)::uuid,
        CASE WHEN (g + v) % 2 = 0 THEN 'MULTIPLE_CHOICE' ELSE 'TEXT_ENTRY' END,
        (${[...DIFFICULTIES]}::text[])[1 + g % 3], g % 101 <> 0,
        CASE WHEN (g + v) % 2 = 1 THEN 'Synthetic answer' END,
        CASE WHEN (g + v) % 2 = 1 THEN 'fixture' END
      FROM generate_series(${start}::int,${end}::int) g
      CROSS JOIN generate_series(1,${variantCount}::int) v`;
    await sql`
      INSERT INTO content.release_variants
        (release_id, variant_id, question_id, fact_family_id, answer_mode, difficulty, category, prompt_type,
         ranked_eligible, locale, region, verified_at, volatile, valid_to)
      SELECT ${releaseId}, md5('v' || v || ':' || g)::uuid, md5('q' || g)::uuid, md5('f' || g)::uuid,
        CASE WHEN (g + v) % 2 = 0 THEN 'MULTIPLE_CHOICE' ELSE 'TEXT_ENTRY' END,
        (${[...DIFFICULTIES]}::text[])[1 + g % 3], (${categories}::text[])[1 + (g / 3) % 7],
        'TEXT', g % 101 <> 0, 'zh-TW', 'TW', ${baseTime}, false,
        CASE WHEN g % 137 = 0 THEN ${baseTime}::timestamptz END
      FROM generate_series(${start}::int,${end}::int) g
      CROSS JOIN generate_series(1,${variantCount}::int) v`;
  }
}

async function main() {
  const variants = Number(process.env.BENCH_VARIANTS_PER_QUESTION ?? 1);
  if (variants !== 1 && variants !== 2) throw new Error('BENCH_VARIANTS_PER_QUESTION must be 1 or 2');
  const proxy = await startWireProxy({ targetHost: local.hostname, targetPort: Number(local.port) });
  const connection = new URL(local);
  connection.port = String(proxy.port);
  process.env.TEST_DATABASE_URL = connection.toString();
  try {
    const { setup } = await import('../test/helpers');
    // The nonce gives concurrent benchmark runs independent databases.
    const h = await setup(`dbopt_${process.pid}`);
    try {
      await h.admin`
        INSERT INTO content.releases (release_id, seq, manifest_hash, schema_version, status, config, config_hash)
        VALUES (${releaseId}, 1, repeat('a', 64), 1, 'VERIFIED', '{}', repeat('b', 64))`;
      await h.admin`
        CREATE INDEX dbopt_sample_bench ON content.release_variants
          (release_id, answer_mode, locale, region, difficulty, category, (md5(fact_family_id::text) COLLATE "C"), variant_id)`;
      const compareOrdinals = process.env.BENCH_ORDINALS === '1';
      if (compareOrdinals) await installOrdinalCatalog(h.admin);
      let prior = 0;
      for (const size of sizes) {
        const startSeed = performance.now();
        await seed(h.admin, prior, size, variants);
        await h.admin`ANALYZE content.release_variants`;
        prior = size;
        const [storage] = await h.admin`
          SELECT pg_database_size(current_database()) AS database_bytes,
            pg_total_relation_size('content.release_variants') AS membership_bytes,
            pg_relation_size('content.dbopt_sample_bench') AS sampling_index_bytes`;
        console.log(JSON.stringify({ size, variants, incrementalSeedMs: performance.now() - startSeed, ...storage }));
        if (compareOrdinals) {
          const started = performance.now();
          const stats = await rebuildOrdinalCatalog(h.admin);
          console.log(JSON.stringify({ size, variants, ordinalBuildMs: performance.now() - started, ...stats }));
        }
        for (const answerMode of ['MULTIPLE_CHOICE', 'TEXT_ENTRY'] as AnswerMode[]) {
          const f: PoolFilter = {
            releaseId,
            answerMode,
            locale: 'zh-TW',
            region: 'TW',
            at: Date.parse(baseTime),
            rankedOnly: true,
            categories,
            verificationDays: { stable: 365, volatile: 30 },
          };
          const rng = benchmarkRng(size + (answerMode === 'TEXT_ENTRY' ? 1 : 2));
          const measure = async (method: string, load: () => Promise<Candidate[]>) => {
            proxy.reset();
            const t = performance.now();
            const candidates = await load();
            const ms = performance.now() - t;
            const { bytesFromServer, bytesToServer, roundTrips, statements } = proxy.snapshot();
            const picks = selectQuestions({ candidates, count: 10, difficultyQuota, categoryQuota, rng }).picks;
            assert.equal(new Set(picks.map((p) => p.factFamilyId)).size, 10);
            console.log(
              JSON.stringify({
                size,
                variants,
                answerMode,
                method,
                ms,
                rows: candidates.length,
                bytesFromServer,
                bytesToServer,
                roundTrips,
                statements,
                heapUsedBytes: process.memoryUsage().heapUsed,
              }),
            );
            return picks;
          };
          clearPoolCache();
          await measure('legacy-cold', () => loadCandidates(h.api, f, new Set()));
          await measure('legacy-repeat', () => loadCandidates(h.api, f, new Set()));
          if (compareOrdinals) {
            const strata = await ordinalStrata(h.api, f);
            const measureOrdinals = async (scenario: string, recentFamilies: string[]) => {
              proxy.reset();
              const started = performance.now();
              const { candidates, ...sample } = await ordinalCandidates(h.api, f, strata, {
                categoryQuota,
                difficultyQuota,
                recentFamilies,
                rng,
              });
              const ms = performance.now() - started;
              const { bytesFromServer, bytesToServer, roundTrips } = proxy.snapshot();
              console.log(
                JSON.stringify({
                  size,
                  variants,
                  answerMode,
                  method: 'ordinal-sampling',
                  scenario,
                  ms,
                  ...sample,
                  rows: candidates.length,
                  bytesFromServer,
                  bytesToServer,
                  roundTrips,
                }),
              );
              if (scenario === 'typical') {
                assert.equal(sample.exactCapacity, true);
                const picks = selectQuestions({ candidates, count: 10, difficultyQuota, categoryQuota, rng }).picks;
                assert.equal(new Set(picks.map((p) => p.factFamilyId)).size, 10);
              }
            };
            await measureOrdinals('typical', []);
            const exposed = await h.admin<{ fact_family_id: string }[]>`
              SELECT fact_family_id FROM content.release_variants WHERE release_id = ${releaseId}
                AND answer_mode = ${answerMode} AND category = 'sports'
                AND get_byte(uuid_send(fact_family_id), 0) < 240 ORDER BY fact_family_id LIMIT 2000`;
            await measureOrdinals(
              'concentrated-exposure',
              exposed.map((r) => r.fact_family_id),
            );
          }
          const exclusions = { questions: [] as string[], families: [] as string[] };
          for (let attempt = 0; attempt < 3; attempt++) {
            const strata = categories.flatMap((category) =>
              DIFFICULTIES.map((difficulty) => ({ category, difficulty, anchor: samplingAnchor(rng) })),
            );
            const picks = await measure('index-32', () => indexedCandidates(h.api, f, strata, 32, exclusions));
            // Subsequent games exclude the previously selected families.
            exclusions.families.push(...picks.map((p) => p.factFamilyId));
            assert.equal(new Set(exclusions.families).size, 10 * (attempt + 1));
          }
        }
      }
    } finally {
      await h.close();
    }
  } finally {
    await proxy.close();
  }
}

await main();
