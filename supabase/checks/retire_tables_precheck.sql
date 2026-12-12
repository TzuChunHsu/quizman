-- QuizMan: read-only checks before supabase/prepared/0036_retire_rating_history_and_support_requests.sql.
-- Where:  Supabase Dashboard → SQL Editor (the game database). One read-only transaction; nothing is changed.
-- Result: one row per check, passed = true or false, with a detail. Every row must be true before 0036 is moved into
--         supabase/migrations. See docs/RETIRE_RATING_HISTORY_AND_SUPPORT_GUIDE.md.
BEGIN READ ONLY;

WITH checks AS (
  SELECT 'migration_0031_applied' AS check_id,
         EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'game.match_players'::regclass
                   AND attname = 'rating_delta' AND NOT attisdropped) AS passed,
         'game.match_players.rating_delta exists' AS detail
  UNION ALL
  SELECT 'migration_0032_applied',
         to_regprocedure('cleanup.purge_matches(uuid[])') IS NOT NULL,
         'cleanup.purge_matches exists'
  UNION ALL
  -- since 0031 nothing writes rating_history: no row may belong to a match settled after the API that skips it
  SELECT 'rating_history_not_written_any_more',
         to_regclass('game.rating_history') IS NULL OR NOT EXISTS (
           SELECT 1 FROM game.rating_history h JOIN game.matches m USING (match_id)
           WHERE m.settled_at > (SELECT max(applied_at) FROM public.schema_migrations WHERE name LIKE '0031%')),
         'no rating_history row for a match settled after 0031 was applied'
  UNION ALL
  SELECT 'rating_changes_on_match_players',
         to_regclass('game.rating_history') IS NULL OR NOT EXISTS (
           SELECT 1 FROM game.rating_history h
           LEFT JOIN game.match_players mp ON mp.match_id = h.match_id AND mp.user_id = h.user_id
           WHERE mp.rating_delta IS DISTINCT FROM h.delta OR mp.rating_before IS DISTINCT FROM h.before
              OR mp.rating_after IS DISTINCT FROM h.after),
         'every history row has the same change on match_players'
  UNION ALL
  SELECT 'peak_kept_on_ratings',
         to_regclass('game.rating_history') IS NULL OR NOT EXISTS (
           SELECT 1 FROM (SELECT user_id, season_id, answer_mode, max(greatest(before, after)) AS peak
                          FROM game.rating_history GROUP BY 1, 2, 3) x
           JOIN game.ratings r USING (user_id, season_id, answer_mode)
           WHERE COALESCE(r.peak_rating, r.rating) < x.peak),
         'game.ratings.peak_rating is at least the history peak for every player, season and mode'
  UNION ALL
  SELECT 'wins_losses_kept_on_ratings',
         to_regclass('game.rating_history') IS NULL OR NOT EXISTS (
           SELECT 1 FROM (SELECT user_id, season_id, answer_mode,
                                 count(*) FILTER (WHERE outcome = 'WIN') AS w,
                                 count(*) FILTER (WHERE outcome = 'LOSS') AS l
                          FROM game.rating_history GROUP BY 1, 2, 3) x
           JOIN game.ratings r USING (user_id, season_id, answer_mode)
           WHERE r.wins < x.w OR r.losses < x.l),
         'game.ratings counts at least the wins and losses in history (history may have been purged after 30 days)'
  UNION ALL
  SELECT 'support_tickets_all_closed',
         to_regclass('ops.support_requests') IS NULL OR NOT EXISTS (
           SELECT 1 FROM ops.support_requests WHERE status NOT IN ('RESOLVED', 'CLOSED', 'REJECTED')),
         'run support_requests_open_review.sql and close every flagged ticket first'
)
SELECT check_id, passed, detail FROM checks ORDER BY passed, check_id;

COMMIT;
