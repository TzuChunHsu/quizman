-- P0 database minimization V2, Owner decisions 2026-12-12 (docs/OWNER_DECISIONS.md #15 and #20, docs/adr/0023):
--
-- 1. Topic analytics stop keeping one row per topic run forever (P0-10). analytics.topic_runs keeps a run only while
--    its day's detail is complete (the same 30-day horizon as analytics.topic_answers, DBL-09). Every metric is read
--    from analytics.topic_player_daily: one row per player, Taipei day and topic tier, at the grain the reports filter
--    on, so distinct players over any range are still counted exactly (never by adding daily numbers). Attempt
--    numbers and each player's first pass of a tier continue from small per-player counters once the runs are gone.
--
-- 2. The API role may no longer delete result rows (DBL-10). History past its retention is deleted only through two
--    SECURITY DEFINER functions owned by ka_cleanup, a NOLOGIN role without BYPASSRLS. Each function re-checks every
--    rule itself (settled, past retention, nothing disputing it, no unrefunded entry, analytics done) and deletes
--    nothing else, whatever ids it is given.
--
-- Deploy the API first (services/api detects this migration). Nothing is deleted here.

-- ------------------------------------------------------------------------------------------- 1. topic aggregate

CREATE TABLE analytics.topic_player_daily (
  day               date NOT NULL,
  user_id           uuid NOT NULL,
  topic_id          uuid NOT NULL,
  answer_mode       text NOT NULL,
  difficulty        text NOT NULL,
  release_id        text NOT NULL,
  guest             boolean NOT NULL,
  synthetic         boolean NOT NULL,
  first_time        boolean NOT NULL,   -- runs that were the player's first of the topic (topic_attempt_no = 1)
  prompt_types      text[] NOT NULL,    -- the runs' prompt types, as on analytics.topic_runs
  started           int NOT NULL,       -- runs that were not cancelled
  cancelled         int NOT NULL,
  completed         int NOT NULL,
  passed            int NOT NULL,
  abandoned         int NOT NULL,
  three_star        int NOT NULL,
  first_completed   int NOT NULL,       -- completed runs with attempt_no = 1
  first_passed      int NOT NULL,       -- passed runs with attempt_no = 1
  min_pass_attempt  int,                -- lowest attempt_no of a passed run
  answered          int NOT NULL,       -- runs that were not cancelled
  correct           int NOT NULL,       -- runs that were not cancelled
  timeouts          int NOT NULL,       -- all runs
  answer_ms_sum     bigint NOT NULL,    -- all runs
  answer_ms_n       int NOT NULL,       -- all runs
  duration_ms       bigint NOT NULL,    -- runs that were not cancelled
  credits_spent     bigint NOT NULL,
  reward_coins      bigint NOT NULL
);
CREATE INDEX topic_player_daily_topic_day ON analytics.topic_player_daily (topic_id, day);
CREATE INDEX topic_player_daily_day ON analytics.topic_player_daily (day);

-- Runs of a tier and of a topic on days before the horizon, and the first day the player passed the tier then (all
-- runs, synthetic and excluded ones too, as the attempt numbers and the first-pass rule always counted them).
CREATE TABLE analytics.topic_player_tiers (
  user_id         uuid NOT NULL,
  topic_id        uuid NOT NULL,
  answer_mode     text NOT NULL,
  difficulty      text NOT NULL,
  runs            int NOT NULL DEFAULT 0 CHECK (runs >= 0),
  first_pass_day  date,
  PRIMARY KEY (user_id, topic_id, answer_mode, difficulty)
);
CREATE TABLE analytics.topic_players (
  user_id   uuid NOT NULL,
  topic_id  uuid NOT NULL,
  runs      int NOT NULL DEFAULT 0 CHECK (runs >= 0),
  PRIMARY KEY (user_id, topic_id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['analytics.topic_player_daily', 'analytics.topic_player_tiers', 'analytics.topic_players'] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY api_all ON %s TO ka_api USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON analytics.topic_player_daily TO ka_api;
GRANT SELECT, INSERT, UPDATE ON analytics.topic_player_tiers, analytics.topic_players TO ka_api;

-- Rebuilds the per-player daily rows of the given (day, topic) pairs from analytics.topic_runs, in place. The API calls
-- it only for days whose runs are still complete. Excluded runs are left out here; excluded players are left out when
-- the rows are read, so lifting a player's exclusion needs no rebuild.
CREATE FUNCTION analytics.rebuild_topic_player_daily(p_days date[], p_topics uuid[]) RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE v_rows integer;
BEGIN
  DELETE FROM analytics.topic_player_daily d USING unnest(p_days, p_topics) AS k(day, topic_id)
  WHERE d.day = k.day AND d.topic_id = k.topic_id;
  INSERT INTO analytics.topic_player_daily (day, user_id, topic_id, answer_mode, difficulty, release_id, guest,
    synthetic, first_time, prompt_types, started, cancelled, completed, passed, abandoned, three_star, first_completed,
    first_passed, min_pass_attempt, answered, correct, timeouts, answer_ms_sum, answer_ms_n, duration_ms,
    credits_spent, reward_coins)
  SELECT f.day, f.user_id, f.topic_id, f.answer_mode, f.difficulty, f.release_id, f.guest, f.synthetic,
    f.topic_attempt_no = 1, f.prompt_types,
    count(*) FILTER (WHERE f.outcome <> 'CANCELLED')::int,
    count(*) FILTER (WHERE f.outcome = 'CANCELLED')::int,
    count(*) FILTER (WHERE f.outcome = 'COMPLETED')::int,
    count(*) FILTER (WHERE f.passed)::int,
    count(*) FILTER (WHERE f.outcome = 'ABANDONED')::int,
    count(*) FILTER (WHERE f.three_star)::int,
    count(*) FILTER (WHERE f.outcome = 'COMPLETED' AND f.attempt_no = 1)::int,
    count(*) FILTER (WHERE f.passed AND f.attempt_no = 1)::int,
    min(f.attempt_no) FILTER (WHERE f.passed),
    COALESCE(sum(f.answered) FILTER (WHERE f.outcome <> 'CANCELLED'), 0)::int,
    COALESCE(sum(f.correct) FILTER (WHERE f.outcome <> 'CANCELLED'), 0)::int,
    COALESCE(sum(f.timeouts), 0)::int,
    COALESCE(sum(f.answer_ms_sum), 0)::bigint,
    COALESCE(sum(f.answer_ms_n), 0)::int,
    COALESCE(sum(f.duration_ms) FILTER (WHERE f.outcome <> 'CANCELLED'), 0)::bigint,
    COALESCE(sum(f.credits_spent), 0)::bigint,
    COALESCE(sum(f.reward_coins), 0)::bigint
  FROM analytics.topic_runs f
  JOIN (SELECT DISTINCT * FROM unnest(p_days, p_topics)) AS k(day, topic_id) ON k.day = f.day AND k.topic_id = f.topic_id
  WHERE NOT EXISTS (SELECT 1 FROM analytics.exclusions e WHERE e.revoked_at IS NULL AND e.kind = 'RUN'
                      AND e.target = f.run_id)
  GROUP BY f.day, f.user_id, f.topic_id, f.answer_mode, f.difficulty, f.release_id, f.guest, f.synthetic,
    f.topic_attempt_no = 1, f.prompt_types;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END $$;
REVOKE ALL ON FUNCTION analytics.rebuild_topic_player_daily(date[], uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.rebuild_topic_player_daily(date[], uuid[]) TO ka_api;

-- Moves one day's runs into the counters, just before the detail horizon moves past that day (the API holds the
-- analytics lock and moves the horizon in the same transaction, so each day is counted exactly once). A run counts
-- once whether it is still in game.solo_runs, in the facts, or both, as the attempt numbers have always counted it.
CREATE FUNCTION analytics.freeze_topic_day(p_day date) RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE v_rows integer;
BEGIN
  WITH runs AS (
    SELECT r.run_id, r.user_id, r.topic_id, r.answer_mode, r.difficulty FROM game.solo_runs r
    WHERE r.mode = 'TOPIC' AND r.state <> 'CANCELLED' AND (r.started_at AT TIME ZONE 'Asia/Taipei')::date = p_day
    UNION
    SELECT f.run_id, f.user_id, f.topic_id, f.answer_mode, f.difficulty FROM analytics.topic_runs f
    WHERE f.day = p_day AND f.outcome <> 'CANCELLED')
  INSERT INTO analytics.topic_player_tiers AS t (user_id, topic_id, answer_mode, difficulty, runs)
  SELECT user_id, topic_id, answer_mode, difficulty, count(*)::int FROM runs GROUP BY 1, 2, 3, 4
  ON CONFLICT (user_id, topic_id, answer_mode, difficulty) DO UPDATE SET runs = t.runs + EXCLUDED.runs;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  WITH runs AS (
    SELECT r.run_id, r.user_id, r.topic_id FROM game.solo_runs r
    WHERE r.mode = 'TOPIC' AND r.state <> 'CANCELLED' AND (r.started_at AT TIME ZONE 'Asia/Taipei')::date = p_day
    UNION
    SELECT f.run_id, f.user_id, f.topic_id FROM analytics.topic_runs f WHERE f.day = p_day AND f.outcome <> 'CANCELLED')
  INSERT INTO analytics.topic_players AS t (user_id, topic_id, runs)
  SELECT user_id, topic_id, count(*)::int FROM runs GROUP BY 1, 2
  ON CONFLICT (user_id, topic_id) DO UPDATE SET runs = t.runs + EXCLUDED.runs;
  INSERT INTO analytics.topic_player_tiers AS t (user_id, topic_id, answer_mode, difficulty, first_pass_day)
  SELECT DISTINCT f.user_id, f.topic_id, f.answer_mode, f.difficulty, p_day FROM analytics.topic_runs f
  WHERE f.day = p_day AND f.passed
  ON CONFLICT (user_id, topic_id, answer_mode, difficulty) DO UPDATE
    SET first_pass_day = LEAST(COALESCE(t.first_pass_day, EXCLUDED.first_pass_day), EXCLUDED.first_pass_day);
  RETURN v_rows;
END $$;
REVOKE ALL ON FUNCTION analytics.freeze_topic_day(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.freeze_topic_day(date) TO ka_api;

-- Backfill. Every day in the facts gets its per-player rows; days before the current horizon (the per-question detail
-- already aggregated by DBL-09) are also moved into the counters, so their facts can be deleted by the next job tick.
DO $$
DECLARE
  v_horizon date := COALESCE((SELECT (last_result->>'horizon')::date FROM analytics.job_state
                              WHERE name = 'topic_answers_detail'), DATE '1970-01-01');
  v_day date;
  v_days date[];
  v_topics uuid[];
BEGIN
  SELECT array_agg(day), array_agg(topic_id) INTO v_days, v_topics
  FROM (SELECT DISTINCT day, topic_id FROM analytics.topic_runs) k;
  IF v_days IS NOT NULL THEN
    PERFORM analytics.rebuild_topic_player_daily(v_days, v_topics);
  END IF;
  FOR v_day IN
    SELECT DISTINCT d FROM (
      SELECT day AS d FROM analytics.topic_runs WHERE day < v_horizon
      UNION SELECT (started_at AT TIME ZONE 'Asia/Taipei')::date FROM game.solo_runs
      WHERE mode = 'TOPIC' AND (started_at AT TIME ZONE 'Asia/Taipei')::date < v_horizon) x
    ORDER BY d
  LOOP
    PERFORM analytics.freeze_topic_day(v_day);
  END LOOP;
END $$;

-- Verify: the per-player rows hold exactly the runs of the facts they were built from.
DO $$
DECLARE v_bad bigint;
BEGIN
  SELECT count(*) INTO v_bad FROM (
    SELECT day, topic_id,
      count(*) FILTER (WHERE outcome <> 'CANCELLED') AS started, count(*) FILTER (WHERE passed) AS passed,
      count(DISTINCT user_id) FILTER (WHERE outcome <> 'CANCELLED') AS players
    FROM analytics.topic_runs f
    WHERE NOT EXISTS (SELECT 1 FROM analytics.exclusions e WHERE e.revoked_at IS NULL AND e.kind = 'RUN'
                        AND e.target = f.run_id)
    GROUP BY 1, 2) a
  FULL JOIN (
    SELECT day, topic_id, sum(started) AS started, sum(passed) AS passed,
      count(DISTINCT user_id) FILTER (WHERE started > 0) AS players
    FROM analytics.topic_player_daily GROUP BY 1, 2) b USING (day, topic_id)
  WHERE a.started IS DISTINCT FROM b.started OR a.passed IS DISTINCT FROM b.passed
     OR a.players IS DISTINCT FROM b.players;
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'topic_player_daily backfill differs from topic_runs on % (day, topic) pairs', v_bad;
  END IF;
END $$;

-- ------------------------------------------------------------------------------------------- 2. cleanup role

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ka_cleanup') THEN
    CREATE ROLE ka_cleanup NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
  END IF;
END $$;

CREATE SCHEMA cleanup;
REVOKE ALL ON SCHEMA cleanup FROM PUBLIC;
GRANT USAGE ON SCHEMA cleanup TO ka_api;
-- CREATE only so the functions can be handed to ka_cleanup below; taken back at the end of this file.
GRANT USAGE, CREATE ON SCHEMA cleanup TO ka_cleanup;

GRANT USAGE ON SCHEMA game, ops, economy, analytics TO ka_cleanup;
GRANT SELECT ON game.solo_runs, game.solo_question_plan, game.solo_answers, game.matches, game.match_players,
  game.match_plans, game.rating_history, game.reports, ops.data_holds, ops.support_requests, economy.entry_spends,
  analytics.topic_runs, analytics.job_state TO ka_cleanup;
GRANT DELETE ON game.solo_runs, game.matches, game.match_players, game.rating_history TO ka_cleanup;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['game.solo_runs', 'game.solo_question_plan', 'game.solo_answers', 'game.matches',
                           'game.match_players', 'game.match_plans', 'game.rating_history', 'game.reports',
                           'ops.data_holds', 'ops.support_requests', 'economy.entry_spends', 'analytics.topic_runs',
                           'analytics.job_state'] LOOP
    EXECUTE format('CREATE POLICY cleanup_read ON %s FOR SELECT TO ka_cleanup USING (true)', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['game.solo_runs', 'game.matches', 'game.match_players', 'game.rating_history'] LOOP
    EXECUTE format('CREATE POLICY cleanup_delete ON %s FOR DELETE TO ka_cleanup USING (true)', t);
  END LOOP;
END $$;
-- The same floor as the API had in 0031, now on the cleanup role: nothing settled in the last 7 days.
CREATE POLICY cleanup_floor ON game.solo_runs AS RESTRICTIVE FOR DELETE TO ka_cleanup
  USING (state IN ('FINISHED', 'CANCELLED') AND COALESCE(settled_at, finished_at) < now() - interval '7 days'
         AND (state = 'CANCELLED' OR settled_at IS NOT NULL));
CREATE POLICY cleanup_floor ON game.matches AS RESTRICTIVE FOR DELETE TO ka_cleanup
  USING (settled_at < now() - interval '7 days');
CREATE POLICY cleanup_floor ON game.match_players AS RESTRICTIVE FOR DELETE TO ka_cleanup
  USING (EXISTS (SELECT 1 FROM game.matches m WHERE m.match_id = match_players.match_id
                   AND m.settled_at < now() - interval '7 days'));
CREATE POLICY cleanup_floor ON game.rating_history AS RESTRICTIVE FOR DELETE TO ka_cleanup
  USING (EXISTS (SELECT 1 FROM game.matches m WHERE m.match_id = rating_history.match_id
                   AND m.settled_at < now() - interval '7 days'));

-- Deletes the given solo runs that may go now and returns how many went. The rules match services/api/src/jobs/
-- lifecycle.ts (HISTORY_KEEP 20, HISTORY_MAX_DAYS 30, HISTORY_MIN_SETTLED_DAYS 7); a test checks they agree.
CREATE FUNCTION cleanup.purge_solo_runs(p_ids uuid[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_rows integer;
  v_horizon date := COALESCE((SELECT (last_result->>'horizon')::date FROM analytics.job_state
                              WHERE name = 'topic_answers_detail'), DATE '1970-01-01');
BEGIN
  IF p_ids IS NULL OR cardinality(p_ids) = 0 THEN RETURN 0; END IF;
  IF cardinality(p_ids) > 1000 THEN RAISE EXCEPTION 'at most 1000 runs per call'; END IF;
  DELETE FROM game.solo_runs r
  WHERE r.run_id = ANY(p_ids)
    -- settled (or cancelled) more than 7 days ago
    AND (r.state = 'CANCELLED' OR (r.state = 'FINISHED' AND r.settled_at IS NOT NULL))
    AND COALESCE(r.settled_at, r.finished_at) < now() - interval '7 days'
    -- past retention: older than 30 days, or the player has 20 newer runs
    AND (r.started_at < now() - interval '30 days'
         OR (SELECT count(*) FROM (SELECT 1 FROM game.solo_runs n
               WHERE n.user_id = r.user_id AND (n.started_at, n.run_id) > (r.started_at, r.run_id) LIMIT 20) x) >= 20)
    -- its working detail is gone (DBL-03)
    AND NOT EXISTS (SELECT 1 FROM game.solo_question_plan q WHERE q.run_id = r.run_id)
    AND NOT EXISTS (SELECT 1 FROM game.solo_answers a WHERE a.run_id = r.run_id)
    -- no entry still waiting for its refund
    AND NOT EXISTS (SELECT 1 FROM economy.entry_spends s WHERE s.run_id = r.run_id AND r.state = 'CANCELLED'
                      AND s.refunded_at IS NULL AND s.free_spent + s.reserve_spent > 0)
    -- nothing disputes it
    AND NOT EXISTS (SELECT 1 FROM ops.data_holds h WHERE h.released_at IS NULL
                      AND ((h.subject_type = 'SOLO_RUN' AND h.subject_id = r.run_id)
                        OR (h.subject_type = 'USER' AND h.subject_id = r.user_id)))
    AND NOT EXISTS (SELECT 1 FROM game.reports g WHERE g.context_id = r.run_id
                      AND g.status IN ('OPEN', 'TRIAGED'))
    AND NOT EXISTS (SELECT 1 FROM ops.support_requests s WHERE s.context_ids @> ARRAY[r.run_id::text]
                      AND s.status NOT IN ('RESOLVED', 'CLOSED', 'REJECTED'))
    -- a topic run is in the analytics: its fact exists, or its day was aggregated
    AND (r.mode <> 'TOPIC' OR EXISTS (SELECT 1 FROM analytics.topic_runs f WHERE f.run_id = r.run_id)
         OR (r.started_at AT TIME ZONE 'Asia/Taipei')::date < v_horizon);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END $$;

-- Deletes the given matches that no participant keeps any more, with their player and rating history rows. Returns
-- the deleted match ids and the row counts.
CREATE FUNCTION cleanup.purge_matches(p_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_ok uuid[];
  v_history integer;
  v_players integer;
  v_matches integer;
BEGIN
  IF p_ids IS NULL OR cardinality(p_ids) = 0 THEN
    RETURN jsonb_build_object('ids', '[]'::jsonb, 'matches', 0, 'players', 0, 'history', 0);
  END IF;
  IF cardinality(p_ids) > 1000 THEN RAISE EXCEPTION 'at most 1000 matches per call'; END IF;
  -- The caller holds the purge lock and the match rows (FOR UPDATE, which this role cannot take: it may not update).
  SELECT COALESCE(array_agg(m.match_id), '{}') INTO v_ok FROM game.matches m
  WHERE m.match_id = ANY(p_ids)
    AND m.settled_at < now() - interval '7 days'
    AND NOT EXISTS (SELECT 1 FROM game.match_plans p WHERE p.match_id = m.match_id)
    AND NOT EXISTS (SELECT 1 FROM ops.data_holds h WHERE h.released_at IS NULL
                      AND ((h.subject_type = 'MATCH' AND h.subject_id = m.match_id)
                        OR (h.subject_type = 'USER' AND h.subject_id IN (
                              SELECT o.user_id FROM game.match_players o WHERE o.match_id = m.match_id))))
    AND NOT EXISTS (SELECT 1 FROM game.reports g WHERE g.context_id = m.match_id
                      AND g.status IN ('OPEN', 'TRIAGED'))
    AND NOT EXISTS (SELECT 1 FROM ops.support_requests s WHERE s.context_ids @> ARRAY[m.match_id::text]
                      AND s.status NOT IN ('RESOLVED', 'CLOSED', 'REJECTED'))
    -- no participant keeps it: it is older than 30 days, or each of them has 20 newer matches
    AND NOT EXISTS (
      SELECT 1 FROM game.match_players o
      WHERE o.match_id = m.match_id AND m.ended_at >= now() - interval '30 days'
        AND (SELECT count(*) FROM (
               SELECT 1 FROM game.match_players q JOIN game.matches qm ON qm.match_id = q.match_id
               WHERE q.user_id = o.user_id AND (qm.ended_at, qm.match_id) > (m.ended_at, m.match_id)
               LIMIT 20) newer) < 20);
  DELETE FROM game.rating_history WHERE match_id = ANY(v_ok);
  GET DIAGNOSTICS v_history = ROW_COUNT;
  DELETE FROM game.match_players WHERE match_id = ANY(v_ok);
  GET DIAGNOSTICS v_players = ROW_COUNT;
  DELETE FROM game.matches WHERE match_id = ANY(v_ok);
  GET DIAGNOSTICS v_matches = ROW_COUNT;
  RETURN jsonb_build_object('ids', to_jsonb(v_ok), 'matches', v_matches, 'players', v_players, 'history', v_history);
END $$;

REVOKE ALL ON FUNCTION cleanup.purge_solo_runs(uuid[]), cleanup.purge_matches(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cleanup.purge_solo_runs(uuid[]), cleanup.purge_matches(uuid[]) TO ka_api;

-- Hand the functions to ka_cleanup. The migrator needs membership for that, only for these statements.
GRANT ka_cleanup TO CURRENT_USER;
ALTER FUNCTION cleanup.purge_solo_runs(uuid[]) OWNER TO ka_cleanup;
ALTER FUNCTION cleanup.purge_matches(uuid[]) OWNER TO ka_cleanup;
REVOKE ka_cleanup FROM CURRENT_USER;
REVOKE CREATE ON SCHEMA cleanup FROM ka_cleanup;

-- The API role keeps reading and writing results, but no longer deletes them (DBL-10).
REVOKE DELETE ON game.solo_runs, game.matches, game.match_players, game.rating_history, game.personal_bests,
  game.player_stats, ops.settlement_inbox FROM ka_api;
