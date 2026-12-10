-- Least-privilege grants + RLS everywhere (plan §08 "約束與存取", T01-04).
-- anon/authenticated: NO access to any game schema. ka_api: DML only where needed; never DDL.

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT schemaname, tablename FROM pg_tables WHERE schemaname IN ('content', 'game', 'economy', 'ops') LOOP
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', r.schemaname, r.tablename);
    EXECUTE format('ALTER TABLE %I.%I FORCE ROW LEVEL SECURITY', r.schemaname, r.tablename);
    EXECUTE format('REVOKE ALL ON %I.%I FROM PUBLIC, anon, authenticated', r.schemaname, r.tablename);
    -- ka_api is the trusted server role; a permissive policy scoped to that role only.
    EXECUTE format('CREATE POLICY api_all ON %I.%I TO ka_api USING (true) WITH CHECK (true)', r.schemaname, r.tablename);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA game TO ka_api;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA economy TO ka_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ops TO ka_api;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA content TO ka_api;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA content, game, economy, ops TO ka_api;

-- Ledgers & audit are append-only even for the API role.
REVOKE UPDATE, DELETE ON economy.ledger, economy.play_credit_ledger, ops.audit_log FROM ka_api;

-- ops reader sees only the projection feed.
GRANT SELECT ON ops.projection_outbox TO ka_ops_reader;
CREATE POLICY reader_projection ON ops.projection_outbox FOR SELECT TO ka_ops_reader USING (true);
