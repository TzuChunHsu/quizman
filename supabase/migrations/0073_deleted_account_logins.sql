-- Sign-in data of deleted accounts (Owner 2026-12-31, ADR 0050, docs/ACCOUNT_DELETION_BOUNDARY.md): 14 days after a
-- player deleted the account, the Supabase Auth user goes too, with its email address, linked providers and sessions.
-- Until then the same sign-in method finds the deleted account and is refused; afterwards it starts a new account.
--
-- The game API gets no right on the auth schema. It can only call one function, and the function takes no user id: it
-- finds the accounts itself and holds the age.
--
-- Unlike the other cleanup functions this one keeps the migration role as its owner. On Supabase that role may delete
-- from auth.users but may not pass the right on, so ka_cleanup cannot hold it.
--
-- Deploy order: after 0072. The API checks for the function before calling it. No row is touched by this file itself.

CREATE FUNCTION cleanup.forget_deleted_logins(p_limit integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_users uuid[];
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 1000 THEN RAISE EXCEPTION 'limit must be 1 to 1000'; END IF;
  -- a database without Supabase Auth (local development, tests)
  IF to_regclass('auth.users') IS NULL THEN RETURN 0; END IF;

  -- a restored backup brings the sign-in data back; it is found again here, because a deletion job stays for good
  SELECT array_agg(u.id) INTO v_users FROM (
    SELECT a.id FROM ops.account_deletion_jobs j
    JOIN game.profiles p ON p.user_id = j.user_id
    JOIN auth.users a ON a.id = j.user_id
    WHERE j.status = 'COMPLETED' AND p.deleted_at < now() - interval '14 days'
      AND NOT EXISTS (SELECT 1 FROM ops.data_holds h WHERE h.released_at IS NULL
                        AND h.subject_type = 'USER' AND h.subject_id = j.user_id)
    ORDER BY p.deleted_at LIMIT p_limit) u;
  IF v_users IS NULL THEN RETURN 0; END IF;

  -- these two hold a user id, an address or a provider token without a foreign key
  IF to_regclass('auth.flow_state') IS NOT NULL THEN
    DELETE FROM auth.flow_state WHERE user_id = ANY(v_users);
  END IF;
  IF to_regclass('auth.audit_log_entries') IS NOT NULL THEN
    DELETE FROM auth.audit_log_entries WHERE payload->>'actor_id' = ANY(v_users::text[]);
  END IF;
  -- identities, sessions, refresh tokens and one-time codes go with the user (ON DELETE CASCADE)
  DELETE FROM auth.users WHERE id = ANY(v_users);
  RETURN cardinality(v_users);
END $$;

REVOKE ALL ON FUNCTION cleanup.forget_deleted_logins(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cleanup.forget_deleted_logins(integer) TO ka_api;
