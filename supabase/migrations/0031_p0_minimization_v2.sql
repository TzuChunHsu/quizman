-- P0 database minimization V2 (docs/DB_MINIMIZATION_AUDIT.md, docs/adr/0023-p0-database-minimization-v2.md,
-- docs/DB_MINIMIZATION_MIGRATION_PLAN.md). Expand + backfill only: no table is dropped and no row is deleted here.
-- The scheduler deletes history later, in short bounded batches (services/api/src/jobs/lifecycle.ts purgeHistory),
-- and only after the summaries below hold everything the game still reads.
--
--  1. game.ratings keeps the per (player, season, answer mode) summary that history and the profile used to compute
--     from game.rating_history on every read: peak rating and the current and best win streaks (P0-03). Backfilled
--     from rating_history, then verified per row (a mismatch aborts the migration).
--  2. game.match_players keeps each player's own rating change, so one history row needs no rating_history join
--     (P0-03). Backfilled and verified the same way.
--  3. game.profiles.first_finished_run_at: the start time of the player's first finished solo run. Guest mail
--     eligibility (docs/GUEST_POLICY.md rule 5) read solo_runs for this; runs are now deleted after their retention,
--     so the fact is kept on the profile (P0-05).
--  4. Unused quotes are deleted 24 hours after they expire instead of 7 days (P0-11). A used quote stays with its
--     spend, order or exchange (financial records) and can never be deleted.
--  5. The in-app support ticket form is retired (P0-06): the runtime role may no longer create support requests.
--     Existing requests stay readable and updatable (open tickets are answered and closed, account deletion still
--     blanks the text). Players contact the studio by the published email address instead.
--  6. The runtime role may delete history rows only when they have ended and settled more than 7 days ago
--     (RESTRICTIVE policies, ANDed with api_all). Ledgers, refunds, purchases, audit tables, ops.settlement_inbox (the
--     permanent settlement receipt) and game.ratings are not touched.
--
-- Deploy order: deploy the API first (it checks for this migration before using anything in it and never needs it),
-- then apply this migration. With the old API still deployed only item 5 changes behaviour (its POST /v1/support
-- would fail), which is why the API goes first.

-- 1. Ratings summary.
ALTER TABLE game.ratings
  ADD COLUMN peak_rating int CHECK (peak_rating IS NULL OR peak_rating >= 0),
  ADD COLUMN current_win_streak int NOT NULL DEFAULT 0 CHECK (current_win_streak >= 0),
  ADD COLUMN best_win_streak int NOT NULL DEFAULT 0 CHECK (best_win_streak >= 0);

-- Streaks over a player's decided games in time order (ended_at, match_id), exactly as the old read path ordered them
-- (services/api/src/services/history.ts streaks()): a draw or a loss ends a streak. grp counts the non-wins so far, so
-- the wins of one streak share a grp.
CREATE TEMP TABLE v31_rating_summary ON COMMIT DROP AS
WITH h AS (
  SELECT h.user_id, h.season_id, h.answer_mode, h.before, h.after, h.outcome, m.ended_at, h.match_id,
         sum((h.outcome <> 'WIN')::int) OVER (PARTITION BY h.user_id, h.season_id, h.answer_mode
                                              ORDER BY m.ended_at, h.match_id) AS grp
  FROM game.rating_history h JOIN game.matches m ON m.match_id = h.match_id),
runs AS (
  SELECT user_id, season_id, answer_mode, grp, count(*) FILTER (WHERE outcome = 'WIN')::int AS wins
  FROM h GROUP BY user_id, season_id, answer_mode, grp),
last AS (
  SELECT user_id, season_id, answer_mode, max(grp) AS grp, max(greatest(before, after)) AS peak
  FROM h GROUP BY user_id, season_id, answer_mode)
SELECT l.user_id, l.season_id, l.answer_mode, l.peak,
       COALESCE((SELECT r.wins FROM runs r WHERE r.user_id = l.user_id AND r.season_id = l.season_id
                   AND r.answer_mode = l.answer_mode AND r.grp = l.grp), 0) AS current_streak,
       (SELECT max(r.wins) FROM runs r WHERE r.user_id = l.user_id AND r.season_id = l.season_id
          AND r.answer_mode = l.answer_mode) AS best_streak
FROM last l;

UPDATE game.ratings r
SET peak_rating = greatest(r.rating, s.peak), current_win_streak = s.current_streak, best_win_streak = s.best_streak
FROM v31_rating_summary s
WHERE s.user_id = r.user_id AND s.season_id = r.season_id AND s.answer_mode = r.answer_mode;
UPDATE game.ratings SET peak_rating = rating WHERE peak_rating IS NULL;

