-- Login role for hosted environments (Supabase quizman-staging, later production) and lock-down of the migration ledger.
--
-- ka_api stays a NOLOGIN group role that holds the runtime privileges (0001, 0006, 0018). The API connects through
-- Cloudflare Hyperdrive as quizman_api, which only inherits ka_api. Nothing here sets a password: the Owner sets it in
-- the Supabase SQL editor and stores the same value only in the Hyperdrive configuration (docs/OWNER_SETUP_REQUIRED.md).
-- Until a password is set the role cannot log in.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'quizman_api') THEN
    CREATE ROLE quizman_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT
      CONNECTION LIMIT 40;
  END IF;
END $$;

-- ka_api is the privilege group only: nobody signs in as it directly.
ALTER ROLE ka_api NOLOGIN;
GRANT ka_api TO quizman_api;

-- Bound runaway work per session. The API's longest statements are the bounded cron batches (jobs/tasks.ts).
ALTER ROLE quizman_api SET statement_timeout = '15s';
ALTER ROLE quizman_api SET lock_timeout = '5s';
ALTER ROLE quizman_api SET idle_in_transaction_session_timeout = '20s';

-- Nobody but the database owner may create objects in public (default since PostgreSQL 15; stated for older clusters).
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- The migration ledger lives in public. On Supabase, default privileges in public grant new tables to the API roles
-- (anon, authenticated, service_role). Take that away and turn on RLS with no policy, so only the owner sees it.
DO $$
DECLARE r text;
BEGIN
  REVOKE ALL ON public.schema_migrations FROM PUBLIC;
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'ka_api', 'ka_ops_reader'] LOOP
    IF to_regrole(r) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON public.schema_migrations FROM %I', r);
    END IF;
  END LOOP;
  ALTER TABLE public.schema_migrations ENABLE ROW LEVEL SECURITY;
END $$;
