/**
 * LOCAL LOAD TEST ONLY (docs/PERFORMANCE_BENCHMARK.md §3). Simulated concurrent players against a throwaway database
 * in the local PostgreSQL of infra/dev. Never point it at a shared or hosted database, and never at Cloudflare.
 *
 * What it is: BENCH_PROCS worker processes each run the API app in-process (not Workers) and a share of N virtual
 * players. Each player plays solo runs over real HTTP requests to the app (auth, profile, rate limit, idempotency,
 * entry quotes, the solo state machine, leaderboard reads): think time between a question opening and the answer, a
 * pause after each reveal, and a look at the boards after some runs. Each worker reaches PostgreSQL through its own
 * wire-protocol proxy (statements, bytes) and a pool of BENCH_POOL / BENCH_PROCS connections, so all workers together
 * hold at most BENCH_POOL connections: the stand-in for the Hyperdrive origin limit.
 *
 * What it is not: Workers isolates, Hyperdrive, Supabase hardware or a real network. The load generator shares each
 * worker's thread with the API, and the workers share the machine with PostgreSQL. CPU use of both sides is reported,
 * so a run where the API processes were saturated is not mistaken for a database limit.
 *
 *   BENCH_CCU=50,100,500,1000 BENCH_POOL=25 BENCH_PROCS=3 pnpm --filter @ka/api bench:load
 */
import { randomInt, randomUUID } from 'node:crypto';
import { fork, type ChildProcess } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { startWireProxy, type WireCounters } from './wire-proxy';

const env = (k: string, d: number) => (process.env[k] ? Number(process.env[k]) : d);
const LEVELS = (process.env.BENCH_CCU ?? '50,100,500,1000').split(',').map(Number);
const POOL = env('BENCH_POOL', 25);
const PROCS = env('BENCH_PROCS', 3);
const RTT = env('BENCH_RTT_MS', 0);
const RAMP_S = env('BENCH_RAMP_S', 30);
const STEADY_S = env('BENCH_STEADY_S', 45);
const THINK_MIN_MS = env('BENCH_THINK_MIN_MS', 2000);
const THINK_MAX_MS = env('BENCH_THINK_MAX_MS', 6000);
const REVEAL_MS = env('BENCH_REVEAL_MS', 1000);
const EXPOSURES = env('BENCH_EXPOSURES', 300_000);
const DB_NAME = process.env.BENCH_DB ?? 'bench_load';
// A/B switch for migration 0028's UNLOGGED flood-limit table: 1 turns it back into an ordinary logged table
const LOGGED_LIMITS = process.env.BENCH_LOGGED_LIMITS === '1';
const admin = new URL(process.env.BENCH_DATABASE_URL ?? 'postgres://postgres:postgres@127.0.0.1:54329/postgres');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// load-test pacing only; uses node:crypto because the lint rule bans Math.random everywhere
const rand = () => randomInt(0, 1_000_000) / 1_000_000;
const between = (a: number, b: number) => a + rand() * (b - a);

/** CPU seconds used so far by every PostgreSQL server process on this machine (Linux /proc; local measurement only). */
function postgresCpuSeconds(): Map<string, number> {
  const sample = new Map<string, number>();
  for (const pid of readdirSync('/proc').filter((d) => /^\d+$/.test(d))) {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
      if (stat.slice(stat.indexOf('(') + 1, stat.lastIndexOf(')')) !== 'postgres') continue;
      const f = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      sample.set(pid + ':' + f[19], (Number(f[11]) + Number(f[12])) / 100); // utime + stime in USER_HZ ticks
    } catch {
      // the process ended between listing and reading
    }
  }
  return sample;
}

type Msg = { type: 'level'; ccu: number } | { type: 'measure' } | { type: 'stop' } | { type: 'quit' };

interface Stats {
  ops: Record<string, { ms: number[]; status: Record<string, number> }>;
  questions: number;
  runsStarted: number;
  quoteRejects: Record<string, number>;
  runsSettled: number;
  runsFailed: number;
  wire: WireCounters;
  cpuS: number;
  loopP99Ms: number;
}

