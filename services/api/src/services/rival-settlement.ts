import type { TxSql } from '@ka/db';
import { eloUpdate, outcomeFor } from '@ka/game-engine';
import { ApiError, dayKey, rivalEnabled, type GameConfig, type SettlementReq } from '@ka/shared';
import { readCounter, addCounter, readCounters } from './counters';
import { awardMatchCoins, grantXp } from './rewards';

// Called inside the existing inbox transaction after completing the activity lock.
// Only the owner has an account. Do not increment placement, qualification, streak or medal counters.
export async function settleRival(tx: TxSql, cfg: GameConfig, req: SettlementReq, endedAt: number) {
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
  const [row] = await tx<{ rating: number }[]>`
 SELECT r.rating FROM game.ratings r JOIN game.profiles p USING(user_id)
 WHERE r.season_id=${req.seasonId} AND r.answer_mode=${req.answerMode} AND r.user_id=${me.userId}
 AND NOT p.is_guest FOR UPDATE OF r`;
  if (!row) throw new ApiError('VALIDATION_FAILED', 'ranked seat missing');
  const before = row.rating;
  const outcome = req.status === 'COMPLETED' ? (me.abandoned ? 'LOSS' : outcomeFor(me.total, bot.total)) : null;
  const ceiling = Math.min(1499, cfg.tiers.thresholds[3] - 1);
  let rated = false,
    delta = 0,
    coins = 0,
    xp = 0;
  // Duel exposure spans both streams and may include gaps in the plan. Count only prompts on the human clock.
  const played =
    !me.abandoned &&
    me.validSubmissions >=
      Math.max(1, Math.ceil((req.rival.ownerShown ?? req.exposedQuestions?.[me.userId] ?? req.questionCount) / 2));
  if (outcome && before < ceiling && rules.dailyRated && rules.eloPct && rules.seasonGain) {
    const day = dayKey(endedAt, cfg.global.rewardTimezone);
    const used = Number(await readCounter(tx, me.userId, day, 'rival_games'));
    if (used < rules.dailyRated) {
      // Non-date bucket like the existing one-time markers. Keep positive and negative totals separately.
      const season = 'rival:' + req.seasonId + ':' + req.answerMode;
      const totals = await readCounters(tx, me.userId, season, ['gain', 'loss']);
      const remaining = rules.seasonGain - (totals.get('gain')! - totals.get('loss')!);
      if (remaining > 0) {
        rated = true;
        const raw = eloUpdate(
          { ...cfg.rating, k: (cfg.rating.k * rules.eloPct) / 100 },
          before,
          req.rival.rating,
          outcome,
        ).deltaA;
        delta = Math.min(remaining, ceiling - before, raw, played ? Infinity : 0);
        await addCounter(tx, me.userId, day, 'rival_games', 1);
        if (delta) {
          await addCounter(tx, me.userId, season, delta > 0 ? 'gain' : 'loss', Math.abs(delta));
          await tx`UPDATE game.ratings SET rating=${before + delta},peak_rating=greatest(coalesce(peak_rating,rating),rating,${before + delta}),updated_at=now() WHERE season_id=${req.seasonId}
           AND answer_mode=${req.answerMode} AND user_id=${me.userId}`;
        }
        if (played) {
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
            await grantXp(
              tx,
              cfg,
              me.userId,
              Math.floor((cfg.xp[key] * rules.xpPct) / 100),
              endedAt,
              'match:' + req.matchId,
            )
          ).granted;
        }
      }
    }
  }
  await tx`INSERT INTO game.match_players(match_id,user_id,total,correct,rank,outcome,abandoned,valid_for_reward,coins_awarded,xp_awarded,rating_before,rating_after,rating_delta)
 VALUES (${req.matchId},${me.userId},${me.total},${me.correct},${outcome === 'LOSS' ? 2 : 1},${outcome},${me.abandoned},${played && rated},${coins},${xp},${before},${before + delta},${delta})`;
  return {
    userId: me.userId,
    rival: true,
    rated,
    opponentRating: req.rival.rating,
    outcome,
    ratingBefore: before,
    ratingAfter: before + delta,
    delta,
    ratingParts: [{ code: 'BASE', points: delta }],
    coins,
    xp,
  };
}
