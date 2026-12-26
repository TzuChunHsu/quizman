import { settleRival } from './rival-settlement';
/**
 * Multiplayer settlement inbox (plan §06, §09 DO 結算, T04-05, T05-03/04, T04-08).
 * The DO posts one signed settlement per match_id; this endpoint is idempotent (same hash → same result,
 * different hash → rejected). Elo for both players is updated in ONE transaction with rows locked in user-id order.
 * Consumer of config.rating (Elo K/floor) and rewards caps.
 */
import type { Sql, TxSql } from '@ka/db';
import { outcomeFor, rankScores, ratingChange, type MatchOutcome, type RankedSide } from '@ka/game-engine';
import { ApiError, canonicalJson, dayKey, sha256, type GameConfig, type SettlementReq } from '@ka/shared';
import { completeMatchLocks } from './activity-lock';
import { rankedGrant } from './ranked-track';
import { countPlay } from './club';
import { releaseConfig } from './content';
import { addCounter, readCounter } from './counters';
import { awardMatchCoins, grantXp } from './rewards';

import { credit, ensureWallets } from './wallet';
import { newId } from '../lib/ids';
import { recordStats } from './stats';
import { lockActiveExposureUsers, recordFactExposuresTx, type FactExposureRow } from './exposure-v2';
import { membershipRelease } from './bank-membership';
import { SharedCache } from './shared-cache';

export async function activeSeason(
  sql: Sql | TxSql,
  now: number,
): Promise<{ season_id: string; name: string; starts_at: Date; ends_at: Date } | null> {
  const [s] = await sql<{ season_id: string; name: string; starts_at: Date; ends_at: Date }[]>`
    SELECT season_id, name, starts_at, ends_at FROM game.seasons WHERE status = 'ACTIVE' AND starts_at <= ${new Date(now)} ORDER BY starts_at DESC LIMIT 1`;
  return s ?? null;
}

type Season = NonNullable<Awaited<ReturnType<typeof activeSeason>>>;
const seasonCache = new SharedCache<Season>(60_000, 1);

/**
 * The running season for pages and queue checks: one read a minute for everybody, and never past the season's end. What
 * writes a rating or closes a season asks `activeSeason` inside its own transaction.
 */
export async function currentSeason(sql: Sql | TxSql, now: number): Promise<Season | null> {
  const hit = seasonCache.peek('active', now);
  if (hit && hit.ends_at.getTime() > now) return hit;
  const season = await activeSeason(sql, now);
  if (season) seasonCache.set('active', season, now);
  return season;
}

export async function ensureRating(
  tx: TxSql,
  cfg: GameConfig,
  seasonId: string,
  answerMode: string,
  userId: string,
): Promise<number> {
  await tx`INSERT INTO game.ratings (season_id, answer_mode, user_id, rating) VALUES (${seasonId}, ${answerMode}, ${userId}, ${cfg.rating.initial}) ON CONFLICT DO NOTHING`;
  const [r] = await tx<
    { rating: number }[]
  >`SELECT rating FROM game.ratings WHERE season_id = ${seasonId} AND answer_mode = ${answerMode} AND user_id = ${userId} FOR UPDATE`;
  return r!.rating;
}

/**
 * `matchReleaseId` is null when the match plan is gone (deleted 7 days after settlement): only a replay of the stored
 * settlement can be answered then, and anything else is rejected as an unknown match.
 */
