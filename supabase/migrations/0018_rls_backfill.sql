-- RLS everywhere (0006, plan §08 "約束與存取", T01-04), restored for tables added after 0006.
-- 0011 (economy.early_refunds) and 0013 (game.player_stats, game.stat_events, game.player_awards) created tables
-- without enabling and forcing row level security. anon/authenticated never had grants on them, so nothing was
-- exposed, but the invariant that every table in these schemas has forced RLS and a ka_api-only policy did not hold.
-- ka_api keeps exactly the table privileges it had; this adds the policy those privileges now need.
-- ops.db.test.ts checks every table in content/game/economy/ops so a later migration cannot miss it again.

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['economy.early_refunds', 'game.player_stats', 'game.stat_events', 'game.player_awards'] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %s FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('CREATE POLICY api_all ON %s TO ka_api USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;
