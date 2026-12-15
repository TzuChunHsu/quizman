-- QuizMan V5 development schema: shared Traditional Chinese content and existing shop ownership.
-- Covers:
--   Part A: Category Survival V2 community candidate answers, idempotent receipts, unique match/account tracking
--   Part B/C: Home Theme manifests (purchases and ownership use the existing economy tables)
--   Part D: Stable numeric exposure IDs, segmented sparse long-term exposure bitmaps, daily selection telemetry

-- 1. Category Survival V2: Community Candidate Answer Storage (A07, A08, A09)
CREATE TABLE IF NOT EXISTS game.cs_candidate_answers (
  candidate_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id text NOT NULL,
  normalized_answer text NOT NULL,
  display_answer text NOT NULL,
  accepted_count integer NOT NULL DEFAULT 1 CHECK (accepted_count >= 0),
  distinct_match_count integer NOT NULL DEFAULT 1 CHECK (distinct_match_count >= 0),
  distinct_account_count integer NOT NULL DEFAULT 1 CHECK (distinct_account_count >= 0),
  distinct_group_hash_count integer NOT NULL DEFAULT 1 CHECK (distinct_group_hash_count >= 0),
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  bank_version integer NOT NULL DEFAULT 1,
  normalization_version text NOT NULL DEFAULT 'default-v1',
  status text NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'NEEDS_REVIEW', 'APPROVED', 'REJECTED', 'MERGED', 'ARCHIVED')),
  canonical_answer_id text,
  review_reason text,
  reviewed_by text,
  reviewed_at timestamptz,
  source_reference text,
  CONSTRAINT cs_candidate_answers_cat_norm_uniq UNIQUE (category_id, normalized_answer)
);

CREATE INDEX IF NOT EXISTS idx_cs_candidate_answers_review_priority
  ON game.cs_candidate_answers (status, distinct_match_count DESC, accepted_count DESC)
  WHERE status IN ('PENDING', 'NEEDS_REVIEW');

-- Idempotent submission receipts with bounded retention (A07, A08)
CREATE TABLE IF NOT EXISTS game.cs_candidate_receipts (
  receipt_key text PRIMARY KEY,
  category_id text NOT NULL,
  normalized_answer text NOT NULL,
  match_id text NOT NULL,
  group_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 days')
);

CREATE INDEX IF NOT EXISTS idx_cs_candidate_receipts_expires_at
  ON game.cs_candidate_receipts (expires_at);

-- Bounded unique-account evidence per candidate (A08: prevents repeated-match inflation of distinct_account_count)
CREATE TABLE IF NOT EXISTS game.cs_candidate_accounts (
  category_id text NOT NULL,
  normalized_answer text NOT NULL,
  account_hash text NOT NULL,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (category_id, normalized_answer, account_hash)
);

-- 2. Anti-Repetition V2: Stable Numeric Exposure IDs (never reused after retirement, D02)
CREATE TABLE IF NOT EXISTS game.fact_family_exposure_ids (
  exposure_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  fact_family_id text NOT NULL UNIQUE,
  retired_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Segmented sparse compressed long-term exposure bitmap per player (D03)
-- Each segment covers 8,192 numeric exposure IDs (segment_id = exposure_id >> 13).
-- Zero rows allocated for brand-new players; atomic bitwise merge via row-locked transaction.
CREATE TABLE IF NOT EXISTS game.player_long_term_exposures (
  user_id uuid NOT NULL,
  segment_id integer NOT NULL CHECK (segment_id >= 0),
  encoding smallint NOT NULL DEFAULT 1 CHECK (encoding IN (1, 2)),
  payload bytea NOT NULL,
  bit_count smallint NOT NULL DEFAULT 0 CHECK (bit_count >= 0 AND bit_count <= 8192),
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, segment_id)
);

CREATE INDEX IF NOT EXISTS idx_player_long_term_exposures_updated
  ON game.player_long_term_exposures (updated_at);

