-- Knowledge Arena — base roles & schemas (plan §06, §08 "約束與存取").
-- On Supabase, anon/authenticated already exist; locally we create them so RLS/GRANT tests are meaningful.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  -- runtime role used by the Workers API (via Hyperdrive). Never superuser, never service_role.
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ka_api') THEN CREATE ROLE ka_api NOLOGIN; END IF;
  -- read-only role for ops projection export
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ka_ops_reader') THEN CREATE ROLE ka_ops_reader NOLOGIN; END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS content;
CREATE SCHEMA IF NOT EXISTS game;
CREATE SCHEMA IF NOT EXISTS economy;
CREATE SCHEMA IF NOT EXISTS ops;

-- Private schemas: nothing for anon/authenticated. The mobile app NEVER talks to PostgreSQL directly.
REVOKE ALL ON SCHEMA content, game, economy, ops FROM PUBLIC;
REVOKE ALL ON SCHEMA content, game, economy, ops FROM anon, authenticated;
GRANT USAGE ON SCHEMA content, game, economy, ops TO ka_api;
GRANT USAGE ON SCHEMA ops TO ka_ops_reader;

CREATE OR REPLACE FUNCTION ops.touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;

CREATE OR REPLACE FUNCTION ops.forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'append-only table %: % forbidden', TG_TABLE_NAME, TG_OP; END $$;
