-- Retention V3 (Owner approval 2026-12-12, GitHub issue #15, TASKS DBL-15, docs/DATA_RETENTION_POLICY.md).
--
-- Adds two cleanup functions with the V3 history windows next to the 0032 ones, which stay unchanged:
--   * solo history: a player's newest 20 runs, none older than 14 days (0032: 30 days);
--   * match history: a player's newest 20 matches, ranked and friend rooms together, a ranked match no older than
--     14 days and a friend-room match no older than 7 days (0032: 30 days for both).
-- Every other rule is the 0032 rule: settled or cancelled more than 7 days ago (the RESTRICTIVE cleanup_floor
-- policies of 0032 still enforce that), detail already gone, no unrefunded entry, no hold, open report or open support
-- request, topic runs counted in the analytics, and a match only once no participant keeps it.
--
-- Nothing is deleted by this file, and nothing changes when it is applied: the API calls the *_v3 functions only
-- while the release config sets flags.retentionV3, which is off by default and needs Owner + Security approval.
-- Turn the flag on only after the backup, restore and activation gates in docs/DATA_RETENTION_POLICY.md pass.
--
-- Deploy order: after 0032 (the cleanup role and schema). Independent of the prepared 0036: the functions read
-- ops.support_requests only while that table exists.

CREATE FUNCTION cleanup.purge_solo_runs_v3(p_ids uuid[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_rows integer;
  v_ok uuid[];
  v_horizon date := COALESCE((SELECT (last_result->>'horizon')::date FROM analytics.job_state
                              WHERE name = 'topic_answers_detail'), DATE '1970-01-01');
BEGIN
  IF p_ids IS NULL OR cardinality(p_ids) = 0 THEN RETURN 0; END IF;
  IF cardinality(p_ids) > 1000 THEN RAISE EXCEPTION 'at most 1000 runs per call'; END IF;
  SELECT COALESCE(array_agg(r.run_id), '{}') INTO v_ok FROM game.solo_runs r
  WHERE r.run_id = ANY(p_ids)
    -- settled (or cancelled) more than 7 days ago
    AND (r.state = 'CANCELLED' OR (r.state = 'FINISHED' AND r.settled_at IS NOT NULL))
    AND COALESCE(r.settled_at, r.finished_at) < now() - interval '7 days'
    -- past retention: older than 14 days, or the player has 20 newer runs (the count includes runs of any age)
    AND (r.started_at < now() - interval '14 days'
         OR (SELECT count(*) FROM (SELECT 1 FROM game.solo_runs n
               WHERE n.user_id = r.user_id AND (n.started_at, n.run_id) > (r.started_at, r.run_id) LIMIT 20) x) >= 20)
    -- its working detail is gone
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
    -- a topic run is in the analytics: its fact exists, or its day was aggregated
    AND (r.mode <> 'TOPIC' OR EXISTS (SELECT 1 FROM analytics.topic_runs f WHERE f.run_id = r.run_id)
         OR (r.started_at AT TIME ZONE 'Asia/Taipei')::date < v_horizon);
  IF to_regclass('ops.support_requests') IS NOT NULL THEN
    SELECT COALESCE(array_agg(id), '{}') INTO v_ok FROM unnest(v_ok) AS id
    WHERE NOT EXISTS (SELECT 1 FROM ops.support_requests s WHERE s.context_ids @> ARRAY[id::text]
                        AND s.status NOT IN ('RESOLVED', 'CLOSED', 'REJECTED'));
  END IF;
  DELETE FROM game.solo_runs WHERE run_id = ANY(v_ok);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END $$;

CREATE FUNCTION cleanup.purge_matches_v3(p_ids uuid[]) RETURNS jsonb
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
    -- no participant keeps it: it is past its kind's window (ranked 14 days, friend room 7 days), or each of them has
    -- 20 newer matches of either kind
    AND NOT EXISTS (
      SELECT 1 FROM game.match_players o
      WHERE o.match_id = m.match_id
        AND m.ended_at >= now() - CASE WHEN m.kind = 'ROOM' THEN interval '7 days' ELSE interval '14 days' END
        AND (SELECT count(*) FROM (
               SELECT 1 FROM game.match_players q JOIN game.matches qm ON qm.match_id = q.match_id
               WHERE q.user_id = o.user_id AND (qm.ended_at, qm.match_id) > (m.ended_at, m.match_id)
               LIMIT 20) newer) < 20);
  IF to_regclass('ops.support_requests') IS NOT NULL THEN
    SELECT COALESCE(array_agg(id), '{}') INTO v_ok FROM unnest(v_ok) AS id
    WHERE NOT EXISTS (SELECT 1 FROM ops.support_requests s WHERE s.context_ids @> ARRAY[id::text]
                        AND s.status NOT IN ('RESOLVED', 'CLOSED', 'REJECTED'));
  END IF;
  IF to_regclass('game.rating_history') IS NOT NULL THEN
    DELETE FROM game.rating_history WHERE match_id = ANY(v_ok);
    GET DIAGNOSTICS v_history = ROW_COUNT;
  ELSE
    v_history := 0;
  END IF;
  DELETE FROM game.match_players WHERE match_id = ANY(v_ok);
  GET DIAGNOSTICS v_players = ROW_COUNT;
  DELETE FROM game.matches WHERE match_id = ANY(v_ok);
  GET DIAGNOSTICS v_matches = ROW_COUNT;
  RETURN jsonb_build_object('ids', to_jsonb(v_ok), 'matches', v_matches, 'players', v_players, 'history', v_history);
END $$;

REVOKE ALL ON FUNCTION cleanup.purge_solo_runs_v3(uuid[]), cleanup.purge_matches_v3(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cleanup.purge_solo_runs_v3(uuid[]), cleanup.purge_matches_v3(uuid[]) TO ka_api;

-- Hand the functions to ka_cleanup (as 0035 does). The migrator needs membership for that, only for these statements.
GRANT CREATE ON SCHEMA cleanup TO ka_cleanup;
GRANT ka_cleanup TO CURRENT_USER;
ALTER FUNCTION cleanup.purge_solo_runs_v3(uuid[]) OWNER TO ka_cleanup;
ALTER FUNCTION cleanup.purge_matches_v3(uuid[]) OWNER TO ka_cleanup;
REVOKE ka_cleanup FROM CURRENT_USER;
REVOKE CREATE ON SCHEMA cleanup FROM ka_cleanup;