// ---------------------------------------------------------------- worker process: API app + a share of the players
async function worker() {
  const share = env('BENCH_WORKER_POOL', 8);
  const proxy = await startWireProxy({ targetHost: admin.hostname, targetPort: Number(admin.port), rttMs: RTT });
  const viaProxy = new URL(admin);
  viaProxy.port = String(proxy.port);
  process.env.TEST_DATABASE_URL = viaProxy.toString();
  const { attach, call, token, idemKey: baseIdem } = await import('../test/helpers');
  const idemKey = (prefix: string) => baseIdem(`${prefix}-${process.pid}`);
  const { connect } = await import('@ka/db');
  const { createApp } = await import('../src/app');
  const h = await attach(DB_NAME, { start: Date.now(), overrides: { now: () => Date.now() } });
  const apiUrl = new URL(viaProxy);
  apiUrl.pathname = `/ka_test_${DB_NAME}`;
  apiUrl.username = 'quizman_api';
  apiUrl.password = 'quizman_api_test';
  const pool = connect({ url: apiUrl.toString(), max: share });
  const hh = { ...h, app: createApp({ ...h.deps, sql: pool }) };
  const topicIds = (
    await h.admin<{ topic_id: string }[]>`SELECT DISTINCT topic_id::text FROM content.release_topics`
  ).map((r) => r.topic_id);

  let ops = new Map<string, { ms: number[]; status: Map<number, number> }>();
  let questions = 0;
  let runsStarted = 0;
  let quoteRejects: Record<string, number> = {};
  let runsSettled = 0;
  let runsFailed = 0;
  let stop = false;
  let measuring = false;
  let players: Promise<void>[] = [];
  let cpu0 = process.cpuUsage();
  const loop = monitorEventLoopDelay({ resolution: 2 });
  const rec = (op: string, ms: number, status: number) => {
    const o = ops.get(op) ?? { ms: [], status: new Map<number, number>() };
    o.ms.push(ms);
    o.status.set(status, (o.status.get(status) ?? 0) + 1);
    ops.set(op, o);
  };
  const timed = async (op: string, fn: () => Promise<{ status: number }>) => {
    const t = performance.now();
    let status = 0;
    try {
      status = (await fn()).status;
    } catch {
      status = -1;
    }
    if (measuring) rec(op, performance.now() - t, status);
    return status;
  };

  async function player() {
    // each worker process has its own helpers counter, so ids must not come from it
    const u = randomUUID();
    const tok = await token(hh as never, u, { expInS: 3600 });
    await call(hh as never, 'GET', '/v1/me', { token: tok });
    while (!stop) {
      const roll = rand();
      const body =
        roll < 0.7
          ? { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' }
          : roll < 0.85
            ? { mode: 'CLASSIC', answerMode: 'TEXT_ENTRY' }
            : {
                mode: 'TOPIC',
                answerMode: 'MULTIPLE_CHOICE',
                topicId: topicIds[Math.floor(rand() * topicIds.length)],
                difficulty: 'NORMAL',
              };
      let quoteId = '';
      const qs = await timed('entryQuote', async () => {
        const r = await call(hh as never, 'POST', '/v1/solo/entry-quotes', { token: tok, body });
        quoteId = r.body?.data?.quoteId ?? '';
        if (measuring && r.status !== 201) {
          const k = `${r.status}:${r.body?.error?.code ?? '?'}`;
          quoteRejects[k] = (quoteRejects[k] ?? 0) + 1;
        }
        return r;
      });
      if (qs !== 201) {
        await sleep(5000);
        continue;
      }
      let run: { runId: string; revision: number; state: string } | null = null;
      await timed(`createRun:${body.mode}`, async () => {
        const r = await call(hh as never, 'POST', '/v1/solo/runs', {
          token: tok,
          body: { quoteId },
          idem: idemKey('c'),
        });
        run = r.body?.data?.run ?? null;
        return r;
      });
      if (!run) {
        await sleep(5000);
        continue;
      }
      if (measuring) runsStarted++;
      let r = run as { runId: string; revision: number; state: string };
      let ok = true;
      for (let i = 0; i < 40 && !stop; i++) {
        let opened: { question?: Record<string, string>; run: typeof r } | null = null;
        const so = await timed(`openNext:${body.answerMode}`, async () => {
          const x = await call(hh as never, 'POST', `/v1/solo/runs/${r.runId}/next`, {
            token: tok,
            body: { expectedRevision: r.revision },
          });
          opened = x.body?.data ?? null;
          return x;
        });
        if (so !== 200 || !opened) {
          ok = false;
          break;
        }
        const o = opened as { question?: Record<string, string>; run: typeof r };
        if (!o.question) break;
        const q = o.question;
        await sleep(between(THINK_MIN_MS, THINK_MAX_MS));
        if (stop) break;
        const code = /測試題 (\d+)/.exec(q.promptText ?? '')?.[1];
        // players answer right most of the time, so runs last several questions
        const right = rand() < 0.8;
        const sub =
          q.answerMode === 'MULTIPLE_CHOICE'
            ? { answerMode: 'MULTIPLE_CHOICE', optionId: right ? 'a' : 'b' }
            : { answerMode: 'TEXT_ENTRY', action: 'SUBMIT', answerText: right ? `代號${code}` : '不知道' };
        let next: typeof r | null = null;
        const sa = await timed(`submitAnswer:${body.answerMode}`, async () => {
          const x = await call(hh as never, 'POST', `/v1/solo/runs/${r.runId}/answers`, {
            token: tok,
            body: {
              questionId: q.questionId,
              variantId: q.variantId,
              requestId: idemKey('a'),
              expectedRevision: o.run.revision,
              ...sub,
            },
          });
          next = x.body?.data?.run ?? null;
          return x;
        });
        if (sa !== 200 || !next) {
          ok = false;
          break;
        }
        if (measuring) questions++;
        r = next;
        if (r.state === 'FINISHED') break;
        await sleep(REVEAL_MS);
      }
      if (!stop && r.state !== 'FINISHED' && ok) {
        await timed('finish', () =>
          call(hh as never, 'POST', `/v1/solo/runs/${r.runId}/finish`, {
            token: tok,
            body: { expectedRevision: r.revision },
            idem: idemKey('f'),
          }),
        );
      }
      if (measuring) {
        if (ok) runsSettled++;
        else runsFailed++;
      }
      if (rand() < 0.3 && !stop) {
        await timed('leaderboardPage', () =>
          call(hh as never, 'GET', '/v1/leaderboards/classic?answerMode=MULTIPLE_CHOICE'),
        );
        await timed('myRank', () =>
          call(hh as never, 'GET', '/v1/me/leaderboard-rank?board=classic&answerMode=MULTIPLE_CHOICE', {
            token: tok,
          }),
        );
      }
      await sleep(between(1000, 3000));
    }
  }

  const send = (m: unknown) => process.send!(m);
  process.on('message', async (m: Msg) => {
    if (m.type === 'level') {
      ops = new Map();
      questions = runsStarted = runsSettled = runsFailed = 0;
      quoteRejects = {};
      stop = false;
      players = [];
      for (let i = 0; i < m.ccu; i++) {
        players.push(player().catch(() => undefined));
        await sleep((RAMP_S * 1000) / Math.max(1, m.ccu));
      }
      send({ type: 'ramped' });
    } else if (m.type === 'measure') {
      proxy.reset();
      loop.reset();
      loop.enable();
      cpu0 = process.cpuUsage();
      measuring = true;
    } else if (m.type === 'stop') {
      measuring = false;
      loop.disable();
      const cpu = process.cpuUsage(cpu0);
      const wire = proxy.snapshot();
      stop = true;
      await Promise.all(players);
      const stats: Stats = {
        ops: Object.fromEntries(
          [...ops].map(([k, o]) => [
            k,
            { ms: o.ms, status: Object.fromEntries([...o.status].map(([c, n]) => [String(c), n])) },
          ]),
        ),
        questions,
        runsStarted,
        quoteRejects,
        runsSettled,
        runsFailed,
        wire: { ...wire, log: [] },
        cpuS: (cpu.user + cpu.system) / 1e6,
        loopP99Ms: loop.percentile(99) / 1e6,
      };
      send({ type: 'stats', stats });
    } else if (m.type === 'quit') {
      await pool.end();
      await h.close();
      await proxy.close();
      process.exit(0);
    }
  });
  send({ type: 'ready' });
}

// ---------------------------------------------------------------- parent: database, workers, DB-side sampling
async function parent() {
  process.env.TEST_DATABASE_URL = admin.toString();
  const { setup, publishSynthetic } = await import('../test/helpers');
  const h = await setup(DB_NAME, { start: Date.now(), overrides: { now: () => Date.now() } });
  await publishSynthetic(h, { releaseId: 'r-load-1', seq: 1, topics: 8, perTier: 60 });
  await h.admin.unsafe(`
    CREATE TEMP TABLE qs AS SELECT row_number() OVER () AS n, question_id, fact_family_id, difficulty, answer_mode
    FROM content.release_variants WHERE release_id = 'r-load-1';
    INSERT INTO game.question_exposures (user_id, context_id, question_index, question_id, fact_family_id, topic_id, answer_mode, difficulty, exposed_at)
    SELECT ('00000000-0000-4000-9000-' || lpad(to_hex(1 + (g % 20000)), 12, '0'))::uuid,
           md5('ctx' || (g / 20))::uuid, g % 20, q.question_id, q.fact_family_id, NULL, q.answer_mode, q.difficulty,
           now() - make_interval(secs => (g % 7776000))
    FROM generate_series(1, ${EXPOSURES}) g JOIN qs q ON q.n = 1 + (g % (SELECT count(*) FROM qs));
    ANALYZE;`);
  if (LOGGED_LIMITS) await h.admin.unsafe('ALTER TABLE ops.rate_limits_ephemeral SET LOGGED');
  const walLsn = async () => (await h.admin<{ l: string }[]>`SELECT pg_current_wal_lsn()::text AS l`)[0]!.l;
  const walSince = async (from: string) =>
    Number(
      (await h.admin<{ b: string }[]>`SELECT pg_wal_lsn_diff(pg_current_wal_lsn(), ${from}::pg_lsn)::text AS b`)[0]!.b,
    );

  const shares = Array.from({ length: PROCS }, (_, i) => Math.floor(POOL / PROCS) + (i < POOL % PROCS ? 1 : 0));
  const children: ChildProcess[] = shares.map((share) =>
    fork(process.argv[1]!, [], {
      env: { ...process.env, BENCH_ROLE: 'worker', BENCH_WORKER_POOL: String(share) },
      execArgv: process.execArgv,
    }),
  );
  const next = (c: ChildProcess, type: string) =>
    new Promise<Record<string, unknown>>((resolve) => {
      const on = (m: { type: string }) => {
        if (m.type === type) {
          c.off('message', on);
          resolve(m);
        }
      };
      c.on('message', on);
    });
  await Promise.all(children.map((c) => next(c, 'ready')));

  const results: unknown[] = [];
  for (const ccu of LEVELS) {
    const per = children.map((_, i) => Math.floor(ccu / PROCS) + (i < ccu % PROCS ? 1 : 0));
    const sizeBefore = Number(
      (await h.admin<{ s: string }[]>`SELECT pg_database_size(current_database())::text AS s`)[0]!.s,
    );
    const ramped = children.map((c) => next(c, 'ramped'));
    children.forEach((c, i) => c.send({ type: 'level', ccu: per[i]! } satisfies Msg));
    await Promise.all(ramped);
    children.forEach((c) => c.send({ type: 'measure' } satisfies Msg));
    const t0 = performance.now();
    const pg0 = postgresCpuSeconds();
    const wal0 = await walLsn();
    const conn: { total: number; active: number; idleInTx: number; longestTxMs: number; lockWaits: number }[] = [];
    const sampler = setInterval(() => {
      void h.admin<{ total: number; active: number; idle_in_tx: number; longest: number | null; lock_waits: number }[]>`
        SELECT count(*)::int AS total, count(*) FILTER (WHERE state = 'active')::int AS active,
               count(*) FILTER (WHERE state LIKE 'idle in transaction%')::int AS idle_in_tx,
               (extract(epoch FROM max(now() - xact_start)) * 1000)::int AS longest,
               count(*) FILTER (WHERE wait_event_type = 'Lock')::int AS lock_waits
        FROM pg_stat_activity WHERE datname = current_database() AND usename = 'quizman_api'`
        .then(([s]) => {
          conn.push({
            total: s!.total,
            active: s!.active,
            idleInTx: s!.idle_in_tx,
            longestTxMs: s!.longest ?? 0,
            lockWaits: s!.lock_waits,
          });
        })
        .catch(() => undefined);
    }, 1000);
    await sleep(STEADY_S * 1000);
    const statsP = children.map((c) => next(c, 'stats'));
    children.forEach((c) => c.send({ type: 'stop' } satisfies Msg));
    const elapsedS = (performance.now() - t0) / 1000;
    // Process exits invalidate aggregate subtraction. Match PID and start time to avoid PID reuse.
    const pg1 = postgresCpuSeconds();
    const complete = pg0.size > 0 && [...pg0.keys()].every((id) => pg1.has(id));
    const pgCpuS = complete ? [...pg1].reduce((sum, [id, cpu]) => sum + cpu - (pg0.get(id) ?? 0), 0) : null;
    // WAL is cluster-wide: run nothing else against this PostgreSQL during a measurement
    const walBytes = await walSince(wal0);
    clearInterval(sampler);
    const stats = (await Promise.all(statsP)).map((m) => m.stats as Stats);
    const sizeAfter = Number(
      (await h.admin<{ s: string }[]>`SELECT pg_database_size(current_database())::text AS s`)[0]!.s,
    );

    const pct = (xs: number[], p: number) => {
      const a = [...xs].sort((x, y) => x - y);
      return a.length ? +a[Math.min(a.length - 1, Math.floor((p / 100) * a.length))]!.toFixed(1) : null;
    };
    const merged = new Map<string, { ms: number[]; status: Record<string, number> }>();
    for (const s of stats)
      for (const [op, o] of Object.entries(s.ops)) {
        const m = merged.get(op) ?? { ms: [], status: {} };
        m.ms.push(...o.ms);
        for (const [c, n] of Object.entries(o.status)) m.status[c] = (m.status[c] ?? 0) + n;
        merged.set(op, m);
      }
    let total = 0;
    let errors5xx = 0;
    let rejected4xx = 0;
    let failed = 0;
    const table = [...merged].map(([op, o]) => {
      for (const [code, n] of Object.entries(o.status)) {
        total += n;
        if (Number(code) >= 500) errors5xx += n;
        else if (Number(code) >= 400) rejected4xx += n;
        else if (Number(code) < 0) failed += n;
      }
      return { op, n: o.ms.length, p50: pct(o.ms, 50), p95: pct(o.ms, 95), p99: pct(o.ms, 99), status: o.status };
    });
    const sum = (f: (s: Stats) => number) => stats.reduce((a, s) => a + f(s), 0);
    const questions = sum((s) => s.questions);
    const all = [...merged.values()].flatMap((o) => o.ms);
    const result = {
      ccu,
      steadySeconds: +elapsedS.toFixed(1),
      requests: total,
      requestsPerSecond: +(total / elapsedS).toFixed(1),
      questionsAnswered: questions,
      questionsPerSecond: +(questions / elapsedS).toFixed(1),
      allRequestsMs: { p50: pct(all, 50), p95: pct(all, 95), p99: pct(all, 99) },
      errorRate: total ? +((errors5xx + failed) / total).toFixed(4) : 0,
      errors5xx,
      networkFailures: failed,
      rejected4xx,
      runsStarted: sum((s) => s.runsStarted),
      quoteRejects: stats.reduce<Record<string, number>>((a, s) => {
        for (const [k, n] of Object.entries(s.quoteRejects)) a[k] = (a[k] ?? 0) + n;
        return a;
      }, {}),
      runsSettled: sum((s) => s.runsSettled),
      runsFailed: sum((s) => s.runsFailed),
      sqlStatementsPerSecond: +(sum((s) => s.wire.statements) / elapsedS).toFixed(1),
      sqlStatementsPerQuestion: questions ? +(sum((s) => s.wire.statements) / questions).toFixed(1) : null,
      dbEgressKBPerSecond: +(sum((s) => s.wire.bytesFromServer) / 1024 / elapsedS).toFixed(1),
      dbEgressKBPerQuestion: questions ? +(sum((s) => s.wire.bytesFromServer) / 1024 / questions).toFixed(2) : null,
      connections: {
        poolMax: POOL,
        maxSeen: Math.max(0, ...conn.map((c) => c.total)),
        maxActive: Math.max(0, ...conn.map((c) => c.active)),
        maxIdleInTransaction: Math.max(0, ...conn.map((c) => c.idleInTx)),
        maxWaitingOnLocks: Math.max(0, ...conn.map((c) => c.lockWaits)),
        longestOpenTransactionMs: Math.max(0, ...conn.map((c) => c.longestTxMs)),
      },
      walKBPerSecond: +(walBytes / 1024 / elapsedS).toFixed(1),
      walBytesPerQuestion: questions ? Math.round(walBytes / questions) : null,
      databaseGrowthKB: Math.round((sizeAfter - sizeBefore) / 1024),
      databaseGrowthBytesPerQuestion: questions ? Math.round((sizeAfter - sizeBefore) / questions) : null,
      // cores busy on average in the steady window; the API and the load generator share each worker's thread
      apiProcessCores: stats.map((s) => +(s.cpuS / elapsedS).toFixed(2)),
      postgresCores: pgCpuS === null ? null : +(pgCpuS / elapsedS).toFixed(2),
      postgresCpuMsPerQuestion: questions && pgCpuS !== null ? +((pgCpuS * 1000) / questions).toFixed(2) : null,
      apiEventLoopDelayP99Ms: stats.map((s) => +s.loopP99Ms.toFixed(1)),
      ops: table,
    };
    results.push(result);
    console.error(
      `ccu ${ccu}: ${result.requestsPerSecond} req/s, ${result.questionsPerSecond} q/s, p95 ${result.allRequestsMs.p95} ms, p99 ${result.allRequestsMs.p99} ms, errors ${result.errorRate}, api cores ${result.apiProcessCores.join('/')}, pg cores ${result.postgresCores}`,
    );
    await sleep(3000);
  }
  console.log(
    JSON.stringify(
      {
        environment:
          'LOCAL SIMULATION: local PostgreSQL 16 on the same machine as the API, API app in Node worker processes (not Workers, not Hyperdrive, not Supabase); all workers together hold at most poolMax connections, standing in for the Hyperdrive origin limit',
        machine: { cpus: cpus().length, model: cpus()[0]?.model, node: process.version },
        poolMax: POOL,
        apiProcesses: PROCS,
        floodLimitTable: LOGGED_LIMITS ? 'logged (pre-0028 behaviour)' : 'UNLOGGED (migration 0028)',
        rttMs: RTT,
        pacing: {
          thinkMs: [THINK_MIN_MS, THINK_MAX_MS],
          revealMs: REVEAL_MS,
          rampSeconds: RAMP_S,
          steadySeconds: STEADY_S,
        },
        backgroundExposures: EXPOSURES,
        levels: results,
      },
      null,
      2,
    ),
  );
  children.forEach((c) => c.send({ type: 'quit' } satisfies Msg));
  await h.close();
}

(process.env.BENCH_ROLE === 'worker' ? worker() : parent()).catch((e) => {
  console.error(e);
  process.exit(1);
});
