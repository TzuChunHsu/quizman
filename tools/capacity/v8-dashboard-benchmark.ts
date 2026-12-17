/**
 * Times the V8 economy fold and the dashboard figures on the scratch fixture from v8-dashboard-benchmark.sql.
 * Runs as the runtime role ka_api (RLS forced), as the API does. Results go in v8-dashboard-notes.md.
 *
 *   BENCH_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:54329/bench_v8 \
 *     node --import tsx tools/capacity/v8-dashboard-benchmark.ts
 */
import { postgres } from '../../packages/db/src/index';
import { dashboardFigures, economySeries, runEconomyFoldJob } from '../../services/api/src/services/dashboards';

const url = process.env.BENCH_DATABASE_URL;
if (!url || !/\/bench[^/]*$/.test(url))
  throw new Error('BENCH_DATABASE_URL must name a scratch database called bench*');
const sql = postgres(url, { max: 1, prepare: false, connection: { options: '-c role=ka_api' }, onnotice: () => {} });
const ms = (t: number) => Math.round(performance.now() - t);

const [{ role }] = await sql<{ role: string }[]>`SELECT current_user AS role`;
const now = Date.now();
const runs: { ledger: number; credits: number; ms: number }[] = [];
for (;;) {
  const t = performance.now();
  const r = await runEconomyFoldJob(sql, now);
  if (!r.applied) throw new Error('economy_daily is missing: migrate the scratch database to 0054');
  runs.push({ ledger: r.ledger, credits: r.credits, ms: ms(t) });
  if (r.ledger === 0 && r.credits === 0) break;
}
const folded = runs.reduce((a, r) => a + r.ledger, 0);
const busy = runs.filter((r) => r.ledger > 0);
let t = performance.now();
const series = await economySeries(sql, now);
const seriesMs = ms(t);
const figureMs: number[] = [];
for (let i = 0; i < 3; i++) {
  t = performance.now();
  await dashboardFigures(sql, now, 'SINGLE_OWNER');
  figureMs.push(ms(t));
}
console.log(
  JSON.stringify(
    {
      role,
      foldRuns: runs.length,
      ledgerRowsFolded: folded,
      slowestFoldRunMs: Math.max(...busy.map((r) => r.ms)),
      catchUpRunMs: runs.at(-1)?.ms,
      economySeriesRows: series.length,
      economySeriesMs: seriesMs,
      dashboardFiguresMs: figureMs,
    },
    null,
    2,
  ),
);
await sql.end();
