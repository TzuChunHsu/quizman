/**
 * LOCAL MEASUREMENT TOOL ONLY. Seeds synthetic players into a throwaway local database and times a deep classic rank
 * lookup (services/leaderboards.ts) with no rank snapshot (the exact live count every request paid before migration
 * 0028) and with a fresh snapshot, plus the cost of one snapshot rebuild. Never point it at a shared or hosted database.
 *
 *   BENCH_PLAYERS=1000000 pnpm --filter @ka/api bench:ranks
 */
import { classicBoard, classicRank, rebuildRankSnapshots } from '../src/services/leaderboards';
import { setup } from '../test/helpers';

const N = Number(process.env.BENCH_PLAYERS ?? 100_000);
const GUEST_SHARE = Number(process.env.BENCH_GUEST_SHARE ?? 0.3);
const board = { answerMode: 'MULTIPLE_CHOICE' as const, ruleset: 'bench', kind: 'ANY' as const };

const uidSql = (g: string) => `('00000000-0000-4000-8000-' || lpad(${g}::text, 12, '0'))::uuid`;

async function time<T>(fn: () => Promise<T>, reps = 7) {
  const ms: number[] = [];
  for (let i = 0; i < reps; i++) {
    const t = performance.now();
    await fn();
    ms.push(performance.now() - t);
  }
  ms.sort((a, b) => a - b);
  return Math.round(ms[Math.floor(ms.length / 2)]! * 10) / 10;
}

async function main() {
  const h = await setup(`bench_ranks_${N}`);
  const t0 = performance.now();
  await h.admin.unsafe(`
    INSERT INTO game.profiles (user_id, nickname, public_alias, is_guest, banned_until)
    SELECT ${uidSql('g')}, 'p' || g, 'a' || g, random() < ${GUEST_SHARE},
           CASE WHEN g % 500 = 0 THEN now() + interval '7 days' END
    FROM generate_series(1, ${N}) g`);
  await h.admin.unsafe(`
    INSERT INTO game.personal_bests (user_id, mode, answer_mode, ruleset, kind, score, levels, revives, run_id, achieved_at)
    SELECT ${uidSql('g')}, 'CLASSIC', 'MULTIPLE_CHOICE', 'bench', 'ANY', (floor(random() * 300) * 100)::bigint, 3, 0,
           gen_random_uuid(), now() - random() * interval '30 days'
    FROM generate_series(1, ${N}) g`);
  await h.admin.unsafe('VACUUM ANALYZE game.profiles, game.personal_bests');
  const seedSeconds = Math.round((performance.now() - t0) / 100) / 10;

  const pick = async (offset: number) =>
    (
      await h.admin.unsafe<{ user_id: string }[]>(
        `SELECT b.user_id FROM game.personal_bests b JOIN game.profiles p USING (user_id)
         WHERE NOT p.is_guest AND p.banned_until IS NULL AND b.ruleset = 'bench'
         ORDER BY b.score DESC, b.achieved_at ASC, b.user_id DESC LIMIT 1 OFFSET ${offset}`,
      )
    )[0]!.user_id;
  const eligible = Number(
    (
      await h.admin.unsafe<{ n: string }[]>(
        `SELECT count(*) AS n FROM game.personal_bests b JOIN game.profiles p USING (user_id)
         WHERE NOT p.is_guest AND p.banned_until IS NULL AND b.ruleset = 'bench'`,
      )
    )[0]!.n,
  );
  const players = {
    rank500: await pick(499),
    rank1500: await pick(1499),
    middle: await pick(Math.floor(eligible / 2)),
    bottom: await pick(eligible - 10),
  };
  const now = Date.now();
  const all = async () => {
    const out: Record<string, number> = {};
    for (const [k, id] of Object.entries(players)) out[k] = await time(() => classicRank(h.api, board, id, { now }));
    return out;
  };
  const ranks = async () => {
    const out: Record<string, unknown> = {};
    for (const [k, id] of Object.entries(players)) {
      const r = await classicRank(h.api, board, id, { now });
      out[k] = { rank: r?.rank, realtime: r?.rankRealtime };
    }
    return out;
  };

  const exactRanks = await ranks();
  const noSnapshot = await all();

  const r0 = performance.now();
  const rebuild = await rebuildRankSnapshots(h.api, now);
  const rebuildMs = Math.round(performance.now() - r0);
  const withSnapshot = await all();
  const snapshotRanks = await ranks();
  const [sizes] = await h.admin<{ samples: string; bytes: string }[]>`
    SELECT (SELECT count(*) FROM game.leaderboard_rank_samples)::text AS samples,
           (pg_total_relation_size('game.leaderboard_rank_samples') + pg_total_relation_size('game.leaderboard_rank_snapshots'))::text AS bytes`;
  console.log(
    JSON.stringify(
      {
        environment: 'LOCAL MEASUREMENT: local PostgreSQL 16, same machine, no network delay, median of 7 runs (ms)',
        players: N,
        eligiblePlayers: eligible,
        seedSeconds,
        boardKey: classicBoard(h.api, board).key,
        noSnapshotMs: noSnapshot,
        withSnapshotMs: withSnapshot,
        rebuild: { ...rebuild, wallMs: rebuildMs, samples: Number(sizes!.samples), bytes: Number(sizes!.bytes) },
        exactRanks,
        snapshotRanks,
      },
      null,
      2,
    ),
  );
  await h.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
