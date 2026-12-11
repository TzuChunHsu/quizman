-- Longest run of consecutive correct answers in one solo game (handoff D, NEW-PROF-01). PvP rows stay NULL:
-- matches store per-player totals only, so a match streak cannot be rebuilt without per-answer rows.
ALTER TABLE game.player_stats ADD COLUMN best_streak int CHECK (best_streak IS NULL OR best_streak >= 0);

WITH marked AS (
  SELECT a.run_id, a.question_index, a.is_correct,
         a.question_index - row_number() OVER (PARTITION BY a.run_id, a.is_correct ORDER BY a.question_index) AS grp
  FROM game.solo_answers a
), per_run AS (
  SELECT run_id, max(n) AS best
  FROM (SELECT run_id, grp, count(*) AS n FROM marked WHERE is_correct GROUP BY run_id, grp) islands
  GROUP BY run_id
), runs AS (
  SELECT r.user_id, r.mode, r.answer_mode, coalesce(p.best, 0)::int AS best
  FROM game.solo_runs r LEFT JOIN per_run p USING (run_id)
  WHERE r.state = 'FINISHED' AND r.settled_at IS NOT NULL
), agg AS (
  SELECT user_id, CASE WHEN GROUPING(mode) = 1 THEN 'ALL'
                       WHEN GROUPING(answer_mode) = 1 THEN mode
                       ELSE mode || ':' || answer_mode END AS scope,
         max(best) AS best
  FROM runs GROUP BY GROUPING SETS ((user_id), (user_id, mode), (user_id, mode, answer_mode))
)
UPDATE game.player_stats s SET best_streak = agg.best
FROM agg WHERE s.user_id = agg.user_id AND s.scope = agg.scope;
