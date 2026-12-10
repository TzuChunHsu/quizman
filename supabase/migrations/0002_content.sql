-- Published, immutable content snapshots (plan §06 發布, §08, §08.2). Only the publish service writes here.

CREATE TABLE content.releases (
  release_id      text PRIMARY KEY CHECK (release_id ~ '^[A-Za-z0-9._-]{3,64}$'),
  seq             bigint NOT NULL UNIQUE CHECK (seq > 0),
  manifest_hash   text NOT NULL UNIQUE CHECK (length(manifest_hash) = 64),
  schema_version  int NOT NULL,
  status          text NOT NULL CHECK (status IN ('STAGING', 'VERIFIED', 'FAILED')),
  config          jsonb NOT NULL,
  config_hash     text NOT NULL CHECK (length(config_hash) = 64),
  summary         jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  verified_at     timestamptz
);

-- Single active pointer, changed only by CAS (expected previous release).
CREATE TABLE content.active_release (
  id          smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  release_id  text NOT NULL REFERENCES content.releases(release_id),
  seq         bigint NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text NOT NULL
);
CREATE TABLE content.active_release_history (
  id           bigserial PRIMARY KEY,
  from_release text,
  to_release   text NOT NULL,
  reason       text NOT NULL,
  actor        text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE content.media_versions (
  media_version_id uuid PRIMARY KEY,
  object_key       text NOT NULL UNIQUE,      -- opaque, hash-based key; never contains the answer
  sha256           text NOT NULL CHECK (length(sha256) = 64),
  mime             text NOT NULL CHECK (mime IN ('image/webp', 'image/png', 'image/jpeg')),
  width            int NOT NULL CHECK (width BETWEEN 16 AND 4096),
  height           int NOT NULL CHECK (height BETWEEN 16 AND 4096),
  bytes            int NOT NULL CHECK (bytes BETWEEN 1 AND 2000000),
  alt              text NOT NULL DEFAULT '' CHECK (length(alt) <= 200),
  rights_ref       text NOT NULL,
  review_status    text NOT NULL CHECK (review_status IN ('APPROVED'))
);

-- Immutable question versions (canonical question_id stable across versions).
CREATE TABLE content.question_versions (
  question_version_id uuid PRIMARY KEY,
  question_id         uuid NOT NULL,
  version             int NOT NULL CHECK (version > 0),
  fact_family_id      uuid NOT NULL,
  primary_category    text NOT NULL,
  locale              text NOT NULL,
  region              text NOT NULL,
  explanation         text NOT NULL,
  source_text         text NOT NULL,
  source_url          text,
  license             text NOT NULL,
  valid_from          timestamptz,
  valid_to            timestamptz,
  verified_at         timestamptz NOT NULL,
  reviewer            text NOT NULL,
  UNIQUE (question_id, version)
);

CREATE TABLE content.prompt_versions (
  prompt_version_id   uuid PRIMARY KEY,
  question_version_id uuid NOT NULL REFERENCES content.question_versions,
  prompt_type         text NOT NULL CHECK (prompt_type IN ('TEXT', 'IMAGE', 'IMAGE_TEXT')),
  prompt_text         text,
  media_version_id    uuid REFERENCES content.media_versions,
  instruction_key     text,
  CHECK ((prompt_type = 'TEXT' AND prompt_text IS NOT NULL AND media_version_id IS NULL)
      OR (prompt_type = 'IMAGE' AND media_version_id IS NOT NULL)
      OR (prompt_type = 'IMAGE_TEXT' AND media_version_id IS NOT NULL AND prompt_text IS NOT NULL))
);

CREATE TABLE content.answer_variants (
  variant_id            uuid PRIMARY KEY,
  question_version_id   uuid NOT NULL REFERENCES content.question_versions,
  prompt_version_id     uuid NOT NULL REFERENCES content.prompt_versions,
  answer_mode           text NOT NULL CHECK (answer_mode IN ('MULTIPLE_CHOICE', 'TEXT_ENTRY')),
  difficulty            text NOT NULL CHECK (difficulty IN ('EASY', 'NORMAL', 'HARD')),
  ranked_eligible       boolean NOT NULL DEFAULT false,
  -- TEXT_ENTRY only (private; never sent to clients)
  canonical_answer      text,
  normalization_profile text,
  category_label        text,
  length_hint_kind      text CHECK (length_hint_kind IN ('none', 'range', 'exact')),
  length_min            int,
  length_max            int,
  CHECK ((answer_mode = 'TEXT_ENTRY' AND canonical_answer IS NOT NULL AND normalization_profile IS NOT NULL)
      OR (answer_mode = 'MULTIPLE_CHOICE' AND canonical_answer IS NULL))
);

CREATE TABLE content.variant_options (
  variant_id  uuid NOT NULL REFERENCES content.answer_variants,
  option_id   text NOT NULL CHECK (option_id ~ '^[a-z0-9]{1,16}$'),
  text        text NOT NULL,
  is_correct  boolean NOT NULL,
  PRIMARY KEY (variant_id, option_id)
);
-- exactly one correct option per MC variant
CREATE UNIQUE INDEX variant_one_correct ON content.variant_options (variant_id) WHERE is_correct;

CREATE TABLE content.answer_aliases (
  variant_id uuid NOT NULL REFERENCES content.answer_variants,
  value      text NOT NULL CHECK (length(value) BETWEEN 1 AND 64),
  PRIMARY KEY (variant_id, value)
);
CREATE TABLE content.answer_negatives (
  variant_id uuid NOT NULL REFERENCES content.answer_variants,
  value      text NOT NULL,
  PRIMARY KEY (variant_id, value)
);

-- Per-release membership / candidate pool index (denormalized for selection; no ORDER BY random()).
CREATE TABLE content.release_variants (
  release_id      text NOT NULL REFERENCES content.releases,
  variant_id      uuid NOT NULL REFERENCES content.answer_variants,
  question_id     uuid NOT NULL,
  fact_family_id  uuid NOT NULL,
  answer_mode     text NOT NULL,
  difficulty      text NOT NULL,
  category        text NOT NULL,
  prompt_type     text NOT NULL,
  ranked_eligible boolean NOT NULL,
  locale          text NOT NULL,
  region          text NOT NULL,
  PRIMARY KEY (release_id, variant_id)
);
CREATE INDEX release_variants_pool ON content.release_variants (release_id, answer_mode, locale, region, difficulty, category);

CREATE TABLE content.release_topics (
  release_id     text NOT NULL REFERENCES content.releases,
  topic_id       uuid NOT NULL,
  slug           text NOT NULL,
  name           text NOT NULL,
  description    text NOT NULL DEFAULT '',
  category       text NOT NULL,
  sort           int NOT NULL DEFAULT 0,
  cover_media_id uuid,
  visible_from   timestamptz,
  visible_to     timestamptz,
  answer_modes   text[] NOT NULL CHECK (answer_modes <@ ARRAY['MULTIPLE_CHOICE', 'TEXT_ENTRY']),
  tags           text[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (release_id, topic_id),
  UNIQUE (release_id, slug)
);
CREATE TABLE content.release_topic_variants (
  release_id text NOT NULL,
  topic_id   uuid NOT NULL,
  variant_id uuid NOT NULL,
  PRIMARY KEY (release_id, topic_id, variant_id),
  FOREIGN KEY (release_id, topic_id) REFERENCES content.release_topics,
  FOREIGN KEY (release_id, variant_id) REFERENCES content.release_variants
);
CREATE INDEX release_topic_variants_by_variant ON content.release_topic_variants (release_id, variant_id);

CREATE TABLE content.release_shop_items (
  release_id      text NOT NULL REFERENCES content.releases,
  item_id         text NOT NULL CHECK (item_id ~ '^[a-z0-9_-]{1,64}$'),
  item_type       text NOT NULL CHECK (item_type IN ('avatar', 'frame', 'nameplate', 'profile_background', 'battle_background', 'vs_banner', 'answer_effect', 'victory_animation', 'emote_pack', 'title', 'bundle')),
  name            text NOT NULL,
  description     text NOT NULL DEFAULT '',
  rarity          text NOT NULL CHECK (rarity IN ('common', 'rare', 'epic', 'legendary', 'limited')),
  currency        text CHECK (currency IN ('coins', 'gems')),
  price           bigint CHECK (price IS NULL OR price > 0),
  price_version   int NOT NULL DEFAULT 1,
  asset_id        text NOT NULL,
  sort            int NOT NULL DEFAULT 0,
  available_from  timestamptz,
  available_to    timestamptz,
  is_default      boolean NOT NULL DEFAULT false,
  bundle_items    text[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (release_id, item_id),
  CHECK ((is_default AND price IS NULL) OR (NOT is_default AND price IS NOT NULL AND currency IS NOT NULL))
);

CREATE TABLE content.release_store_skus (
  release_id text NOT NULL REFERENCES content.releases,
  platform   text NOT NULL CHECK (platform IN ('app_store', 'play_store')),
  product_id text NOT NULL,
  gems       bigint NOT NULL CHECK (gems > 0),
  visible    boolean NOT NULL DEFAULT true,
  PRIMARY KEY (release_id, platform, product_id)
);
-- Historic, append-only SKU mapping used for refunds/reconciliation of old purchases.
CREATE TABLE content.store_sku_history (
  platform   text NOT NULL,
  product_id text NOT NULL,
  gems       bigint NOT NULL CHECK (gems > 0),
  first_release text NOT NULL,
  PRIMARY KEY (platform, product_id)
);

CREATE TABLE content.release_announcements (
  release_id text NOT NULL REFERENCES content.releases,
  announcement_id uuid NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  starts_at timestamptz, ends_at timestamptz,
  link_url text CHECK (link_url IS NULL OR link_url ~ '^https://'),
  PRIMARY KEY (release_id, announcement_id)
);

CREATE TABLE content.release_official_offers (
  release_id text NOT NULL REFERENCES content.releases,
  offer_id   text NOT NULL,
  platform   text NOT NULL CHECK (platform IN ('app_store', 'play_store')),
  product_id text NOT NULL,
  display_name text NOT NULL,
  starts_at timestamptz, ends_at timestamptz,
  PRIMARY KEY (release_id, offer_id)
);

-- Emergency denylist — separate from immutable snapshots (plan §07.3).
CREATE TABLE content.revoked_questions (
  question_id uuid PRIMARY KEY,
  reason      text NOT NULL,
  revoked_by  text NOT NULL,
  revoked_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE content.disabled_topic_tiers (
  topic_id    uuid NOT NULL,
  answer_mode text NOT NULL,
  difficulty  text NOT NULL,
  reason      text NOT NULL,
  disabled_by text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (topic_id, answer_mode, difficulty)
);

-- Immutability: published versions can never be updated or deleted.
CREATE TRIGGER qv_immutable BEFORE UPDATE OR DELETE ON content.question_versions FOR EACH ROW EXECUTE FUNCTION ops.forbid_mutation();
CREATE TRIGGER pv_immutable BEFORE UPDATE OR DELETE ON content.prompt_versions FOR EACH ROW EXECUTE FUNCTION ops.forbid_mutation();
CREATE TRIGGER av_immutable BEFORE UPDATE OR DELETE ON content.answer_variants FOR EACH ROW EXECUTE FUNCTION ops.forbid_mutation();
CREATE TRIGGER vo_immutable BEFORE UPDATE OR DELETE ON content.variant_options FOR EACH ROW EXECUTE FUNCTION ops.forbid_mutation();
CREATE TRIGGER mv_immutable BEFORE UPDATE OR DELETE ON content.media_versions FOR EACH ROW EXECUTE FUNCTION ops.forbid_mutation();
