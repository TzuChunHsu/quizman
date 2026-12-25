/**
 * Usage: pnpm simulate:ops [--days 84] [--seed 20261218] [--out ../../reports/operations-economy.md]
 * Reproducible markdown report of the operations-ready economy. Model outputs, not player data.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { meanOperations, OPS_BUDGET, PROFILES } from './operations-economy';

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2)
  args.set(process.argv[i]!.replace(/^--/, ''), process.argv[i + 1] ?? '');
const days = Number(args.get('days') ?? 84);
const seed = args.get('seed') ?? '20261218';
const out = args.get('out');
const rows = PROFILES.map((p) => meanOperations(p, days, seed));
const f = (n: number) => n.toFixed(0);
const lines: string[] = [];
const w = (s = '') => lines.push(s);
w('# QuizMan — operations economy report');
w();
w(
  `Seed ${seed}, the mean of 20 runs of ${days} days, linked-account players, default config and the launch mission pool (catalog-seed.ts).`,
);
w('Model outputs, **not player data**. Regenerate with `pnpm simulate`.');
w();
w('## 柯基幣 per day');
w();
const keys = Object.keys(rows[0]!.sources);
w(`| Profile | Total | ${keys.join(' | ')} |`);
w(`|---|---|${keys.map(() => '---').join('|')}|`);
for (const r of rows)
  w(`| ${r.profile} | **${f(r.coinsPerDay)}** | ${keys.map((k) => f(r.sources[k]!)).join(' | ')} |`);
w();
w('## 汪鑽 per 30 days (free sources only)');
w();
const gk = Object.keys(rows[0]!.gemSources);
w(`| Profile | Total | ${gk.join(' | ')} |`);
w(`|---|---|${gk.map(() => '---').join('|')}|`);
for (const r of rows)
  w(`| ${r.profile} | **${f(r.gemsPer30Days)}** | ${gk.map((k) => f(r.gemSources[k]!)).join(' | ')} |`);
w();
w('## The first two weeks of a new player');
w();
w(
  'A normal player who plays every day, the mean of 40 runs, without the season reward. A common item costs 300 柯基幣.',
);
w();
w('| Day | 柯基幣 so far | 汪鑽 so far |');
w('|---|---|---|');
for (const d of [1, 2, 3, 5, 7, 14]) {
  const r = meanOperations({ ...PROFILES[0]!, activeShare: 1 }, d, `${seed}:new`, 40);
  const coins = (r.coinsPerDay - r.sources['season rewards']!) * d;
  const gems = ((r.gemsPer30Days - r.gemSources['season rewards']!) * d) / 30;
  w(`| ${d} | ${f(coins)} | ${f(gems)} |`);
}
w();
w('## Missions');
w();
w('| Profile | Daily missions done per day | Daily chests | Weekly missions done | Weekly chests |');
w('|---|---|---|---|---|');
for (const r of rows)
  w(
    `| ${r.profile} | ${r.dailyMissionsDone.toFixed(2)} | ${f(r.dailyChestsDone)} of ${days} days | ${f(r.weeklyMissionsDone)} | ${r.weeklyChestsDone.toFixed(1)} of ${f(days / 7)} weeks |`,
  );
w();
const normal = rows.find((r) => r.profile === 'normal')!;
const heavy = rows.find((r) => r.profile === 'heavy')!;
const checks = [
  [
    `normal player ${OPS_BUDGET.normal.min}–${OPS_BUDGET.normal.max} 柯基幣/day`,
    normal.coinsPerDay >= OPS_BUDGET.normal.min && normal.coinsPerDay <= OPS_BUDGET.normal.max,
    f(normal.coinsPerDay),
  ],
  [
    `heavy player ≤ ${OPS_BUDGET.heavy.max} 柯基幣/day`,
    heavy.coinsPerDay <= OPS_BUDGET.heavy.max,
    f(heavy.coinsPerDay),
  ],
  [
    `normal player about ${OPS_BUDGET.freeGemsPer30Days} free 汪鑽/30 days (±30%)`,
    Math.abs(normal.gemsPer30Days - OPS_BUDGET.freeGemsPer30Days) <= OPS_BUDGET.freeGemsPer30Days * 0.3,
    f(normal.gemsPer30Days),
  ],
] as const;
w('## Budget checks');
w();
w('| Check | Result | Value |');
w('|---|---|---|');
for (const [name, okay, value] of checks) w(`| ${name} | ${okay ? 'within' : '**outside**'} | ${value} |`);
w();
const text = `${lines.join('\n')}\n`;
if (out) {
  const p = resolve(process.cwd(), out);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text, 'utf8');
  console.log(`wrote ${p}`);
} else console.log(text);
// --strict turns a budget miss into a failing exit code (the report always shows it)
if (args.has('strict') && checks.some(([, okay]) => !okay)) process.exitCode = 1;
