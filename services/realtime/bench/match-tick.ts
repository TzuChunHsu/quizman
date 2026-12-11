/** LOCAL MEASUREMENT TOOL ONLY: CPU time of one matchTick for queues of different sizes (pure function, no I/O). */
import { DEFAULT_MATCHMAKING_RULES } from '@ka/game-engine';
import { emptyQueue, enqueue, matchTick } from '../src/matchmaker-core';

const out: Record<string, unknown>[] = [];
for (const n of [50, 100, 500, 1000, 2000, 5000]) {
  for (const spread of ['clustered', 'spread'] as const) {
    let q = emptyQueue('MULTIPLE_CHOICE');
    for (let i = 0; i < n; i++)
      q = enqueue(q, {
        userId: `u${i}`,
        nickname: `u${i}`,
        // clustered: everyone pairs at once; spread: 50-point steps, so almost nobody is compatible at the start
        rating: spread === 'clustered' ? 1000 + (i % 40) : 200 + i * 50,
        seasonId: 's',
        releaseId: 'r',
        lockId: `l${i}`,
        sessionId: `s${i}`,
        joinedAt: i,
      });
    const reps = n >= 2000 ? 3 : 10;
    const ms: number[] = [];
    let pairs = 0;
    for (let r = 0; r < reps; r++) {
      const t = performance.now();
      pairs = matchTick(DEFAULT_MATCHMAKING_RULES, q, n + 1000).pairs.length;
      ms.push(performance.now() - t);
    }
    ms.sort((a, b) => a - b);
    out.push({ queue: n, ratings: spread, pairs, msMedian: Math.round(ms[Math.floor(ms.length / 2)]! * 10) / 10 });
  }
}
console.log(JSON.stringify({ environment: 'local Node 22, one core, pure function', results: out }, null, 2));
