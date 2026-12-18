-- Operations-ready content and progression (docs/OPERATIONS_READY.md, ADR 0034).
--
-- 1. content.release_catalogs: the achievement definitions and the daily/weekly mission pool of a release, published
--    from the CMS together with the rest of the release and immutable like it. A release without a row keeps the
--    built-in definitions (packages/shared/src/achievements.ts) and has no missions.
-- 2. content.release_shop_items: unlock-only items (KI-SHOP-01: achievements, missions, events, codes and mail may
--    grant them, the shop never sells them), the list of acquisition channels shown on the item page, the shop section
--    and the rotation weight.
-- 3. content.release_announcements: home carousel banners and once-per-player login pop-ups, and four more in-app
--    action screens. The action screen check is only widened; no row changes.
-- 4. game.achievement_claims: one row per claimed achievement reward (claim once, evidence of what was paid).
-- 5. game.mission_boards / game.mission_progress / game.mission_events: the missions a player was dealt for a Taipei
--    day or ISO week, their progress (only from settled games, never from the client) and the settlement events
--    already counted.
-- 6. game.player_counters: lifetime counters for the new achievement metrics that player_stats does not hold.
--
-- Every reward goes through economy.ledger / play_credit_ledger / economy.inventory with a unique source id, as
-- before; these tables only record progress and which rewards were claimed. Forward-only and additive. Code deployed
-- before this migration keeps the built-in achievements, sells no unlock-only items and answers FEATURE_UNAVAILABLE
-- for missions (services/api/src/services/schema-caps.ts operationsReadyAvailable).

-- ---------------------------------------------------------------- 1. release catalogs
CREATE TABLE content.release_catalogs (
  release_id text NOT NULL REFERENCES content.releases,
  kind       text NOT NULL CHECK (kind IN ('ACHIEVEMENTS', 'MISSIONS')),
  payload    jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'array'),
  PRIMARY KEY (release_id, kind)
);
CREATE TRIGGER release_catalogs_immutable BEFORE UPDATE OR DELETE ON content.release_catalogs
  FOR EACH ROW EXECUTE FUNCTION content.forbid_content_mutation();

-- ---------------------------------------------------------------- 2. shop items
ALTER TABLE content.release_shop_items
  ADD COLUMN unlock_only boolean NOT NULL DEFAULT false,
  ADD COLUMN acquisition text[] NOT NULL DEFAULT '{}'::text[] CHECK (
    acquisition <@ ARRAY['SHOP', 'ACHIEVEMENT', 'MISSION', 'EVENT', 'REDEEM', 'MAIL', 'STARTER_PACK', 'LEVEL',
                         'REFERRAL']::text[]
  ),
  ADD COLUMN shop_section text CHECK (shop_section IS NULL OR shop_section IN ('PERMANENT', 'ROTATION', 'EVENT', 'BUNDLE')),
  ADD COLUMN rotation_weight smallint CHECK (rotation_weight IS NULL OR rotation_weight BETWEEN 1 AND 100),
  -- an unlock-only item has no price: nothing can sell it
  ADD CONSTRAINT release_shop_items_unlock_only_unpriced CHECK (NOT unlock_only OR (price IS NULL AND currency IS NULL));
-- The price rule is only widened: a default item or an unlock-only item has no price, every other item has one.
ALTER TABLE content.release_shop_items DROP CONSTRAINT release_shop_items_check;
ALTER TABLE content.release_shop_items ADD CONSTRAINT release_shop_items_check CHECK (
  ((is_default OR unlock_only) AND price IS NULL)
  OR (NOT is_default AND NOT unlock_only AND price IS NOT NULL AND currency IS NOT NULL)
);

-- ---------------------------------------------------------------- 3. announcements
ALTER TABLE content.release_announcements
  ADD COLUMN home_banner boolean NOT NULL DEFAULT false,
  -- shown as a dialog once per player at the first launch inside its window
  ADD COLUMN popup boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT release_announcements_popup_ends CHECK (NOT popup OR ends_at IS NOT NULL);
ALTER TABLE content.release_announcements DROP CONSTRAINT release_announcements_action_screen_check;
ALTER TABLE content.release_announcements ADD CONSTRAINT release_announcements_action_screen_check CHECK (
  action_screen IS NULL OR action_screen IN ('SHOP', 'TOPICS', 'BATTLE', 'RANKED', 'CLASSIC', 'MAIL', 'LEADERBOARD',
                                             'ACHIEVEMENTS', 'MISSIONS', 'WARDROBE', 'REDEEM', 'FRIENDS')
);

