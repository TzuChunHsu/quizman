-- 2026Q4 data lifecycle (docs/DATA_RETENTION_POLICY.md, TASKS LIVEOPS-03): 每週補給 progress of deleted players.
-- 0034 already purges ad sessions older than 90 days. This file adds one more cleanup function owned by ka_cleanup
-- (the 0032 role). The game API still has no DELETE on any economy table; it can only call the function, and the
-- function deletes only rows of players whose account is deleted. Supply progress is not money and not needed for
-- any audit; ledger rows keep only the pseudonymous id, as before.
--
-- Deploy order: after 0034. The API checks for the function before calling it; without this file the job step
-- reports that the migration is missing and changes nothing. No row is touched by this file itself.

GRANT SELECT, DELETE ON economy.supply_progress TO ka_cleanup;
GRANT SELECT ON game.profiles TO ka_cleanup;

CREATE POLICY cleanup_read ON economy.supply_progress FOR SELECT TO ka_cleanup USING (true);
CREATE POLICY cleanup_delete ON economy.supply_progress FOR DELETE TO ka_cleanup USING (true);
-- the floor holds even if the function were changed: only deleted players' rows
CREATE POLICY cleanup_floor ON economy.supply_progress AS RESTRICTIVE FOR DELETE TO ka_cleanup
  USING (EXISTS (SELECT 1 FROM game.profiles p WHERE p.user_id = supply_progress.user_id
                   AND p.deleted_at IS NOT NULL));

DO $$
BEGIN
  -- game.profiles has row security in some deployments; give the cleanup role a read policy where it does
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'game' AND c.relname = 'profiles' AND c.relrowsecurity)
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'game' AND tablename = 'profiles'
                       AND policyname = 'cleanup_read') THEN
    CREATE POLICY cleanup_read ON game.profiles FOR SELECT TO ka_cleanup USING (true);
  END IF;
END $$;

-- Deletes the 每週補給 progress of the given players whose account is deleted. Returns how many rows went.
CREATE FUNCTION cleanup.forget_deleted_supply(p_users uuid[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_rows integer;
BEGIN
  IF p_users IS NULL OR cardinality(p_users) = 0 THEN RETURN 0; END IF;
  IF cardinality(p_users) > 1000 THEN RAISE EXCEPTION 'at most 1000 players per call'; END IF;
  DELETE FROM economy.supply_progress s
  WHERE s.user_id = ANY(p_users)
    AND EXISTS (SELECT 1 FROM game.profiles p WHERE p.user_id = s.user_id AND p.deleted_at IS NOT NULL);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END $$;

REVOKE ALL ON FUNCTION cleanup.forget_deleted_supply(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cleanup.forget_deleted_supply(uuid[]) TO ka_api;

-- Hand the function to ka_cleanup, as 0032 does: membership only for these statements, CREATE only meanwhile.
GRANT CREATE ON SCHEMA cleanup TO ka_cleanup;
GRANT ka_cleanup TO CURRENT_USER;
ALTER FUNCTION cleanup.forget_deleted_supply(uuid[]) OWNER TO ka_cleanup;
REVOKE ka_cleanup FROM CURRENT_USER;
REVOKE CREATE ON SCHEMA cleanup FROM ka_cleanup;