-- 3. Daily aggregated selection telemetry (D04: zero per-selection permanent rows)
CREATE TABLE IF NOT EXISTS game.selection_telemetry_daily (
  day_key date NOT NULL,
  mode text NOT NULL,
  topic_id text NOT NULL DEFAULT '',
  difficulty text NOT NULL DEFAULT 'ALL',
  selection_count integer NOT NULL DEFAULT 0,
  question_picks integer NOT NULL DEFAULT 0,
  exact_repeats integer NOT NULL DEFAULT 0,
  family_repeats integer NOT NULL DEFAULT 0,
  unseen_picks integer NOT NULL DEFAULT 0,
  recent_repeats integer NOT NULL DEFAULT 0,
  fallback_count integer NOT NULL DEFAULT 0,
  pool_exhaustion_count integer NOT NULL DEFAULT 0,
  familiarity_imbalance_bps_sum bigint NOT NULL DEFAULT 0,
  latency_ms_sum bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day_key, mode, topic_id, difficulty)
);

ALTER TABLE content.release_shop_items DROP CONSTRAINT release_shop_items_item_type_check;
ALTER TABLE content.release_shop_items ADD CONSTRAINT release_shop_items_item_type_check CHECK (item_type IN ('avatar', 'frame', 'nameplate', 'profile_background', 'battle_background', 'vs_banner', 'answer_effect', 'victory_animation', 'emote_pack', 'title', 'bundle', 'home_theme'));

-- 4. Home Theme manifests (existing inventory, equipment, catalog and bundle ownership)
CREATE TABLE IF NOT EXISTS economy.home_theme_manifests (
  theme_id text NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  schema_version integer NOT NULL DEFAULT 1,
  min_app_version text NOT NULL DEFAULT '1.0.0',
  rarity text NOT NULL CHECK (rarity IN ('COMMON', 'RARE', 'EPIC', 'LEGENDARY', 'COLLECTOR')),
  acquisition_channel text NOT NULL,
  publish_status text NOT NULL DEFAULT 'DRAFT' CHECK (publish_status IN ('DRAFT', 'PUBLISHED', 'RETIRED')),
  manifest_json jsonb NOT NULL,
  manifest_sha256 text NOT NULL,
  total_asset_bytes integer NOT NULL DEFAULT 0 CHECK (total_asset_bytes >= 0),
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (theme_id, version)
);

-- Forced Row Level Security, least-privilege ka_api policies, and explicit grants
ALTER TABLE game.cs_candidate_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE game.cs_candidate_answers FORCE ROW LEVEL SECURITY;
CREATE POLICY cs_candidate_answers_api ON game.cs_candidate_answers FOR ALL TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON game.cs_candidate_answers TO ka_api;

ALTER TABLE game.cs_candidate_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE game.cs_candidate_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY cs_candidate_receipts_api ON game.cs_candidate_receipts FOR ALL TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, DELETE ON game.cs_candidate_receipts TO ka_api;

ALTER TABLE game.cs_candidate_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE game.cs_candidate_accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY cs_candidate_accounts_api ON game.cs_candidate_accounts FOR ALL TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON game.cs_candidate_accounts TO ka_api;

ALTER TABLE game.fact_family_exposure_ids ENABLE ROW LEVEL SECURITY;
ALTER TABLE game.fact_family_exposure_ids FORCE ROW LEVEL SECURITY;
CREATE POLICY fact_family_exposure_ids_api ON game.fact_family_exposure_ids FOR ALL TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON game.fact_family_exposure_ids TO ka_api;

ALTER TABLE game.player_long_term_exposures ENABLE ROW LEVEL SECURITY;
ALTER TABLE game.player_long_term_exposures FORCE ROW LEVEL SECURITY;
CREATE POLICY player_long_term_exposures_api ON game.player_long_term_exposures FOR ALL TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON game.player_long_term_exposures TO ka_api;

ALTER TABLE game.selection_telemetry_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE game.selection_telemetry_daily FORCE ROW LEVEL SECURITY;
CREATE POLICY selection_telemetry_daily_api ON game.selection_telemetry_daily FOR ALL TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON game.selection_telemetry_daily TO ka_api;

ALTER TABLE economy.home_theme_manifests ENABLE ROW LEVEL SECURITY;
ALTER TABLE economy.home_theme_manifests FORCE ROW LEVEL SECURITY;
CREATE POLICY home_theme_manifests_api ON economy.home_theme_manifests FOR ALL TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON economy.home_theme_manifests TO ka_api;
