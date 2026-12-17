-- V8 §4 operations dashboards (docs/DASHBOARDS.md).
--
-- 1. analytics.economy_daily: coins, gems and play credits credited and debited per Taipei day and ledger source,
--    folded incrementally from economy.ledger and economy.play_credit_ledger by id (the API's scheduled job keeps the
--    cursor in analytics.job_state). No player id. Kept two years, like analytics.activity_daily. Reading the ledgers
--    by primary key keeps the job bounded however large they grow; nothing scans them by time.
-- 2. game.profiles(created_at): new players and retention cohorts are counted by sign-up time; the table had no index
--    that leads with it.
--
-- Forward-only and additive. Code deployed before this migration answers the dashboard route without the economy part
-- (services/api/src/services/schema-caps.ts economyDailyAvailable).

CREATE TABLE analytics.economy_daily (
  day          date NOT NULL,
  currency     text NOT NULL CHECK (currency IN ('coins', 'gems', 'credits')),
  source_type  text NOT NULL,
  credited     bigint NOT NULL DEFAULT 0 CHECK (credited >= 0),
  debited      bigint NOT NULL DEFAULT 0 CHECK (debited >= 0),
  entries      int NOT NULL DEFAULT 0 CHECK (entries >= 0),
  PRIMARY KEY (day, currency, source_type)
);

CREATE INDEX profiles_created ON game.profiles (created_at);

ALTER TABLE analytics.economy_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics.economy_daily FORCE ROW LEVEL SECURITY;
CREATE POLICY api_all ON analytics.economy_daily TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON analytics.economy_daily TO ka_api;
