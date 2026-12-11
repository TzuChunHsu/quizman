/**
 * LOCAL MEASUREMENT TOOL ONLY. Seeds synthetic players into a throwaway local database and times the classic and
 * topic leaderboard page and rank queries (services/leaderboards.ts) with the indexes of migration 0027 and with the
 * indexes they replaced. Never point it at a shared or hosted database.
 *
 *   BENCH_PLAYERS=1000000 pnpm --filter @ka/api bench:leaderboard
 */
import { classicPage, classicRank, topicPage, topicRank } from '../src/services/leaderboards';
import { setup } from '../test/helpers';

const N = Number(process.env.BENCH_PLAYERS ?? 100_000);
const GUEST_SHARE = Number(process.env.BENCH_GUEST_SHARE ?? 0.3);
const TOPIC = '11111111-1111-4111-8111-111111111111';
const board = { answerMode: 'MULTIPLE_CHOICE' as const, ruleset: 'bench', kind: 'ANY' as const };
const tboard = { topicId: TOPIC, answerMode: 'MULTIPLE_CHOICE' as const, difficulty: 'NORMAL', ruleset: 'bench' };

const uidSql = (g: string) => `('00000000-0000-4000-8000-' || lpad(${g}::text, 12, '0'))::uuid`;

async function time<T>(fn: () => Promise<T>, reps = 5) {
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
  const h = await setup(`bench_lb_${N}`);
  const t0 = performance.now();
  await h.admin.unsafe(`
    INSERT INTO game.profiles (user_id, nickname, public_alias, is_guest, banned_until)
    SELECT ${uidSql('g')}, 'p' || g, 'a' || g, random() < ${GUEST_SHARE},
           CASE WHEN g % 500 = 0 THEN now() + interval '7 days' END
    FROM generate_series(1, ${N}) g`);
  // scores with heavy ties (classic scores cluster), achieved_at spread over 30 days
  await h.admin.unsafe(`
    INSERT INTO game.personal_bests (user_id, mode, answer_mode, ruleset, kind, score, levels, revives, run_id, achieved_at)
    SELECT ${uidSql('g')}, 'CLASSIC', 'MULTIPLE_CHOICE', 'bench', 'ANY', (floor(random() * 300) * 100)::bigint, 3, 0,
           gen_random_uuid(), now() - random() * interval '30 days'
    FROM generate_series(1, ${N}) g`);
  await h.admin.unsafe(`
    INSERT INTO game.topic_progress (user_id, topic_id, answer_mode, difficulty, ruleset, question_count, best_correct,
                                     updated_at)
    SELECT ${uidSql('g')}, '${TOPIC}', 'MULTIPLE_CHOICE', 'NORMAL', 'bench', 10, floor(random() * 11)::int,
           now() - random() * interval '30 days'
    FROM generate_series(1, ${N}) g`);
  await h.admin.unsafe('VACUUM ANALYZE game.profiles, game.personal_bests, game.topic_progress');
  const seedSeconds = Math.round((performance.now() - t0) / 100) / 10;

  // pick registered players near the top, the middle and the bottom of each board
  const pick = async (sql: string) => (await h.admin.unsafe<{ user_id: string }[]>(sql))[0]!.user_id;
  const order = (col: string, tie: string, t: string, dir: 'DESC' | 'ASC') =>
    `SELECT b.user_id FROM ${t} b JOIN game.profiles p USING (user_id) WHERE NOT p.is_guest AND p.banned_until IS NULL
     ORDER BY b.${col} ${dir}, b.${tie} ${dir === 'DESC' ? 'ASC' : 'DESC'} LIMIT 1 OFFSET `;
  const cTop = await pick(order('score', 'achieved_at', 'game.personal_bests', 'DESC') + '10');
  const cMid = await pick(order('score', 'achieved_at', 'game.personal_bests', 'DESC') + Math.floor(N * 0.35));
  const cLow = await pick(order('score', 'achieved_at', 'game.personal_bests', 'ASC') + '10');
  const tMid = await pick(order('best_correct', 'updated_at', 'game.topic_progress', 'DESC') + Math.floor(N * 0.35));
  const tLow = await pick(order('best_correct', 'updated_at', 'game.topic_progress', 'ASC') + '10');

  const run = async () => ({
    classicPageTop: await time(() => classicPage(h.api, board, 50, 0)),
    classicPageDeep: await time(() => classicPage(h.api, board, 50, Math.min(10_000, N / 2))),
    classicRankTop: await time(() => classicRank(h.api, board, cTop)),
    classicRankMiddle: await time(() => classicRank(h.api, board, cMid)),
    classicRankBottom: await time(() => classicRank(h.api, board, cLow)),
    topicPageTop: await time(() => topicPage(h.api, tboard, 50, 0)),
    topicRankMiddle: await time(() => topicRank(h.api, tboard, tMid)),
    topicRankBottom: await time(() => topicRank(h.api, tboard, tLow)),
  });

  const withNew = await run();
  // the indexes migration 0027 replaced
  await h.admin.unsafe(`
    DROP INDEX game.pb_board_order; DROP INDEX game.topic_board_order;
    CREATE INDEX pb_board ON game.personal_bests (mode, answer_mode, ruleset, kind, score DESC, user_id);
    CREATE INDEX topic_board ON game.topic_progress (topic_id, answer_mode, difficulty, ruleset, best_correct DESC, user_id);
    ANALYZE game.personal_bests, game.topic_progress`);
  const withOld = await run();
  const midRank = (await classicRank(h.api, board, cMid))?.rank;
  const lowRank = (await classicRank(h.api, board, cLow))?.rank;
  console.log(
    JSON.stringify(
      {
        environment: 'local PostgreSQL 16, same machine, no network delay, median of 5 runs (ms)',
        players: N,
        guestShare: GUEST_SHARE,
        seedSeconds,
        ranksMeasured: { classicMiddle: midRank, classicBottom: lowRank },
        before0027: withOld,
        after0027: withNew,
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
