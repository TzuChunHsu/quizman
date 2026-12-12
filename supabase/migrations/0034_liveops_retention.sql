-- LIVEOPS-03. Expired ad evidence only. The API never acquires a table DELETE privilege.
CREATE INDEX ad_sessions_created ON economy.ad_sessions(created_at);
CREATE INDEX store_transactions_created ON economy.store_transactions(created_at);
GRANT SELECT, DELETE ON economy.ad_sessions TO ka_cleanup;
CREATE POLICY cleanup_read ON economy.ad_sessions FOR SELECT TO ka_cleanup USING (true);
CREATE POLICY cleanup_delete ON economy.ad_sessions FOR DELETE TO ka_cleanup USING (true);
CREATE POLICY cleanup_floor ON economy.ad_sessions AS RESTRICTIVE FOR DELETE TO ka_cleanup
  USING (created_at < now() - interval '90 days' AND expires_at < now()
    AND greatest(verified_at, claimed_at, created_at) < now() - interval '90 days');

CREATE FUNCTION cleanup.purge_ad_sessions(batch_size integer) RETURNS integer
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
      AND NOT EXISTS (SELECT 1 FROM ops.support_requests s WHERE s.status NOT IN ('RESOLVED','CLOSED','REJECTED')
                       AND s.context_ids && ARRAY[a.session_id::text,x.ref])
    ORDER BY a.created_at LIMIT batch_size
  )
  DELETE FROM economy.ad_sessions a USING candidates c WHERE a.session_id=c.session_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION cleanup.purge_ad_sessions(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cleanup.purge_ad_sessions(integer) TO ka_api;
GRANT CREATE ON SCHEMA cleanup TO ka_cleanup;
GRANT ka_cleanup TO CURRENT_USER;
ALTER FUNCTION cleanup.purge_ad_sessions(integer) OWNER TO ka_cleanup;
REVOKE ka_cleanup FROM CURRENT_USER;
REVOKE CREATE ON SCHEMA cleanup FROM ka_cleanup;