export async function settleMatch(sql: Sql, req: SettlementReq, matchReleaseId: string | null, now: number) {
  const { summaryHash: _ignored, ...rest } = req;
  const payloadHash = await sha256(canonicalJson(rest));
  if (payloadHash !== req.summaryHash) throw new ApiError('VALIDATION_FAILED', 'summary hash mismatch');
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${req.matchId}, 0))`;
    const [prior] = await tx<
      { payload_hash: string; result: unknown }[]
    >`SELECT payload_hash, result FROM ops.settlement_inbox WHERE match_id = ${req.matchId} FOR UPDATE`;
    if (prior) {
      if (prior.payload_hash !== payloadHash)
        throw new ApiError('CONFLICT', 'different settlement for an already settled match');
      return { replayed: true, result: prior.result };
    }
    if (matchReleaseId === null) throw new ApiError('NOT_FOUND', 'unknown match');

    const cfg = await releaseConfig(tx, matchReleaseId);
    const endedAt = Date.parse(req.endedAt);
    if (req.exposedQuestions) {
      const players = [
        ...(await lockActiveExposureUsers(
          tx,
          req.players.filter((p) => p.userId !== req.rival?.userId).map((p) => p.userId),
        )),
      ];
      const counts = players.map((userId) => req.exposedQuestions?.[userId] ?? 0);
      const [plan] = await tx<{ version: string | null }[]>`
        SELECT plan->>'v' AS version FROM game.match_plans WHERE match_id = ${req.matchId}
      `;
      let opened: FactExposureRow[];
      if (plan?.version === '2') {
        // Replace any pre-upgrade plan-time reservations with the signed opening evidence. Use pinned
        // immutable membership, not the currently active bank or client-provided question identifiers.
        await tx`
          DELETE FROM game.question_exposures WHERE user_id = ANY(${players}::uuid[]) AND context_id = ${req.matchId}
        `;
        opened = await tx<FactExposureRow[]>`
          INSERT INTO game.question_exposures
            (user_id, context_id, question_index, question_id, fact_family_id, answer_mode, difficulty, exposed_at)
          SELECT p.user_id, mp.match_id, (q.ordinal - 1)::int, v.question_id, v.fact_family_id,
                 mp.answer_mode, v.difficulty, ${new Date(endedAt)}
          FROM game.match_plans mp
          CROSS JOIN unnest(${players}::uuid[], ${counts}::int[]) AS p(user_id, opened)
          CROSS JOIN LATERAL jsonb_array_elements(mp.plan->'questions') WITH ORDINALITY AS q(choice, ordinal)
          JOIN content.release_variants v ON v.release_id = ${membershipRelease(tx, matchReleaseId)}
            AND v.variant_id = (q.choice->>'variantId')::uuid
          WHERE mp.match_id = ${req.matchId} AND q.ordinal <= p.opened
          ORDER BY p.user_id, q.ordinal
          ON CONFLICT DO NOTHING
          RETURNING user_id, fact_family_id
        `;
      } else {
        // Old stored plans have no compact variant list. If an older room supplies opening evidence,
        // retain only the proven part of its existing reservations.
        await tx`
          DELETE FROM game.question_exposures e WHERE e.user_id = ANY(${players}::uuid[]) AND e.context_id = ${req.matchId}
          AND NOT EXISTS (
            SELECT 1 FROM unnest(${players}::uuid[], ${counts}::int[]) AS p(user_id, opened)
              WHERE p.user_id = e.user_id AND e.question_index < p.opened
          )
        `;
        opened = await tx<FactExposureRow[]>`
          SELECT user_id, fact_family_id FROM game.question_exposures
          WHERE user_id = ANY(${players}::uuid[]) AND context_id = ${req.matchId}`;
      }
      await recordFactExposuresTx(tx, cfg, opened);
    }
    await tx`
      INSERT INTO game.matches (match_id, kind, answer_mode, season_id, ruleset_hash, status, question_count, ended_at, summary_hash)
      VALUES (${req.matchId}, ${req.kind}, ${req.answerMode}, ${req.seasonId}, ${req.rulesetHash}, ${req.status}, ${req.questionCount}, ${new Date(endedAt)}, ${req.summaryHash})`;
    // Ticket issuance takes the activity lock before the rating row. Use the same order during settlement.
    await completeMatchLocks(tx, req.matchId, now);
    const ranked = rankScores(req.players);
    const results: Record<string, unknown>[] = [];

    if (req.rival) results.push(await settleRival(tx, cfg, req, endedAt));
    else if (req.kind === 'RANKED') {
      if (req.players.length !== 2) throw new ApiError('VALIDATION_FAILED', 'ranked needs exactly 2 players');
      const [a, b] = [...req.players].sort((x, y) => (x.userId < y.userId ? -1 : 1)) as [
        SettlementReq['players'][0],
        SettlementReq['players'][0],
      ];
      const completed = req.status === 'COMPLETED';
      if (completed && req.seasonId) {
        const track = cfg.rewards.rankedChests;
        // 勳章 need real play: half of the questions a player saw. A player who stays when the rival walks out has
        // done their part, so they keep their medals and first win (Owner 2026-12-21); the leaver gets nothing.
        const played = (x: SettlementReq['players'][0]) =>
          x.validSubmissions >= Math.max(1, Math.ceil((req.exposedQuestions?.[x.userId] ?? req.questionCount) / 2));
        const earnsMedals = (p: SettlementReq['players'][0], other: SettlementReq['players'][0]) =>
          !p.abandoned && played(p) && (other.abandoned || played(other));
        const registered =
          !!track &&
          (await tx`SELECT user_id FROM game.profiles WHERE user_id IN (${a.userId},${b.userId}) AND NOT is_guest`)
            .length === 2;
        const ra = await ensureRating(tx, cfg, req.seasonId, req.answerMode, a.userId);
        const rb = await ensureRating(tx, cfg, req.seasonId, req.answerMode, b.userId);
        // abandonment: the leaver loses; otherwise totals decide; equal totals = draw (never ms)
        let outA: MatchOutcome;
        if (a.abandoned && !b.abandoned) outA = 'LOSS';
        else if (b.abandoned && !a.abandoned) outA = 'WIN';
        else outA = outcomeFor(a.total, b.total);
        const outB: MatchOutcome = outA === 'WIN' ? 'LOSS' : outA === 'LOSS' ? 'WIN' : 'DRAW';
        // 終結連勝: the opponents' win streaks before this match (kept on the rating row from migration 0031)
        const streakBefore = new Map<string, number>();
        const gamesBefore = new Map<string, number>();
        for (const r of await tx<{ user_id: string; current_win_streak: number; games: number }[]>`
            SELECT user_id, current_win_streak, games FROM game.ratings
            WHERE season_id = ${req.seasonId} AND answer_mode = ${req.answerMode} AND user_id = ANY(${[a.userId, b.userId]}::uuid[])`) {
          streakBefore.set(r.user_id, Number(r.current_win_streak));
          gamesBefore.set(r.user_id, Number(r.games));
        }
        const side = (p: SettlementReq['players'][0], rating: number): RankedSide => ({
          rating,
          games: gamesBefore.get(p.userId) ?? 0,
          streak: streakBefore.get(p.userId) ?? 0,
          total: p.total,
          abandoned: p.abandoned,
          accuracyPct: p.accuracyPct,
          fastPct: p.fastPct,
        });
        const change = (me: RankedSide, rival: RankedSide, out: MatchOutcome) =>
          ratingChange(
            cfg.rating,
            cfg.rating.performance,
            cfg.tiers,
            me,
            rival,
            out,
            cfg.rewards.streakBreaker.minOpponentStreak,
          );
        const changeA = change(side(a, ra), side(b, rb), outA);
        const changeB = change(side(b, rb), side(a, ra), outB);
        for (const [p, out, before, { after, delta, parts }] of [
          [a, outA, ra, changeA],
          [b, outB, rb, changeB],
        ] as const) {
          // The summary (peak, current and best win streak) is kept on the rating row itself (P0-03): a win extends
          // the current streak, a loss or a draw ends it. Elo, the outcome and the counters are unchanged.
          await tx`
            UPDATE game.ratings SET rating = ${after}, games = games + 1,
              wins = wins + ${out === 'WIN' ? 1 : 0}, losses = losses + ${out === 'LOSS' ? 1 : 0}, draws = draws + ${out === 'DRAW' ? 1 : 0},
              peak_rating = greatest(COALESCE(peak_rating, rating), ${before}, ${after}),
                current_win_streak = ${out === 'WIN' ? tx`current_win_streak + 1` : tx`0`},
                best_win_streak = greatest(best_win_streak, ${out === 'WIN' ? tx`current_win_streak + 1` : tx`0`}),
              updated_at = now()
            WHERE season_id = ${req.seasonId} AND answer_mode = ${req.answerMode} AND user_id = ${p.userId}`;

          const other = p === a ? b : a;
          // abandoner gets nothing; the opponent's win reward requires a real exchange (had valid submissions)
          const rewardable = !p.abandoned && (other.validSubmissions > 0 || p.validSubmissions > 0);
          const coins = rewardable
            ? out === 'WIN'
              ? cfg.rewards.rankedWin
              : out === 'DRAW'
                ? cfg.rewards.rankedDraw
                : cfg.rewards.rankedLoss
            : 0;
          const granted = await awardMatchCoins(tx, cfg, {
            userId: p.userId,
            matchId: req.matchId,
            amount: coins,
            counter: 'ranked_coins',
            cap: cfg.rewards.rankedDailyCap,
            endedAt,
          });
          const xpReq = rewardable
            ? out === 'WIN'
              ? cfg.xp.rankedWin
              : out === 'DRAW'
                ? cfg.xp.rankedDraw
                : cfg.xp.rankedLoss
            : 0;
          const xp = await grantXp(tx, cfg, p.userId, xpReq, endedAt, `match:${req.matchId}`);
          // +柯基幣 for ending an opponent's win streak (a real, rewardable win only; once per match)
          let streakBreaker = 0;
          const sb = cfg.rewards.streakBreaker;
          // the 終結連勝 achievements and missions count the break even when its coin bonus is set to 0
          const brokeStreak =
            rewardable && out === 'WIN' && (streakBefore.get(other.userId) ?? 0) >= sb.minOpponentStreak;
          if (brokeStreak && sb.coins > 0) {
            await ensureWallets(tx, p.userId);
            await credit(tx, p.userId, 'coins', sb.coins, {
              sourceType: 'STREAK_BREAKER',
              sourceId: req.matchId,
              transactionGroup: newId(),
              dayKey: dayKey(endedAt, cfg.global.rewardTimezone),
            });
            streakBreaker = sb.coins;
          }
          if (!p.abandoned) await countPlay(tx, cfg, p.userId, endedAt);
          const bonus =
            registered && track && earnsMedals(p, other)
              ? await rankedGrant(
                  tx,
                  track,
                  p.userId,
                  other.userId,
                  dayKey(endedAt, cfg.global.rewardTimezone),
                  req.matchId,
                  out,
                )
              : null;
          const rank = out === 'LOSS' ? 2 : 1; // a leaver ranks second even when ahead on points
          await tx`INSERT INTO game.match_players (match_id, user_id, total, correct, rank, outcome, abandoned, valid_for_reward, coins_awarded, xp_awarded
                     , rating_before, rating_after, rating_delta)
                   VALUES (${req.matchId}, ${p.userId}, ${p.total}, ${p.correct}, ${rank}, ${out}, ${p.abandoned}, ${rewardable}, ${granted}, ${xp.granted}
                     , ${before}, ${after}, ${delta})`;
          const awardsUnlocked = await recordStats(
            tx,
            {
              userId: p.userId,
              eventKey: `match:${req.matchId}:${p.userId}`,
              mode: 'RANKED',
              answerMode: req.answerMode,
              questions: p.abandoned ? Math.min(p.correct, req.questionCount) : req.questionCount,
              correct: p.correct,
              outcome: out,
              streakBreaker: brokeStreak,
            },
            now,
            cfg,
          );
          results.push({
            userId: p.userId,
            outcome: out,
            ratingBefore: before,
            ratingAfter: after,
            delta,
            ratingParts: parts,
            coins: granted,
            ...(bonus ? { bonus } : {}),
            xp: xp.granted,
            ...(streakBreaker ? { streakBreaker, opponentStreak: streakBefore.get(other.userId) ?? 0 } : {}),
            ...(awardsUnlocked.length ? { awardsUnlocked } : {}),
          });
        }
      } else {
        // ABORTED / NO_CONTEST: no Elo change, no rewards (server fault or no valid play)
        for (const p of req.players) {
          await tx`INSERT INTO game.match_players (match_id, user_id, total, correct, rank, outcome, abandoned, valid_for_reward)
                   VALUES (${req.matchId}, ${p.userId}, ${p.total}, ${p.correct}, ${ranked.find((x) => x.userId === p.userId)!.rank}, NULL, ${p.abandoned}, false)`;
          results.push({ userId: p.userId, outcome: null, delta: 0, coins: 0 });
        }
      }
    } else {
      // Friend room: limited coins; valid only with ≥2 registered players, completion, ≥60% own valid submissions,
      // and at least one other account with valid submissions; per-pair daily limit (plan §03.1 有效獎勵).
      const completed = req.status === 'COMPLETED';
      const minValid = Math.ceil((req.questionCount * cfg.pvp.validAnswerRatioPct) / 100);
      const registered = new Set(
        (
          await tx<
            { user_id: string }[]
          >`SELECT user_id FROM game.profiles WHERE user_id = ANY(${req.players.map((p) => p.userId)}::uuid[]) AND NOT is_guest AND deleted_at IS NULL`
        ).map((r) => r.user_id),
      );
      const valid = req.players.filter(
        (p) => completed && !p.abandoned && registered.has(p.userId) && p.validSubmissions >= minValid,
      );
      const dk = dayKey(endedAt, cfg.global.rewardTimezone);
      // a shared first place is a draw: nobody takes the win bonus
      const tiedFirst = ranked.filter((x) => x.rank === 1).length > 1;
      for (const p of req.players) {
        const rank = ranked.find((x) => x.userId === p.userId)!.rank;
        let coins = 0;
        let xpGranted = 0;
        const others = valid.filter((o) => o.userId !== p.userId);
        const isValid = valid.includes(p) && others.length > 0;
        if (isValid) {
          let pairOk = false;
          for (const o of others) {
            const pairKey = `room_pair:${[p.userId, o.userId].sort().join(':')}`;
            if ((await readCounter(tx, p.userId, dk, pairKey)) < cfg.pvp.rematchRewardLimit) pairOk = true;
          }
          if (pairOk) {
            coins = await awardMatchCoins(tx, cfg, {
              userId: p.userId,
              matchId: req.matchId,
              amount: rank === 1 && !tiedFirst ? cfg.rewards.friendWin : cfg.rewards.friendMatch,
              counter: 'friend_coins',
              cap: cfg.rewards.friendDailyCap,
              endedAt,
            });
            xpGranted = (await grantXp(tx, cfg, p.userId, cfg.xp.friendMatch, endedAt, `match:${req.matchId}`)).granted;
            for (const o of others)
              await addCounter(tx, p.userId, dk, `room_pair:${[p.userId, o.userId].sort().join(':')}`, 1);
          }
        }
        await tx`INSERT INTO game.match_players (match_id, user_id, total, correct, rank, outcome, abandoned, valid_for_reward, coins_awarded, xp_awarded)
                 VALUES (${req.matchId}, ${p.userId}, ${p.total}, ${p.correct}, ${rank}, NULL, ${p.abandoned}, ${isValid}, ${coins}, ${xpGranted})`;
        // Owner D5 (2026-12-12): a friend room counts toward 今日進度 only when it is a valid match for this player
        // (completed, not abandoned, registered, enough own valid answers, another valid account), as valid_for_reward.
        if (isValid) await countPlay(tx, cfg, p.userId, endedAt);
        const awardsUnlocked =
          completed && !p.abandoned
            ? await recordStats(
                tx,
                {
                  userId: p.userId,
                  eventKey: `match:${req.matchId}:${p.userId}`,
                  mode: 'ROOM',
                  answerMode: req.answerMode,
                  questions: req.questionCount,
                  correct: p.correct,
                },
                now,
                cfg,
              )
            : [];
        results.push({
          userId: p.userId,
          rank,
          coins,
          xp: xpGranted,
          validForReward: isValid,
          ...(awardsUnlocked.length ? { awardsUnlocked } : {}),
        });
      }
    }
    await tx`INSERT INTO ops.projection_outbox (entity, entity_id, op, payload) VALUES ('match', ${req.matchId}, 'UPSERT', ${tx.json({ kind: req.kind, answerMode: req.answerMode, status: req.status, players: req.rival ? 1 : req.players.length, ...(req.rival ? { rival: true } : {}) } as never)})`;
    const result = {
      matchId: req.matchId,
      status: req.status,
      ...(req.rival ? { rival: true } : {}),
      players: results,
    };
    await tx`INSERT INTO ops.settlement_inbox (match_id, payload_hash, status, result) VALUES (${req.matchId}, ${payloadHash}, 'PROCESSED', ${tx.json(result as never)})`;
    return { replayed: false, result };
  });
}