-- Verify: every rating row now carries what the old read path computed (peak >= rating, streak bounds).
DO $$
DECLARE bad bigint;
BEGIN
  SELECT count(*) INTO bad FROM game.ratings r
  LEFT JOIN v31_rating_summary s ON s.user_id = r.user_id AND s.season_id = r.season_id AND s.answer_mode = r.answer_mode
  WHERE r.peak_rating IS NULL OR r.peak_rating < r.rating
     OR r.peak_rating <> greatest(r.rating, COALESCE(s.peak, r.rating))
     OR r.current_win_streak <> COALESCE(s.current_streak, 0)
     OR r.best_win_streak <> COALESCE(s.best_streak, 0)
     OR r.current_win_streak > r.best_win_streak
     OR r.best_win_streak > r.wins;
  IF bad > 0 THEN RAISE EXCEPTION '0031: % rating summaries do not match rating_history', bad; END IF;
END $$;

-- 2. Each player's own rating change on their match row.
ALTER TABLE game.match_players
  ADD COLUMN rating_before int,
  ADD COLUMN rating_after int,
  ADD COLUMN rating_delta int;
UPDATE game.match_players mp SET rating_before = h.before, rating_after = h.after, rating_delta = h.delta
FROM game.rating_history h WHERE h.match_id = mp.match_id AND h.user_id = mp.user_id;
DO $$
DECLARE bad bigint;
BEGIN
  SELECT count(*) INTO bad FROM game.rating_history h
  LEFT JOIN game.match_players mp ON mp.match_id = h.match_id AND mp.user_id = h.user_id
  WHERE mp.match_id IS NULL OR mp.rating_before IS DISTINCT FROM h.before OR mp.rating_after IS DISTINCT FROM h.after
     OR mp.rating_delta IS DISTINCT FROM h.delta;
  IF bad > 0 THEN RAISE EXCEPTION '0031: % rating changes were not copied to match_players', bad; END IF;
END $$;

-- 3. First finished solo run (start time, which is what the guest mail rule compares with the campaign cutoff).
ALTER TABLE game.profiles ADD COLUMN first_finished_run_at timestamptz;
UPDATE game.profiles p SET first_finished_run_at = f.at
FROM (SELECT user_id, min(started_at) AS at FROM game.solo_runs WHERE state = 'FINISHED' GROUP BY user_id) f
WHERE f.user_id = p.user_id;

-- 4. Unused quotes: deleted 24 hours after they expire.
DROP POLICY purge_expired_unused ON economy.entry_quotes;
DROP POLICY purge_expired_unused ON economy.price_quotes;
DROP POLICY purge_expired_unused ON economy.credit_exchange_quotes;
CREATE POLICY purge_expired_unused ON economy.entry_quotes AS RESTRICTIVE FOR DELETE TO ka_api
  USING (used_at IS NULL AND expires_at < now() - interval '1 day'
         AND NOT EXISTS (SELECT 1 FROM economy.entry_spends s WHERE s.quote_id = entry_quotes.quote_id));
CREATE POLICY purge_expired_unused ON economy.price_quotes AS RESTRICTIVE FOR DELETE TO ka_api
  USING (used_at IS NULL AND expires_at < now() - interval '1 day');
CREATE POLICY purge_expired_unused ON economy.credit_exchange_quotes AS RESTRICTIVE FOR DELETE TO ka_api
  USING (used_at IS NULL AND expires_at < now() - interval '1 day');

-- 5. The support ticket form is retired: no new requests from the runtime role.
REVOKE INSERT ON ops.support_requests FROM ka_api;

-- 6. History the runtime role may delete: ended, settled more than 7 days ago. The purge job adds the rest of the
-- conditions (each player's newest 20 within 30 days are kept, holds, open reports and support requests).
CREATE POLICY purge_ended_history ON game.solo_runs AS RESTRICTIVE FOR DELETE TO ka_api
  USING (state IN ('FINISHED', 'CANCELLED') AND COALESCE(settled_at, finished_at) < now() - interval '7 days'
         AND (state = 'CANCELLED' OR settled_at IS NOT NULL));
CREATE POLICY purge_ended_history ON game.matches AS RESTRICTIVE FOR DELETE TO ka_api
  USING (settled_at < now() - interval '7 days');
CREATE POLICY purge_ended_history ON game.match_players AS RESTRICTIVE FOR DELETE TO ka_api
  USING (EXISTS (SELECT 1 FROM game.matches m WHERE m.match_id = match_players.match_id
                   AND m.settled_at < now() - interval '7 days'));
CREATE POLICY purge_ended_history ON game.rating_history AS RESTRICTIVE FOR DELETE TO ka_api
  USING (EXISTS (SELECT 1 FROM game.matches m WHERE m.match_id = rating_history.match_id
                   AND m.settled_at < now() - interval '7 days'));

-- The history purge walks matches by end time and players by their own newest matches.
CREATE INDEX matches_settled ON game.matches (settled_at);
-- solo runs by end time: solo_runs_ended (0028) already serves the purge walk.