-- ---------------------------------------------------------------- 4. achievement reward claims
CREATE TABLE game.achievement_claims (
  user_id    uuid NOT NULL REFERENCES game.profiles,
  award_id   text NOT NULL CHECK (award_id ~ '^[a-z0-9_:]{1,64}$'),
  release_id text NOT NULL REFERENCES content.releases,
  -- the reward as defined when it was claimed (coins, credits, gems, items, title)
  reward     jsonb NOT NULL CHECK (jsonb_typeof(reward) = 'object'),
  claimed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, award_id)
);
CREATE TRIGGER achievement_claims_append_only BEFORE UPDATE OR DELETE ON game.achievement_claims
  FOR EACH ROW EXECUTE FUNCTION ops.forbid_mutation();

-- ---------------------------------------------------------------- 5. missions
CREATE TABLE game.mission_boards (
  user_id    uuid NOT NULL REFERENCES game.profiles,
  period_key text NOT NULL CHECK (period_key ~ '^(D:[0-9]{4}-[0-9]{2}-[0-9]{2}|W:[0-9]{4}-W[0-9]{2})$'),
  release_id text NOT NULL REFERENCES content.releases,
  -- the dealt missions as published (id, metric, scope, target, reward), so a later release never changes a board
  missions   jsonb NOT NULL CHECK (jsonb_typeof(missions) = 'array' AND jsonb_array_length(missions) BETWEEN 1 AND 10),
  -- the chest for completing every mission of the board
  chest      jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(chest) = 'object'),
  chest_claimed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, period_key)
);
CREATE INDEX mission_boards_created ON game.mission_boards (created_at);

CREATE TABLE game.mission_progress (
  user_id      uuid NOT NULL,
  period_key   text NOT NULL,
  mission_id   text NOT NULL CHECK (mission_id ~ '^[a-z0-9_-]{1,64}$'),
  progress     int NOT NULL DEFAULT 0 CHECK (progress >= 0),
  completed_at timestamptz,
  claimed_at   timestamptz,
  PRIMARY KEY (user_id, period_key, mission_id),
  FOREIGN KEY (user_id, period_key) REFERENCES game.mission_boards ON DELETE CASCADE,
  CHECK (claimed_at IS NULL OR completed_at IS NOT NULL)
);

-- settled games already counted toward missions (pruned after 30 days like game.stat_events)
CREATE TABLE game.mission_events (
  user_id    uuid NOT NULL,
  event_key  text NOT NULL CHECK (length(event_key) BETWEEN 1 AND 120),
  applied_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, event_key)
);
CREATE INDEX mission_events_applied ON game.mission_events (applied_at);

-- ---------------------------------------------------------------- 6. lifetime counters
CREATE TABLE game.player_counters (
  user_id    uuid NOT NULL REFERENCES game.profiles,
  counter    text NOT NULL CHECK (counter IN ('activeDays', 'loginStreak', 'loginStreakBest', 'lastActiveDay',
                                              'missionsCompleted', 'weeklyMissionsCompleted', 'dailyChests',
                                              'survivalGames', 'streakBreaks')),
  value      bigint NOT NULL DEFAULT 0 CHECK (value >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, counter)
);

-- ---------------------------------------------------------------- access: API runtime role only
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['game.achievement_claims', 'game.mission_boards', 'game.mission_progress',
                           'game.mission_events', 'game.player_counters'] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %s FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('CREATE POLICY api_all ON %s TO ka_api USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;
ALTER TABLE content.release_catalogs ENABLE ROW LEVEL SECURITY;
ALTER TABLE content.release_catalogs FORCE ROW LEVEL SECURITY;
REVOKE ALL ON content.release_catalogs FROM PUBLIC, anon, authenticated;
CREATE POLICY api_all ON content.release_catalogs TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON content.release_catalogs, game.achievement_claims TO ka_api;
GRANT SELECT, INSERT, UPDATE ON game.mission_boards, game.mission_progress, game.player_counters TO ka_api;
GRANT SELECT, INSERT ON game.mission_events TO ka_api;
-- retention of old boards and counted events (services/api/src/jobs/tasks.ts) and account deletion
GRANT DELETE ON game.mission_boards, game.mission_progress, game.mission_events, game.player_counters TO ka_api;
