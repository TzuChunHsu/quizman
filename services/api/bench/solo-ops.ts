/**
 * Solo per-question cost benchmark (docs/PERFORMANCE_BENCHMARK.md §solo). LOCAL ONLY: a throwaway database in the local
 * PostgreSQL of infra/dev, synthetic content, synthetic players. Never point it at a hosted database.
 *
 * It plays real HTTP requests through the API app in this process (auth, profile, rate limit, idempotency, solo state
 * machine) and counts, per request, the database round trips, statements and bytes the database sent back, using a
 * wire-protocol proxy (bench/wire-proxy.ts). BENCH_RTT_MS models the Worker↔database round trip.
 *
 *   pnpm --filter @ka/api bench:solo            # defaults
 *   BENCH_EXPOSURES=2000000 BENCH_RTT_MS=3 pnpm --filter @ka/api bench:solo
 */
import { performance } from 'node:perf_hooks';
import { startWireProxy, type WireCounters } from './wire-proxy';

const env = (k: string, d: number) => (process.env[k] ? Number(process.env[k]) : d);
const RTT = env('BENCH_RTT_MS', 0);
const EXPOSURES = env('BENCH_EXPOSURES', 1_000_000);
const PLAYERS_WITH_HISTORY = env('BENCH_HISTORY_PLAYERS', 20_000);
const HEAVY_HISTORY = env('BENCH_HEAVY_HISTORY', 3_000);
const TOPICS = env('BENCH_TOPICS', 8);
const PER_TIER = env('BENCH_PER_TIER', 60);
const QUESTIONS = env('BENCH_QUESTIONS', 30);

const admin = new URL(process.env.BENCH_DATABASE_URL ?? 'postgres://postgres:postgres@127.0.0.1:54329/postgres');

interface Sample {
  op: string;
  ms: number;
  w: WireCounters;
}

