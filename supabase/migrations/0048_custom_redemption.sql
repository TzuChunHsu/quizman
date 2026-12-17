-- Custom redemption codes (ADR 0027, docs/REDEMPTION.md). Self-issued promotional codes that grant only free value:
-- 好寶寶貼紙 (coins) and 愛的小手 (play credits). Paid currency (gems), store products and store offer codes are never
-- granted here; App Store and Google Play offers stay with the stores (provider_offers / RevenueCat).
--
-- Lifecycle:
--   1. The CMS writes a DRAFT through the signed /internal/redeem/drafts route (revision bumps on every edit).
--      A PUBLIC campaign has one reusable code; a GENERATED campaign gets single-use codes in batches through
--      /internal/redeem/campaigns/:id/codes. Only keyed HMAC digests (key_version, digest) are stored. Raw codes are
--      returned once to the requesting CMS user and are never written to this database, logs, audit or idempotency rows.
--   2. Staff request the admin action redeem_activate; the API reads the draft itself (revision, rewards, limits,
--      budget, code count) into the request params, so approvers approve exactly what will run.
--   3. Players redeem through POST /v1/me/redeem. One transaction locks the campaign row, checks status, window,
--      eligibility, total and per-player limits and budget, consumes the code, writes the redemption, credits the
--      ledger (source REDEEM, source id = redemption id) and bumps the counters. redeem_pause takes the same row lock,
--      so a pause that commits first wins every later redemption.
--   4. The flag flags.customRedeem (default false) and the REDEMPTION_HMAC_KEYS secret gate the route; production
--      activation needs separate Owner authorization.
--
-- Additive only: new tables, a widened runtime-flag check. Nothing here touches existing rows.

CREATE TABLE economy.redeem_campaigns (
  campaign_id             uuid PRIMARY KEY,
  code_type               text NOT NULL CHECK (code_type IN ('PUBLIC', 'GENERATED')),
  purpose                 text NOT NULL CHECK (purpose IN ('EVENT', 'NEW_PLAYER', 'COMMUNITY', 'PARTNER', 'COMPENSATION')),
  title                   text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 40),
  description             text NOT NULL DEFAULT '' CHECK (char_length(description) <= 500),
  coins                   int NOT NULL DEFAULT 0 CHECK (coins BETWEEN 0 AND 5000),
  credits                 int NOT NULL DEFAULT 0 CHECK (credits BETWEEN 0 AND 20),
  starts_at               timestamptz,
  ends_at                 timestamptz,
  total_limit             int CHECK (total_limit IS NULL OR total_limit BETWEEN 1 AND 1000000),
  per_player_limit        int NOT NULL DEFAULT 1 CHECK (per_player_limit BETWEEN 1 AND 10),
  new_player_max_age_days int CHECK (new_player_max_age_days IS NULL OR new_player_max_age_days BETWEEN 1 AND 365),
  min_account_age_hours   int NOT NULL DEFAULT 0 CHECK (min_account_age_hours BETWEEN 0 AND 8760),
  budget_coins            bigint NOT NULL DEFAULT 0 CHECK (budget_coins BETWEEN 0 AND 100000000),
  budget_credits          bigint NOT NULL DEFAULT 0 CHECK (budget_credits BETWEEN 0 AND 1000000),
  status                  text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'ACTIVE', 'PAUSED', 'CANCELLED')),
  revision                int NOT NULL DEFAULT 1 CHECK (revision >= 1),
  code_count              int NOT NULL DEFAULT 0 CHECK (code_count >= 0),
  redeemed_count          int NOT NULL DEFAULT 0 CHECK (redeemed_count >= 0),
  coins_issued            bigint NOT NULL DEFAULT 0 CHECK (coins_issued >= 0),
  credits_issued          bigint NOT NULL DEFAULT 0 CHECK (credits_issued >= 0),
  created_by              text NOT NULL,
  activate_request        text,
  activated_at            timestamptz,
  paused_at               timestamptz,
  cancelled_at            timestamptz,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  CHECK (coins > 0 OR credits > 0),
  CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at > starts_at),
  CHECK (coins = 0 OR budget_coins >= coins),
  CHECK (credits = 0 OR budget_credits >= credits),
  -- the database itself refuses over-issuance, whatever the API does
  CHECK (total_limit IS NULL OR redeemed_count <= total_limit),
  CHECK (coins_issued <= budget_coins),
  CHECK (credits_issued <= budget_credits),
  CHECK (code_type <> 'GENERATED' OR redeemed_count <= code_count),
  CHECK (purpose <> 'NEW_PLAYER' OR new_player_max_age_days IS NOT NULL),
  CHECK (status IN ('DRAFT', 'CANCELLED') OR (activate_request IS NOT NULL AND activated_at IS NOT NULL))
);
CREATE INDEX redeem_campaigns_live ON economy.redeem_campaigns (activated_at DESC) WHERE status IN ('ACTIVE', 'PAUSED');
CREATE TRIGGER redeem_campaigns_touch BEFORE UPDATE ON economy.redeem_campaigns
  FOR EACH ROW EXECUTE FUNCTION ops.touch_updated_at();

