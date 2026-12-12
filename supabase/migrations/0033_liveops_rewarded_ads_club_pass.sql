-- 2026Q4 rebrand and economy rework (docs/ECONOMY_REWORK_2026Q4.md, docs/ADS_AND_IAP_INTEGRATION_STATUS.md).
-- Adds four tables and changes nothing that exists. No row is updated or deleted.
--
--  1. economy.ad_sessions: one row per rewarded-ad view (or club-pass ad-free ticket). The reward is paid once, when
--     the session is CLAIMED, under a unique ledger source; a provider callback can mark it VERIFIED only once
--     (provider_tx_id is unique). Placements are fixed in the CHECK below: rewarded only, never banner, interstitial,
--     app-open or mid-question.
--  2. economy.club_passes: QuizMan 俱樂部月卡, a non-renewing 30-day pass bought as a store product. One row per store
--     transaction (source_id unique). A refund marks it REFUNDED; the daily 汪鑽 stop the same day.
--  3. economy.store_grants: what a bundle store product granted besides its 汪鑽 (靈感, items, pass), written once per
--     store transaction so a refund reverses exactly that, whatever the config says later.
--  4. economy.supply_progress: 每週補給 (7-day supply) position per player.
--
-- Deploy order: deploy the API first. It checks for economy.ad_sessions before using any of these tables; without
-- them every new feature answers FEATURE_UNAVAILABLE and the rest of the game runs as before. Then apply this file.
-- Retention: ad sessions are kept like other reward records (each paid reward also has its ledger row); a bounded
-- purge of sessions older than 90 days is listed in docs/TASKS.md (LIVEOPS-03) and needs a restrictive DELETE policy.

CREATE TABLE economy.ad_sessions (
  session_id     uuid PRIMARY KEY,
  user_id        uuid NOT NULL,
  placement      text NOT NULL CHECK (placement IN ('reviveClassic', 'sparksRecharge', 'resultCoinsDouble',
                                                    'shopDailyGems', 'shopFreeCoins')),
  method         text NOT NULL CHECK (method IN ('AD', 'TICKET')),
  provider       text NOT NULL CHECK (provider IN ('mock', 'admob', 'ticket')),
  status         text NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'VERIFIED', 'CLAIMED', 'EXPIRED')),
  context        jsonb NOT NULL DEFAULT '{}'::jsonb,
  day_key        text NOT NULL,
  provider_tx_id text UNIQUE,
  reward         jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  verified_at    timestamptz,
  claimed_at     timestamptz,
  CHECK (status <> 'CLAIMED' OR (verified_at IS NOT NULL AND claimed_at IS NOT NULL)),
  CHECK (method <> 'TICKET' OR provider = 'ticket')
);
CREATE INDEX ad_sessions_user_placement ON economy.ad_sessions (user_id, placement, created_at DESC);

CREATE TABLE economy.club_passes (
  pass_id     uuid PRIMARY KEY,
  user_id     uuid NOT NULL,
  source_id   text NOT NULL UNIQUE,
  starts_at   timestamptz NOT NULL,
  ends_at     timestamptz NOT NULL,
  status      text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REFUNDED')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  refunded_at timestamptz,
  CHECK (ends_at > starts_at),
  CHECK ((status = 'REFUNDED') = (refunded_at IS NOT NULL))
);
CREATE INDEX club_passes_user_active ON economy.club_passes (user_id, ends_at DESC) WHERE status = 'ACTIVE';

CREATE TABLE economy.store_grants (
  platform             text NOT NULL,
  store_transaction_id text NOT NULL,
  environment          text NOT NULL,
  user_id              uuid NOT NULL,
  product_id           text NOT NULL,
  kind                 text NOT NULL CHECK (kind IN ('STARTER', 'CLUB_PASS')),
  credits              int NOT NULL DEFAULT 0 CHECK (credits >= 0),
  item_ids             text[] NOT NULL DEFAULT '{}',
  pass_id              uuid REFERENCES economy.club_passes (pass_id),
  over_limit           boolean NOT NULL DEFAULT false,
  created_at           timestamptz NOT NULL DEFAULT now(),
  reversed_at          timestamptz,
  PRIMARY KEY (platform, store_transaction_id, environment)
);
CREATE INDEX store_grants_user_product ON economy.store_grants (user_id, product_id);

CREATE TABLE economy.supply_progress (
  user_id      uuid PRIMARY KEY,
  cycle        int NOT NULL DEFAULT 1 CHECK (cycle >= 1),
  claimed_days int NOT NULL DEFAULT 0 CHECK (claimed_days BETWEEN 0 AND 7),
  last_day_key text,
  updated_at   timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ad_sessions', 'club_passes', 'store_grants', 'supply_progress'] LOOP
    EXECUTE format('ALTER TABLE economy.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE economy.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON economy.%I FROM PUBLIC', t);
    EXECUTE format('CREATE POLICY api_all ON economy.%I TO ka_api USING (true) WITH CHECK (true)', t);
    -- money records: the runtime role reads, inserts and updates status; it never deletes
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON economy.%I TO ka_api', t);
  END LOOP;
END $$;
DO $$
BEGIN
  IF to_regrole('anon') IS NOT NULL THEN
    REVOKE ALL ON economy.ad_sessions, economy.club_passes, economy.store_grants, economy.supply_progress FROM anon;
  END IF;
  IF to_regrole('authenticated') IS NOT NULL THEN
    REVOKE ALL ON economy.ad_sessions, economy.club_passes, economy.store_grants, economy.supply_progress
      FROM authenticated;
  END IF;
END $$;