async function main() {
  const proxy = await startWireProxy({ targetHost: admin.hostname, targetPort: Number(admin.port), rttMs: RTT });
  const viaProxy = new URL(admin);
  viaProxy.port = String(proxy.port);
  process.env.TEST_DATABASE_URL = viaProxy.toString();
  const { setup, publishSynthetic, call, token, uid, idemKey } = await import('../test/helpers');

  const h = await setup('bench_solo');
  const [pg] = await h.admin<{ version: string }[]>`SELECT current_setting('server_version') AS version`;
  const pub = await publishSynthetic(h, { releaseId: 'r-bench-1', seq: 1, topics: TOPICS, perTier: PER_TIER });
  const topicId = pub.manifest.topics[0]!.topicId;

  // ---- synthetic history: many players with exposures, three heavy players we measure
  const heavy = [uid(), uid(), uid(), uid(), uid()];
  for (const u of heavy) {
    const t = await token(h, u);
    await call(h, 'GET', '/v1/me', { token: t });
  }
  const t0 = performance.now();
  await h.admin.unsafe(`
    CREATE TEMP TABLE qs AS SELECT row_number() OVER () AS n, question_id, fact_family_id, difficulty, answer_mode
    FROM content.release_variants WHERE release_id = 'r-bench-1';
    INSERT INTO game.question_exposures (user_id, context_id, question_index, question_id, fact_family_id, topic_id, answer_mode, difficulty, exposed_at)
    SELECT ('00000000-0000-4000-9000-' || lpad(to_hex(1 + (g % ${PLAYERS_WITH_HISTORY})), 12, '0'))::uuid,
           md5('ctx' || (g / 20))::uuid, g % 20, q.question_id, q.fact_family_id,
           CASE WHEN g % 3 = 0 THEN '${topicId}'::uuid END, q.answer_mode, q.difficulty,
           timestamptz '2026-12-10T04:00:00Z' - make_interval(secs => (g % 7776000))
    FROM generate_series(1, ${EXPOSURES}) g JOIN qs q ON q.n = 1 + (g % (SELECT count(*) FROM qs));
  `);
  for (const u of heavy) {
    await h.admin.unsafe(`
      INSERT INTO game.question_exposures (user_id, context_id, question_index, question_id, fact_family_id, topic_id, answer_mode, difficulty, exposed_at)
      SELECT '${u}'::uuid, md5('${u}' || (g / 20))::uuid, g % 20, q.question_id, q.fact_family_id,
             CASE WHEN g % 3 = 0 THEN '${topicId}'::uuid END, q.answer_mode, q.difficulty,
             timestamptz '2026-12-10T04:00:00Z' - make_interval(secs => 600 + g * 900)
      FROM generate_series(1, ${HEAVY_HISTORY}) g JOIN qs q ON q.n = 1 + ((g * 7) % (SELECT count(*) FROM qs))`);
  }
  await h.admin.unsafe(`ANALYZE game.question_exposures`);
  const seedMs = performance.now() - t0;

  const samples: Sample[] = [];
  const traces: Record<string, string[]> = {};
  if (process.env.BENCH_TRACE) proxy.capture(true);
  async function measure<T>(op: string, fn: () => Promise<T>): Promise<T> {
    proxy.reset();
    const s = performance.now();
    const r = await fn();
    const w = proxy.snapshot();
    samples.push({ op, ms: performance.now() - s, w });
    if (process.env.BENCH_TRACE && !traces[`${op}#${w.roundTrips}`]) traces[`${op}#${w.roundTrips}`] = w.log;
    return r;
  }

  async function playRun(u: string, body: Record<string, unknown>, questions: number) {
    const tok = await token(h, u);
    const q = await measure('entryQuote', () => call(h, 'POST', '/v1/solo/entry-quotes', { token: tok, body }));
    if (q.status !== 201) throw new Error(`quote ${q.status} ${JSON.stringify(q.body.error)}`);
    const r = await measure(`createRun:${body.mode}`, () =>
      call(h, 'POST', '/v1/solo/runs', { token: tok, body: { quoteId: q.body.data.quoteId }, idem: idemKey('c') }),
    );
    if (r.status !== 201) throw new Error(`create ${r.status} ${JSON.stringify(r.body.error)}`);
    let run = r.body.data.run;
    for (let i = 0; i < questions; i++) {
      const n = await measure(`openNext:${body.answerMode}`, () =>
        call(h, 'POST', `/v1/solo/runs/${run.runId}/next`, { token: tok, body: { expectedRevision: run.revision } }),
      );
      if (n.status !== 200 || !n.body.data.question)
        throw new Error(`unexpected open failure at question ${i}: ${n.status}`);
      const qq = n.body.data.question;
      const code = /測試題 (\d+)/.exec(qq.promptText ?? '')?.[1];
      const sub =
        qq.answerMode === 'MULTIPLE_CHOICE'
          ? { answerMode: 'MULTIPLE_CHOICE', optionId: 'a' }
          : { answerMode: 'TEXT_ENTRY', action: 'SUBMIT', answerText: `代號${code}` };
      h.clock.advance(4000);
      const a = await measure(`submitAnswer:${body.answerMode}`, () =>
        call(h, 'POST', `/v1/solo/runs/${run.runId}/answers`, {
          token: tok,
          body: {
            questionId: qq.questionId,
            variantId: qq.variantId,
            requestId: idemKey('a'),
            expectedRevision: n.body.data.run.revision,
            ...sub,
          },
        }),
      );
      if (a.status !== 200) throw new Error(`answer ${a.status} ${JSON.stringify(a.body.error)}`);
      run = a.body.data.run;
      h.clock.advance(1500);
      if (run.state === 'FINISHED') break;
    }
    if (run.state !== 'FINISHED') {
      await measure('finish', () =>
        call(h, 'POST', `/v1/solo/runs/${run.runId}/finish`, {
          token: tok,
          body: { expectedRevision: run.revision },
          idem: idemKey('f'),
        }),
      );
    }
  }

  await playRun(heavy[0]!, { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' }, QUESTIONS);
  await playRun(heavy[1]!, { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' }, QUESTIONS);
  await playRun(heavy[2]!, { mode: 'CLASSIC', answerMode: 'TEXT_ENTRY' }, QUESTIONS);
  await playRun(heavy[3]!, { mode: 'TOPIC', answerMode: 'MULTIPLE_CHOICE', topicId, difficulty: 'NORMAL' }, 10);
  await playRun(heavy[4]!, { mode: 'TOPIC', answerMode: 'TEXT_ENTRY', topicId, difficulty: 'EASY' }, 10);
  // warm runs: the same topic board again with players who have no history (per-isolate caches are warm now)
  for (let i = 0; i < env('BENCH_TOPIC_REPEAT', 3); i++)
    await playRun(uid(), { mode: 'TOPIC', answerMode: 'MULTIPLE_CHOICE', topicId, difficulty: 'NORMAL' }, 10);

  const byOp = new Map<string, Sample[]>();
  for (const s of samples) byOp.set(s.op, [...(byOp.get(s.op) ?? []), s]);
  const pct = (xs: number[], p: number) => {
    const a = [...xs].sort((x, y) => x - y);
    return a[Math.min(a.length - 1, Math.floor((p / 100) * a.length))]!;
  };
  const avg = (xs: number[]) => xs.reduce((x, y) => x + y, 0) / xs.length;
  // the most frequent round-trip count and what those requests cost (the hot path for openNext/submitAnswer)
  const commonCase = (xs: Sample[]) => {
    const counts = new Map<number, number>();
    for (const x of xs) counts.set(x.w.roundTrips, (counts.get(x.w.roundTrips) ?? 0) + 1);
    const [rt, n] = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]!;
    const ys = xs.filter((x) => x.w.roundTrips === rt);
    return {
      roundTrips: rt,
      share: +(n / xs.length).toFixed(2),
      kbFromDbAvg: +(avg(ys.map((y) => y.w.bytesFromServer)) / 1024).toFixed(2),
      bytesByTypeAvg: Object.fromEntries(
        [...new Set(ys.flatMap((y) => Object.keys(y.w.byType)))].map((t) => [
          t,
          Math.round(avg(ys.map((y) => y.w.byType[t] ?? 0))),
        ]),
      ),
    };
  };
  const table = [...byOp].map(([op, xs]) => ({
    op,
    n: xs.length,
    roundTripsAvg: +avg(xs.map((x) => x.w.roundTrips)).toFixed(1),
    roundTripsMax: Math.max(...xs.map((x) => x.w.roundTrips)),
    statementsAvg: +avg(xs.map((x) => x.w.statements)).toFixed(1),
    kbFromDbAvg: +(avg(xs.map((x) => x.w.bytesFromServer)) / 1024).toFixed(2),
    kbFromDbMax: +(Math.max(...xs.map((x) => x.w.bytesFromServer)) / 1024).toFixed(2),
    bytesByTypeAvg: Object.fromEntries(
      [...new Set(xs.flatMap((x) => Object.keys(x.w.byType)))].map((t) => [
        t,
        Math.round(avg(xs.map((x) => x.w.byType[t] ?? 0))),
      ]),
    ),
    roundTripsHistogram: Object.fromEntries(
      [...new Set(xs.map((x) => x.w.roundTrips))]
        .sort((a, b) => a - b)
        .map((n) => [n, xs.filter((x) => x.w.roundTrips === n).length]),
    ),
    commonCase: commonCase(xs),
    ...(xs.length <= 10 ? { kbEach: xs.map((x) => +(x.w.bytesFromServer / 1024).toFixed(2)) } : {}),
    msP50: +pct(
      xs.map((x) => x.ms),
      50,
    ).toFixed(1),
    msP95: +pct(
      xs.map((x) => x.ms),
      95,
    ).toFixed(1),
  }));
  const perQuestion = (mode: string) => {
    const o = byOp.get(`openNext:${mode}`) ?? [];
    const a = byOp.get(`submitAnswer:${mode}`) ?? [];
    return {
      roundTrips: +(avg(o.map((x) => x.w.roundTrips)) + avg(a.map((x) => x.w.roundTrips))).toFixed(3),
      kbFromDb: +((avg(o.map((x) => x.w.bytesFromServer)) + avg(a.map((x) => x.w.bytesFromServer))) / 1024).toFixed(2),
    };
  };
  console.log(
    JSON.stringify(
      {
        environment: `local PostgreSQL ${pg!.version} via wire proxy, API app in-process`,
        rttMs: RTT,
        exposures: EXPOSURES + heavy.length * HEAVY_HISTORY,
        releaseVariants: TOPICS * 3 * PER_TIER * 2,
        seedSeconds: +(seedMs / 1000).toFixed(1),
        perQuestion: { MULTIPLE_CHOICE: perQuestion('MULTIPLE_CHOICE'), TEXT_ENTRY: perQuestion('TEXT_ENTRY') },
        ops: table,
        ...(process.env.BENCH_TRACE ? { traces } : {}),
      },
      null,
      2,
    ),
  );
  await h.close();
  await proxy.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
