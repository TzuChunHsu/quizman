-- Removes three tables that the game neither reads nor writes (Owner decisions 2026-12-12 #3 and #4, request 2027-01-01):
--  1. game.rating_history. Since 0031 the ranked summary (peak, streaks, wins and losses) lives on game.ratings and
--     each player's rating change on game.match_players; settlement writes no rating_history row.
--  2. ops.support_requests. Since 0031 support is by e-mail (hello@codegi.org); the API creates no ticket.
--  3. ops.archive_batches. Answers stopped being archived to R2 in 0030; the API could only read the table.
-- The cleanup functions of 0032 and 0034 are replaced by the same rules without the first two. Those of 0038 look for
-- the tables first and stay as they are.
--
-- Safety: the first block stops the migration, and changes nothing, when a rating_history row has no matching rating
-- change on match_players, when a rating summary is lower than its history peak, when a ticket is still open, or when an
-- archive is recorded. In production all three tables were empty on 2027-01-01.

DO $$
DECLARE bad bigint;
BEGIN
  SELECT count(*) INTO bad FROM game.rating_history h
  LEFT JOIN game.match_players mp ON mp.match_id = h.match_id AND mp.user_id = h.user_id
  WHERE mp.rating_delta IS DISTINCT FROM h.delta OR mp.rating_before IS DISTINCT FROM h.before
     OR mp.rating_after IS DISTINCT FROM h.after;
  IF bad > 0 THEN RAISE EXCEPTION '0075: % rating_history rows have no equal change on match_players', bad; END IF;
  SELECT count(*) INTO bad FROM (
    SELECT h.user_id, h.season_id, h.answer_mode, max(greatest(h.before, h.after)) AS peak
    FROM game.rating_history h GROUP BY 1, 2, 3) x
  JOIN game.ratings r USING (user_id, season_id, answer_mode)
  WHERE COALESCE(r.peak_rating, r.rating) < x.peak;
  IF bad > 0 THEN RAISE EXCEPTION '0075: % rating summaries are below their history peak', bad; END IF;
  SELECT count(*) INTO bad FROM ops.support_requests WHERE status NOT IN ('RESOLVED', 'CLOSED', 'REJECTED');
  IF bad > 0 THEN RAISE EXCEPTION '0075: % support tickets are still open; close them first', bad; END IF;
  SELECT count(*) INTO bad FROM ops.archive_batches;
  IF bad > 0 THEN RAISE EXCEPTION '0075: % answer archives are recorded; check their files first', bad; END IF;
END $$;

-- The migrator needs membership of ka_cleanup to replace its functions, and CREATE on the schema meanwhile.
GRANT CREATE ON SCHEMA cleanup TO ka_cleanup;
GRANT ka_cleanup TO CURRENT_USER;

CREATE OR REPLACE FUNCTION cleanup.purge_solo_runs(p_ids uuid[]) RETURNS integer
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
    AND (r.state = 'CANCELLED' OR (r.state = 'FINISHED' AND r.settled_at IS NOT NULL))
    AND COALESCE(r.settled_at, r.finished_at) < now() - interval '7 days'
    AND (r.started_at < now() - interval '30 days'
         OR (SELECT count(*) FROM (SELECT 1 FROM game.solo_runs n
               WHERE n.user_id = r.user_id AND (n.started_at, n.run_id) > (r.started_at, r.run_id) LIMIT 20) x) >= 20)
    AND NOT EXISTS (SELECT 1 FROM game.solo_question_plan q WHERE q.run_id = r.run_id)
    AND NOT EXISTS (SELECT 1 FROM game.solo_answers a WHERE a.run_id = r.run_id)
    AND NOT EXISTS (SELECT 1 FROM economy.entry_spends s WHERE s.run_id = r.run_id AND r.state = 'CANCELLED'
                      AND s.refunded_at IS NULL AND s.free_spent + s.reserve_spent > 0)
    AND NOT EXISTS (SELECT 1 FROM ops.data_holds h WHERE h.released_at IS NULL
                      AND ((h.subject_type = 'SOLO_RUN' AND h.subject_id = r.run_id)
                        OR (h.subject_type = 'USER' AND h.subject_id = r.user_id)))
    AND NOT EXISTS (SELECT 1 FROM game.reports g WHERE g.context_id = r.run_id
                      AND g.status IN ('OPEN', 'TRIAGED'))
    AND (r.mode <> 'TOPIC' OR EXISTS (SELECT 1 FROM analytics.topic_runs f WHERE f.run_id = r.run_id)
         OR (r.started_at AT TIME ZONE 'Asia/Taipei')::date < v_horizon);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END $$;

CREATE OR REPLACE FUNCTION cleanup.purge_matches(p_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_ok uuid[];
  v_players integer;
  v_matches integer;
BEGIN
  IF p_ids IS NULL OR cardinality(p_ids) = 0 THEN
    RETURN jsonb_build_object('ids', '[]'::jsonb, 'matches', 0, 'players', 0, 'history', 0);
  END IF;
  IF cardinality(p_ids) > 1000 THEN RAISE EXCEPTION 'at most 1000 matches per call'; END IF;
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
    AND NOT EXISTS (
      SELECT 1 FROM game.match_players o
      WHERE o.match_id = m.match_id AND m.ended_at >= now() - interval '30 days'
        AND (SELECT count(*) FROM (
               SELECT 1 FROM game.match_players q JOIN game.matches qm ON qm.match_id = q.match_id
               WHERE q.user_id = o.user_id AND (qm.ended_at, qm.match_id) > (m.ended_at, m.match_id)
               LIMIT 20) newer) < 20);
  DELETE FROM game.match_players WHERE match_id = ANY(v_ok);
  GET DIAGNOSTICS v_players = ROW_COUNT;
  DELETE FROM game.matches WHERE match_id = ANY(v_ok);
  GET DIAGNOSTICS v_matches = ROW_COUNT;
  RETURN jsonb_build_object('ids', to_jsonb(v_ok), 'matches', v_matches, 'players', v_players, 'history', 0);
END $$;

-- 0034's ad session purge, the same rules without the ticket table.
CREATE OR REPLACE FUNCTION cleanup.purge_ad_sessions(batch_size integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF batch_size IS NULL OR batch_size NOT BETWEEN 1 AND 5000 THEN
    RAISE EXCEPTION 'invalid ad cleanup batch size';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('ka.lifecycle.purge',0)) THEN RETURN 0; END IF;
  WITH candidates AS (
    SELECT a.session_id FROM economy.ad_sessions a
    CROSS JOIN LATERAL (SELECT coalesce(a.context->>'id', a.context->>'runId') AS ref) x
    WHERE a.created_at < now() - interval '90 days' AND a.expires_at < now()
      AND greatest(a.verified_at, a.claimed_at, a.created_at) < now() - interval '90 days'
      AND NOT EXISTS (SELECT 1 FROM ops.data_holds h WHERE h.released_at IS NULL AND
         ((h.subject_type='USER' AND h.subject_id=a.user_id) OR h.subject_id::text=x.ref))
      AND NOT EXISTS (SELECT 1 FROM game.reports r WHERE r.status IN ('OPEN','TRIAGED')
                       AND r.context_id::text IN (a.session_id::text,x.ref))
    ORDER BY a.created_at LIMIT batch_size
  )
  DELETE FROM economy.ad_sessions a USING candidates c WHERE a.session_id=c.session_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

REVOKE ka_cleanup FROM CURRENT_USER;
REVOKE CREATE ON SCHEMA cleanup FROM ka_cleanup;

-- Dropping a table drops its policies, triggers, indexes and grants with it.
DROP TABLE game.rating_history;
DROP TABLE ops.support_requests;
DROP TABLE ops.archive_batches;