-- What was approved is what runs: after activation only status, pause/cancel times and the counters move, and a
-- cancelled campaign never changes again.
CREATE FUNCTION economy.redeem_campaign_freeze() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
BEGIN
  IF OLD.status = 'CANCELLED' THEN
    RAISE EXCEPTION 'redeem campaign % is cancelled and cannot change', OLD.campaign_id;
  END IF;
  IF OLD.status <> 'DRAFT' AND (
       (NEW.code_type, NEW.purpose, NEW.title, NEW.description, NEW.coins, NEW.credits, NEW.starts_at, NEW.ends_at,
        NEW.total_limit, NEW.per_player_limit, NEW.new_player_max_age_days, NEW.min_account_age_hours,
        NEW.budget_coins, NEW.budget_credits, NEW.revision, NEW.code_count, NEW.activate_request, NEW.activated_at,
        NEW.created_by)
       IS DISTINCT FROM
       (OLD.code_type, OLD.purpose, OLD.title, OLD.description, OLD.coins, OLD.credits, OLD.starts_at, OLD.ends_at,
        OLD.total_limit, OLD.per_player_limit, OLD.new_player_max_age_days, OLD.min_account_age_hours,
        OLD.budget_coins, OLD.budget_credits, OLD.revision, OLD.code_count, OLD.activate_request, OLD.activated_at,
        OLD.created_by)
       OR NEW.status = 'DRAFT'
       OR NEW.redeemed_count < OLD.redeemed_count
       OR NEW.coins_issued < OLD.coins_issued
       OR NEW.credits_issued < OLD.credits_issued) THEN
    RAISE EXCEPTION 'activated redeem campaign % can only be paused, resumed, cancelled or redeemed', OLD.campaign_id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION economy.redeem_campaign_freeze() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER redeem_campaigns_freeze BEFORE UPDATE ON economy.redeem_campaigns
  FOR EACH ROW EXECUTE FUNCTION economy.redeem_campaign_freeze();

-- Keyed digests only (HMAC-SHA256 under a versioned dedicated key). A PUBLIC campaign has exactly one reusable row;
-- every GENERATED row is single-use. The primary key makes one code text mean one campaign.
CREATE TABLE economy.redeem_codes (
  key_version  smallint NOT NULL CHECK (key_version >= 1),
  digest       text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
  campaign_id  uuid NOT NULL REFERENCES economy.redeem_campaigns,
  batch_id     uuid NOT NULL,
  single_use   boolean NOT NULL,
  used_count   int NOT NULL DEFAULT 0 CHECK (used_count >= 0 AND (NOT single_use OR used_count <= 1)),
  disabled_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (key_version, digest)
);
CREATE INDEX redeem_codes_campaign ON economy.redeem_codes (campaign_id, batch_id);
CREATE UNIQUE INDEX redeem_codes_one_public ON economy.redeem_codes (campaign_id) WHERE NOT single_use;

-- Per-player use count: the row is the per-player limit's lock, so two devices of one player serialise here.
CREATE TABLE economy.redeem_player_counts (
  campaign_id  uuid NOT NULL REFERENCES economy.redeem_campaigns,
  user_id      uuid NOT NULL REFERENCES game.profiles,
  uses         int NOT NULL CHECK (uses BETWEEN 1 AND 10),
  PRIMARY KEY (campaign_id, user_id)
);

-- One row per successful redemption; append-only financial record (the ledger rows point at redemption_id).
CREATE TABLE economy.redemptions (
  redemption_id  uuid PRIMARY KEY,
  campaign_id    uuid NOT NULL REFERENCES economy.redeem_campaigns,
  user_id        uuid NOT NULL REFERENCES game.profiles,
  key_version    smallint NOT NULL,
  code_digest    text NOT NULL CHECK (code_digest ~ '^[0-9a-f]{64}$'),
  single_use     boolean NOT NULL,
  coins          int NOT NULL CHECK (coins >= 0),
  credits        int NOT NULL CHECK (credits >= 0),
  credit_result  jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (key_version, code_digest) REFERENCES economy.redeem_codes (key_version, digest)
);
CREATE INDEX redemptions_user ON economy.redemptions (user_id, created_at DESC);
CREATE INDEX redemptions_campaign ON economy.redemptions (campaign_id, created_at);
-- a single-use code can be consumed by one redemption only, even if a counter were wrong
CREATE UNIQUE INDEX redemptions_single_use_code ON economy.redemptions (key_version, code_digest) WHERE single_use;
CREATE TRIGGER redemptions_append_only BEFORE UPDATE OR DELETE ON economy.redemptions
  FOR EACH ROW EXECUTE FUNCTION ops.forbid_mutation();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['economy.redeem_campaigns', 'economy.redeem_codes', 'economy.redeem_player_counts',
                           'economy.redemptions'] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %s FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('CREATE POLICY api_all ON %s TO ka_api USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON economy.redeem_campaigns, economy.redeem_codes, economy.redeem_player_counts TO ka_api;
GRANT SELECT, INSERT ON economy.redemptions TO ka_api;

-- customRedeem gets the same disable-only kill switch as every other feature flag.
ALTER TABLE ops.runtime_flags DROP CONSTRAINT runtime_flags_flag_check;
ALTER TABLE ops.runtime_flags ADD CONSTRAINT runtime_flags_flag_check CHECK (flag IN (
  'purchases', 'revive', 'ranked', 'rankedText', 'rooms', 'emotes', 'officialOffers', 'creditExchange', 'maintenance',
  'classic', 'topic', 'officialMail', 'customRedeem'));
