/**
 * Usage: pnpm simulate [--matches 20000] [--seed 20261209] [--out ../../reports/simulation.md]
 * Produces a reproducible markdown report. Numbers are MODEL outputs, not player data.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { mcVariants, rttGap, simulatePvp, simulateWinRate, textVariants } from './pvp-sim';
import { ARCHETYPES, simulateEconomy } from './economy-sim';

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2)
  args.set(process.argv[i]!.replace(/^--/, ''), process.argv[i + 1] ?? '');
const matches = Number(args.get('matches') ?? 20_000);
const seed = Number(args.get('seed') ?? 20261209);
const out = args.get('out');

const pct = (x: number) => (Number.isNaN(x) ? 'n/a' : `${(x * 100).toFixed(2)}%`);
const lines: string[] = [];
const w = (s = '') => lines.push(s);

w(`# Knowledge Arena — balance simulation report`);
w();
w(
  `Seed ${seed}, ${matches} matches per cell. Model: independent Bernoulli answers adjusted by difficulty mix 40/45/15,`,
);
w(`log-normal think time, additive one-way RTT. **Not player data; does not prove fairness or retention.**`);
w();
const equal = { accuracy: 0.72, meanResponseMs: 5500, rttMs: 50 };
const strong = { accuracy: 0.85, meanResponseMs: 5000, rttMs: 50 };
const fastSloppy = { accuracy: 0.6, meanResponseMs: 2500, rttMs: 50 };
const slowAccurate = { accuracy: 0.85, meanResponseMs: 9000, rttMs: 50 };

for (const [title, variants, scale] of [
  ['Multiple choice (15s)', mcVariants(), 1],
  ['Text entry (20s)', textVariants(), 1.6],
] as const) {
  w(`## ${title}`);
  w();
  w('| Variant | Pairing | Tie | More-correct wins | Fewer-correct wins | Q8 leader loses | Mean |Δ| | Max |');
  w('|---|---|---|---|---|---|---|---|');
  for (const v of variants) {
    for (const [pname, a, b] of [
      ['equal 72%', equal, equal],
      ['85% vs 72%', strong, equal],
      ['fast-sloppy vs slow-accurate', fastSloppy, slowAccurate],
    ] as const) {
      const sa = { ...a, meanResponseMs: a.meanResponseMs * scale };
      const sb = { ...b, meanResponseMs: b.meanResponseMs * scale };
      const r = simulatePvp(v, sa, sb, matches, `${seed}-${v.name}-${pname}`);
      w(
        `| ${v.name} | ${pname} | ${pct(r.tieRate)} | ${pct(r.moreCorrectWinRate)} | ${pct(r.fewerCorrectWinRate)} | ${pct(r.comebackAfterQ8Rate)} | ${r.meanAbsScoreDiff.toFixed(0)} | ${r.maxScore} |`,
      );
    }
  }
  w();
  w('RTT fairness (same skill, one-way RTT A vs B; gate: |gap| ≤ 5 pp):');
  w();
  w('| Variant | RTT A | RTT B | Win A | Win B | Draw | Gap (pp) |');
  w('|---|---|---|---|---|---|---|');
  for (const v of variants) {
    for (const rtt of [100, 300, 400, 600]) {
      const g = rttGap(
        v,
        { accuracy: equal.accuracy, meanResponseMs: equal.meanResponseMs * scale },
        0,
        rtt,
        matches,
        `${seed}-rtt-${v.name}-${rtt}`,
      );
      w(`| ${v.name} | 0 | ${rtt} | ${pct(g.winA)} | ${pct(g.winB)} | ${pct(g.draw)} | ${g.gapPct.toFixed(2)} |`);
    }
  }
  w();
}

w('## Strength sensitivity (MC full rules)');
w();
w('| A accuracy | B accuracy | Win A | Win B | Draw |');
w('|---|---|---|---|---|');
const full = mcVariants()[3]!;
for (const [aa, bb] of [
  [0.72, 0.72],
  [0.78, 0.72],
  [0.85, 0.72],
  [0.95, 0.6],
]) {
  const r = simulateWinRate(
    full,
    { ...equal, accuracy: aa! },
    { ...equal, accuracy: bb! },
    matches,
    `${seed}-str-${aa}-${bb}`,
  );
  w(`| ${aa} | ${bb} | ${pct(r.winA)} | ${pct(r.winB)} | ${pct(r.draw)} |`);
}
w();

w('## Economy (30 / 90 days, classic MC only, no revives, no IAP)');
w();
w(
  '| Archetype | Days | Runs | Blocked by 靈感 | Checkpoint coins | Ranked coins | Coins→credits | Credits bought | End coins | Coins/day | Levels/run |',
);
w('|---|---|---|---|---|---|---|---|---|---|---|');
for (const a of ARCHETYPES) {
  for (const days of [30, 90]) {
    const r = simulateEconomy(a, days, `${seed}-eco-${a.name}-${days}`);
    w(
      `| ${r.archetype} | ${days} | ${r.runs} | ${r.blockedByCredit} | ${r.coinsEarnedCheckpoint} | ${r.coinsEarnedRanked} | ${r.coinsSpentOnCredits} | ${r.creditsBought} | ${r.endCoins} | ${r.avgCoinsPerDay.toFixed(1)} | ${r.avgLevelsPerRun.toFixed(2)} |`,
    );
  }
}
w();
w('Gates (plan §03.2, proposals pending Owner approval): MC same-skill tie < 5%; more-correct player wins ≥ 90% of');
w(
  'non-tied matches with different correct counts; same-skill RTT gap ≤ 5 pp. Failing cells → reduce Climax/Combo via ADR.',
);

const text = lines.join('\n') + '\n';
if (out) {
  const p = resolve(process.cwd(), out);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text, 'utf8');
  console.log(`wrote ${p}`);
} else {
  console.log(text);
}
