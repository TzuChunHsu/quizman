import type { TxSql } from '@ka/db';
import { ratingChange, outcomeFor, type MatchOutcome } from '@ka/game-engine';
import { ApiError, dayKey, rivalEnabled, type GameConfig, type SettlementReq } from '@ka/shared';

import { countPlay } from './club';
import { rankedGrant } from './ranked-track';
import { awardMatchCoins, grantXp } from './rewards';
import { recordStats } from './stats';

// Called inside the existing inbox transaction after completing the activity lock.
// Both kinds of ranked matches use the same locked player history.
export async function persistRankedRating(
  tx: TxSql,
  seasonId: string,
  answerMode: SettlementReq['answerMode'],
  userId: string,
  out: MatchOutcome,
  before: number,
  after: number,
) {
  // The summary (peak, current and best win streak) is kept on the rating row itself (P0-03): a win extends
  // the current streak, a loss or a draw ends it. Elo, the outcome and the counters are unchanged.
  await tx`
            UPDATE game.ratings SET rating = ${after}, games = games + 1,
              wins = wins + ${out === 'WIN' ? 1 : 0}, losses = losses + ${out === 'LOSS' ? 1 : 0}, draws = draws + ${out === 'DRAW' ? 1 : 0},
              peak_rating = greatest(COALESCE(peak_rating, rating), ${before}, ${after}),
                current_win_streak = ${out === 'WIN' ? tx`current_win_streak + 1` : tx`0`},
                best_win_streak = greatest(best_win_streak, ${out === 'WIN' ? tx`current_win_streak + 1` : tx`0`}),
              updated_at = now()
            WHERE season_id = ${seasonId} AND answer_mode = ${answerMode} AND user_id = ${userId}`;
}

export async function settleRival(
  tx: TxSql,
  cfg: GameConfig,
  req: SettlementReq,
  endedAt: number,
  rankedConsent: boolean,
  now: number,
) {
  const rules = cfg.matchmaking.rivals;
  const bot = req.players.find((p) => p.userId === req.rival?.userId);
  const me = req.players.find((p) => p.userId !== req.rival?.userId);
  if (
    req.kind !== 'RANKED' ||
    !req.seasonId ||
    !req.rival ||
    !rivalEnabled(rules, req.answerMode) ||
    !bot ||
    !me ||
    bot.abandoned ||
    req.players.length !== 2
  )
    throw new ApiError('VALIDATION_FAILED', 'invalid AI settlement');
  const [row] = await tx<{ rating: number; games: number; current_win_streak: number }[]>`
 SELECT r.rating,r.games,r.current_win_streak FROM game.ratings r JOIN game.profiles p USING(user_id)
 WHERE r.season_id=${req.seasonId} AND r.answer_mode=${req.answerMode} AND r.user_id=${me.userId}
 AND NOT p.is_guest FOR UPDATE OF r`;
  if (!row) throw new ApiError('VALIDATION_FAILED', 'ranked seat missing');
  const before = row.rating;
  const outcome = req.status === 'COMPLETED' ? (me.abandoned ? 'LOSS' : outcomeFor(me.total, bot.total)) : null;
  // Only the server-owned plan can opt a match into ranked scoring. Pre-deploy practice plans stay unrated.
  const rated = rankedConsent && outcome !== null;
  const change =
    rankedConsent && outcome
      ? ratingChange(
          cfg.rating,
          cfg.rating.performance,
          cfg.tiers,
          { ...me, rating: before, games: row.games, streak: row.current_win_streak },
          { ...bot, rating: req.rival.rating, games: 0, streak: 0 },
          outcome,
          cfg.rewards.streakBreaker.minOpponentStreak,
        )
      : null;
  const delta = change?.delta ?? 0;
  if (change && outcome)
    await persistRankedRating(tx, req.seasonId, req.answerMode, me.userId, outcome, before, change.after);
  let coins = 0,
    xp = 0;
  // Duel exposure spans both streams and may include gaps in the plan. Count only prompts on the human clock.
  const played =
    !me.abandoned &&
    me.validSubmissions >=
      Math.max(1, Math.ceil((req.rival.ownerShown ?? req.exposedQuestions?.[me.userId] ?? req.questionCount) / 2));
  if (rated && outcome && played) {
    const key = outcome === 'WIN' ? 'rankedWin' : outcome === 'LOSS' ? 'rankedLoss' : 'rankedDraw';
    coins = await awardMatchCoins(tx, cfg, {
      userId: me.userId,
      matchId: req.matchId,
      amount: Math.floor((cfg.rewards[key] * rules.coinPct) / 100),
      counter: 'ranked_coins',
      cap: cfg.rewards.rankedDailyCap,
      endedAt,
    });
    xp = (
      await grantXp(tx, cfg, me.userId, Math.floor((cfg.xp[key] * rules.xpPct) / 100), endedAt, 'match:' + req.matchId)
    ).granted;
  }
  // A fill-in match is an ordinary ranked match for the player: the same daily progress, medals and statistics
  // (Owner, 2026-12-31). The daily coin cap above holds for both kinds together.
  if (rated && !me.abandoned) await countPlay(tx, cfg, me.userId, endedAt);
  const bonus =
    rated && outcome && played && cfg.rewards.rankedChests
      ? await rankedGrant(
          tx,
          cfg.rewards.rankedChests,
          me.userId,
          req.rival.userId,
          dayKey(endedAt, cfg.global.rewardTimezone),
          req.matchId,
          outcome,
        )
      : null;
  await tx`INSERT INTO game.match_players(match_id,user_id,total,correct,rank,outcome,abandoned,valid_for_reward,coins_awarded,xp_awarded,rating_before,rating_after,rating_delta)
 VALUES (${req.matchId},${me.userId},${me.total},${me.correct},${outcome === 'LOSS' ? 2 : 1},${outcome},${me.abandoned},${played && rated},${coins},${xp},${before},${before + delta},${delta})`;
  const awardsUnlocked =
    rated && outcome
      ? await recordStats(
          tx,
          {
            userId: me.userId,
            eventKey: `match:${req.matchId}:${me.userId}`,
            mode: 'RANKED',
            answerMode: req.answerMode,
            questions: me.abandoned ? Math.min(me.correct, req.questionCount) : req.questionCount,
            correct: me.correct,
            outcome,
          },
          now,
          cfg,
        )
      : [];
  return {
    userId: me.userId,
    rival: true,
    rated,
    opponentRating: req.rival.rating,
    outcome,
    ratingBefore: before,
    ratingAfter: before + delta,
    delta,
    ratingParts: change?.parts ?? [],
    coins,
    ...(bonus ? { bonus } : {}),
    xp,
    ...(awardsUnlocked.length ? { awardsUnlocked } : {}),
  };
}
