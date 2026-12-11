-- OPTIONAL, NOT a game migration (never applied by pnpm db:migrate or the bundle).
-- Use only if the Owner decides to host the Directus CMS database inside the quizman-staging Supabase project instead
-- of a separate project (docs/OWNER_SETUP_REQUIRED.md, step C2). A separate project keeps the CMS one step further
-- from the game data and is the recommended choice.
--
-- Creates a login role that owns one schema `directus` and has no rights on content, game, economy or ops.
-- The password is set afterwards in the SQL editor, never stored in the repository:
--   ALTER ROLE quizman_directus WITH PASSWORD '<generated, ≥ 32 characters>';
-- then delete that snippet from the SQL editor history.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'quizman_directus') THEN
    CREATE ROLE quizman_directus LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
      CONNECTION LIMIT 10;
  END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS directus AUTHORIZATION quizman_directus;
ALTER ROLE quizman_directus SET search_path = directus;
ALTER ROLE quizman_directus SET statement_timeout = '60s';

-- Belt and braces: nothing in the game schemas, even if a later grant goes to PUBLIC by mistake.
REVOKE ALL ON SCHEMA content, game, economy, ops FROM quizman_directus;
REVOKE ALL ON ALL TABLES IN SCHEMA content, game, economy, ops FROM quizman_directus;
REVOKE CREATE ON SCHEMA public FROM quizman_directus;

-- Check: every row must be false.
SELECT n.nspname AS schema, has_schema_privilege('quizman_directus', n.oid, 'USAGE') AS can_use
FROM pg_namespace n WHERE n.nspname IN ('content', 'game', 'economy', 'ops');
