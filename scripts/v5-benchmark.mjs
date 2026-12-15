/**
 * Reproducible QuizMan V5 Synthetic Performance Benchmark (Part I: I02, I03, I04).
 * Run with: `node --import tsx scripts/v5-benchmark.mjs`
 */
import { performance } from 'node:perf_hooks';
import {
  buildCategoryIndex,
  countMultiplayerExposure,
  createCsState,
  decodeLocalBits,
  encodeExposureIds,
  publicCsDelta,
  publicCsView,
  selectQuestions,
  startCs,
  submitCs,
  tickCs,
} from '../packages/game-engine/src/index.ts';

function rng(seed = 42) {
  let x = seed >>> 0;
  return {
    nextUint32() {
      x = (x * 1664525 + 1013904223) >>> 0;
      return x;
    },
  };
}

console.log('=== 1. Long-Term Exposure Segmented Sparse Bitmap Benchmark ===');
const scenarios = [
  { label: 'New player (0 seen / 1M pool)', seen: 0, pool: 1_000_000 },
  { label: 'Casual (100 seen / 100K pool)', seen: 100, pool: 100_000 },
  { label: 'Regular (1,000 seen / 100K pool)', seen: 1_000, pool: 100_000 },
  { label: 'Veteran (5,000 seen / 100K pool)', seen: 5_000, pool: 100_000 },
  { label: 'Power (20,000 seen / 1M pool)', seen: 20_000, pool: 1_000_000 },
];

for (const sc of scenarios) {
  const r = rng(100 + sc.seen);
  const ids = new Set();
  while (ids.size < sc.seen) ids.add(r.nextUint32() % sc.pool);
  const arr = [...ids];
  const t0 = performance.now();
  const segs = encodeExposureIds(arr);
  const encMs = performance.now() - t0;

  let totalBytes = 0;
  const t1 = performance.now();
  let decodedCount = 0;
  for (const s of segs.values()) {
    totalBytes += s.payload.byteLength;
    decodedCount += decodeLocalBits(s).length;
  }
  const decMs = performance.now() - t1;
  const pgRowBytes = sc.seen * 64; // ~64B/row with tuple header + index overhead
  const savingsPct = pgRowBytes > 0 ? (((pgRowBytes - totalBytes) / pgRowBytes) * 100).toFixed(1) : 'N/A';
  console.log(
    JSON.stringify({
      scenario: sc.label,
      segments: segs.size,
      bitmapBytes: totalBytes,
      pgRowBytesEst: pgRowBytes,
      savingsPct,
      encodeMs: Number(encMs.toFixed(3)),
      decodeMs: Number(decMs.toFixed(3)),
      verifiedBits: decodedCount === sc.seen,
    }),
  );
}

// 8-player multiplayer familiarity merge benchmark over 1,000 candidate exposure IDs
const players8 = Array.from({ length: 8 }, (_, idx) => {
  const r = rng(500 + idx);
  const ids = Array.from({ length: 2000 }, () => r.nextUint32() % 100_000);
  return encodeExposureIds(ids);
});
const candidateIds = Array.from({ length: 1000 }, (_, i) => i * 50);
const tm0 = performance.now();
const mpCounts = countMultiplayerExposure(players8, candidateIds);
const mpMs = performance.now() - tm0;
console.log(
  JSON.stringify({
    benchmark: '8-player familiarity count (1000 candidates)',
    elapsedMs: Number(mpMs.toFixed(3)),
    matched: mpCounts.size,
  }),
);

