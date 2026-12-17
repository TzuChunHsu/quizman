-- Daily and monthly active players (takeover spec §7, LiveOps dashboard).
--
-- Until now the server could not count active players: profiles keep no activity time, topic analytics only covers
-- topic runs, and runs and matches are deleted 7 to 30 days after settlement (Retention V3). This migration adds the
-- smallest exact source:
--
-- 1. analytics.player_activity_days: one row per player and Taipei day on which they started a solo run (any mode)
--    or played a match (ranked, friend room or Category Survival). It holds no score, answer or device data. Rows are
--    kept 35 days, enough for a 30-day window, then deleted by the API's scheduled job; an account deletion removes
--    the player's rows at once.
-- 2. analytics.activity_daily: the per-day aggregate (DAU, WAU, MAU, with the guest share). No player id. Kept two
--    years.
--
-- A figure is EXACT only when every day of its window lies on or after tracked_from, the first day whose sources were
-- still complete when tracking began (runs and matches are never deleted before 7 days after settlement, so the job's
-- first run backfills 6 earlier days). Until then the figure is a lower bound and is marked estimated.
--
-- Forward-only and additive. Code deployed before this migration skips the job (services/api/src/services/
-- schema-caps.ts activityAvailable).

CREATE TABLE analytics.player_activity_days (
  day      date NOT NULL,
  user_id  uuid NOT NULL,
  guest    boolean NOT NULL,          -- the account was a guest when its first activity of that day was recorded
  PRIMARY KEY (day, user_id)
);
CREATE INDEX player_activity_days_user ON analytics.player_activity_days (user_id);

CREATE TABLE analytics.activity_daily (
  day           date PRIMARY KEY,
  dau           int NOT NULL CHECK (dau >= 0),
  dau_guests    int NOT NULL CHECK (dau_guests BETWEEN 0 AND dau),
  wau           int NOT NULL CHECK (wau >= dau),
  mau           int NOT NULL CHECK (mau >= wau),
  mau_guests    int NOT NULL CHECK (mau_guests BETWEEN 0 AND mau),
  dau_exact     boolean NOT NULL,
  wau_exact     boolean NOT NULL,
  mau_exact     boolean NOT NULL,
  tracked_from  date NOT NULL,
  computed_at   timestamptz NOT NULL DEFAULT now()
);

-- the job reads runs by start time; game.solo_runs had no index that leads with it
CREATE INDEX solo_runs_started ON game.solo_runs (started_at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['analytics.player_activity_days', 'analytics.activity_daily'] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY api_all ON %s TO ka_api USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON analytics.player_activity_days, analytics.activity_daily TO ka_api;
