/**
 * Usage: pnpm --filter @ka/game-engine audit:repetition [--seed 20261217] [--out ../../reports/anti-repetition-audit.md]
 * Reproducible anti-repetition audit of the production selector. MODEL outputs on a synthetic pool, not player data.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { auditRooms, auditSolo, syntheticPool } from './repetition-audit';

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2)
  args.set(process.argv[i]!.replace(/^--/, ''), process.argv[i + 1] ?? '');
const seed = Number(args.get('seed') ?? 20261217);
const out = args.get('out');
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const lines: string[] = [];
const w = (s = '') => lines.push(s);

w('# Anti-repetition audit (model)');
w();
w(`Seed ${seed}. Production selector, synthetic pool. **Not player data.**`);
w();
w('## Solo: 60 consecutive Classic runs of 10 questions (EASY 4, NORMAL 4, HARD 2, at most 2 per category)');
w();
w(
  '| Pool (categories × families per cell) | Layer 3 | In-run repeats | Recent-window picks (upper bound) | First repeat run | Latest possible | Unseen share | Max possible | Fallback runs (long-term / recent) |',
);
w('|---|---|---|---|---|---|---|---|---|');
for (const shape of [
  { categories: 8, familiesPerCell: 15, variantsPerFamily: 2 },
  { categories: 8, familiesPerCell: 40, variantsPerFamily: 2 },
  { categories: 6, familiesPerCell: 4, variantsPerFamily: 1 },
]) {
  const pool = syntheticPool(shape);
  for (const longTerm of [true, false]) {
    const r = auditSolo({
      pool,
      sessions: 60,
      perSession: 10,
      difficultyQuota: { EASY: 4, NORMAL: 4, HARD: 2 },
      maxPerCategory: 2,
      recentWindow: 200,
      longTerm,
      seed,
    });
    w(
      `| ${shape.categories} × ${shape.familiesPerCell} | ${longTerm ? 'on' : 'off'} | ${r.sameSessionExactRepeats + r.sameSessionFamilyRepeats} | ${r.recentWindowViolations} | ${r.firstRepeatSession ?? 'none'} | ${r.latestPossibleFirstRepeatSession} | ${pct(r.unseenShare)} | ${pct(r.maxUnseenShare)} | ${r.fallback.longTermRelaxed} / ${r.fallback.recentRelaxed} |`,
    );
  }
}
w();
w('## Rooms: 200 rooms of 10 questions, each player has seen a share of the pool');
w();
w('| Players | Seen share | Balanced imbalance | Naive imbalance | Balanced unseen | Naive unseen |');
w('|---|---|---|---|---|---|');
const pool = syntheticPool({ categories: 8, familiesPerCell: 15, variantsPerFamily: 2 });
for (const [players, seenShare] of [
  [2, 0.3],
  [4, 0.3],
  [8, 0.3],
  [8, 0.6],
] as const) {
  const r = auditRooms({
    pool,
    players,
    seenShare,
    perRoom: 10,
    difficultyQuota: { EASY: 4, NORMAL: 4, HARD: 2 },
    rooms: 200,
    seed,
  });
  w(
    `| ${players} | ${pct(seenShare)} | ${(r.balancedImbalanceBps / 100).toFixed(2)}% | ${(r.naiveImbalanceBps / 100).toFixed(2)}% | ${pct(r.balancedUnseenShare)} | ${pct(r.naiveUnseenShare)} |`,
  );
}
w();
w(
  'Recent-window picks count picks from the 200-exposure window while that difficulty still had enough families outside',
);
w('it, ignoring the per-category cap, so they over-count on very small pools. Imbalance is the mean of');
w('min(seen, players − seen) / (players / 2) over picks: 0% when everyone or no one has seen the family.');
const text = lines.join('\n') + '\n';
if (out) {
  const path = resolve(process.cwd(), out);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
} else process.stdout.write(text);