console.log('\n=== 2. 4-Layer Selection Engine V2 Benchmark (10,000 candidates) ===');
const cats = ['life', 'geography', 'science', 'history_culture', 'entertainment', 'sports', 'technology'];
const diffs = ['EASY', 'NORMAL', 'HARD'];
const candidates = Array.from({ length: 10_000 }, (_, i) => ({
  questionId: `q-${i}`,
  variantId: `v-${i}`,
  factFamilyId: `fam-${i}`,
  difficulty: diffs[i % 3],
  category: cats[i % cats.length],
}));
const recent = new Map(Array.from({ length: 200 }, (_, i) => [`fam-${i}`, 1_700_000_000_000 + i]));
const longTerm = new Set(Array.from({ length: 2000 }, (_, i) => `fam-${200 + i}`));
const ts0 = performance.now();
const sel = selectQuestions({
  candidates,
  count: 10,
  difficultyQuota: { EASY: 4, NORMAL: 4, HARD: 2 },
  maxPerCategory: 2,
  maxConsecutiveSameCategory: 2,
  recentExposure: recent,
  longTermSeenFamilies: longTerm,
  rng: rng(999),
});
const selMs = performance.now() - ts0;
const uniqueQ = new Set(sel.picks.map((p) => p.questionId)).size;
const uniqueF = new Set(sel.picks.map((p) => p.factFamilyId)).size;
console.log(
  JSON.stringify({
    poolSize: candidates.length,
    picks: sel.picks.length,
    sameMatchExactRepeatRate: `${((1 - uniqueQ / sel.picks.length) * 100).toFixed(1)}%`,
    sameMatchFamilyRepeatRate: `${((1 - uniqueF / sel.picks.length) * 100).toFixed(1)}%`,
    unseenCount: sel.unseenCount,
    fallbackReason: sel.fallbackReason,
    elapsedMs: Number(selMs.toFixed(3)),
  }),
);

console.log('\n=== 3. Category Survival V2 Delta vs Full Snapshot Payload Benchmark ===');
const bigAnswers = Array.from({ length: 350 }, (_, i) => ({
  id: `bench.${String(i + 1).padStart(4, '0')}`,
  canonical: `測試答案項目編號${i + 1}`,
}));
const bank = {
  schemaVersion: 1,
  id: 'bench',
  nameZhTW: '基準測試',
  nameEn: 'Bench',
  boundaryZhTW: '測試',
  categoryType: 'OPEN',
  difficulty: 'EASY',
  ageRating: 'ALL',
  coverAssetId: null,
  iconAssetId: null,
  profile: 'default-v1',
  closedSet: null,
  volatile: false,
  sources: [{ text: 'bench' }],
  license: 'CC0',
  origin: 'HUMAN',
  isTestData: false,
  review: { status: 'APPROVED', reviewer: 'qa', reviewedAt: '2026-12-01T00:00:00Z' },
  publishStatus: 'PUBLISHED',
  enabled: true,
  version: 1,
  answers: bigAnswers,
  confusables: [],
  banned: [],
};
const idx = buildCategoryIndex(bank);
let cs = tickCs(
  startCs(
    createCsState({
      categoryId: 'bench',
      outcome: 'LAST_SURVIVOR',
      maxPlayers: 4,
      turnSeconds: 15,
      allowSpectators: false,
      validationMode: 'SYSTEM_CONSENSUS',
    }),
    ['p1', 'p2', 'p3', 'p4'],
    idx,
    0,
    rng(7),
  ).state,
  3000,
).state;

let now = 4000;
for (let turn = 1; turn <= 300; turn++) {
  const actor = cs.order[cs.turnIndex];
  const step = submitCs(cs, actor, bigAnswers[turn - 1].canonical, idx, now);
  cs = step.state;
  now += 1000;
  if ([10, 50, 150, 300].includes(turn)) {
    const fullBytes = Buffer.byteLength(JSON.stringify(publicCsView(cs)), 'utf8');
    const deltaBytes = Buffer.byteLength(JSON.stringify(publicCsDelta(cs, step.events)), 'utf8');
    console.log(
      JSON.stringify({
        turn,
        fullSnapshotBytes: fullBytes,
        deltaEventBytes: deltaBytes,
        reductionPct: Number((((fullBytes - deltaBytes) / fullBytes) * 100).toFixed(1)),
      }),
    );
  }
}
