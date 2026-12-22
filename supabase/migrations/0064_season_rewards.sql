-- Season-end ranked rewards (Owner 2026-12-21). The season rollover writes one row per player with what their highest
-- tier earned; the player opens it once. The row is the receipt, so a later config change never alters it.
CREATE TABLE game.season_rewards (
  season_id   uuid NOT NULL REFERENCES game.seasons (season_id),
  user_id     uuid NOT NULL,
  answer_mode text NOT NULL,
  tier        text NOT NULL,
  peak_rating int NOT NULL,
  final_rating int NOT NULL,
  games       int NOT NULL,
  wins        int NOT NULL,
  coins       int NOT NULL CHECK (coins >= 0),
  gems        int NOT NULL CHECK (gems >= 0),
  items       text[] NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now(),
  claimed_at  timestamptz,
  PRIMARY KEY (season_id, user_id)
);
CREATE INDEX season_rewards_open ON game.season_rewards (user_id) WHERE claimed_at IS NULL;
ALTER TABLE game.season_rewards ENABLE ROW LEVEL SECURITY;
ALTER TABLE game.season_rewards FORCE ROW LEVEL SECURITY;
REVOKE ALL ON game.season_rewards FROM PUBLIC;
CREATE POLICY api_all ON game.season_rewards TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON game.season_rewards TO ka_api;

-- the season's frame and nameplate are obtained this way only
ALTER TABLE content.release_shop_items DROP CONSTRAINT release_shop_items_acquisition_check;
ALTER TABLE content.release_shop_items ADD CONSTRAINT release_shop_items_acquisition_check CHECK (
  acquisition <@ ARRAY['SHOP', 'ACHIEVEMENT', 'MISSION', 'EVENT', 'REDEEM', 'MAIL', 'STARTER_PACK', 'LEVEL',
                       'REFERRAL', 'SEASON']::text[]
);
