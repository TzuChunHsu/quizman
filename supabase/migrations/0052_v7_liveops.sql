-- V7 live-ops and customization (Owner V7 specification, 2026-12-17). Forward-only and additive.
--
-- 1. Category Survival V3 candidate evidence: per-candidate counts of how players accepted the answer (unanimous vote,
--    majority vote, or unchallenged in Challenge mode). Unchallenged acceptance is weak evidence and is never counted
--    as agreement. Nothing is auto-published; the counts only order the CMS review queue.
-- 2. game.nickname_changes: one row per nickname change under the V7 rename rules (free or paid, or an admin reset).
--    It stores no nickname text (data minimization): only the kind, the price charged and the idempotency key. The paid
--    charge itself is in economy.ledger under source NICKNAME_CHANGE, in the same transaction.
-- 3. game.appearance_presets: up to 10 saved outfits per player (config experience.wardrobe.presetLimit bounds what
--    the API accepts). Items are re-validated against ownership and the published catalog every time a preset is
--    applied, so a preset never grants anything.
-- 4. Unified rewards (V7 §4): reward mail and redemption campaigns may attach cosmetic items (at most 5 item ids,
--    validated by the API against the published shop catalog). A campaign may now hand out items alone.
--
-- Code deployed before this migration keeps its V6 behaviour (services/api/src/services/schema-caps.ts
-- v7LiveOpsAvailable).

ALTER TABLE game.cs_candidate_answers
  ADD COLUMN evidence_unanimous    int NOT NULL DEFAULT 0 CHECK (evidence_unanimous >= 0),
  ADD COLUMN evidence_majority     int NOT NULL DEFAULT 0 CHECK (evidence_majority >= 0),
  ADD COLUMN evidence_unchallenged int NOT NULL DEFAULT 0 CHECK (evidence_unchallenged >= 0);

CREATE TABLE game.nickname_changes (
  change_id       uuid PRIMARY KEY,
  user_id         uuid NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('FREE', 'PAID', 'ADMIN_RESET')),
  currency        text CHECK (currency IN ('coins', 'gems')),
  price           int NOT NULL DEFAULT 0 CHECK (price >= 0),
  idempotency_key text CHECK (idempotency_key IS NULL OR char_length(idempotency_key) BETWEEN 8 AND 128),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'PAID') = (price > 0)),
  CHECK (kind <> 'PAID' OR currency IS NOT NULL)
);
CREATE INDEX nickname_changes_user ON game.nickname_changes (user_id, created_at DESC);
CREATE UNIQUE INDEX nickname_changes_idem ON game.nickname_changes (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE game.appearance_presets (
  user_id    uuid NOT NULL,
  preset_no  smallint NOT NULL CHECK (preset_no BETWEEN 1 AND 10),
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 16),
  items      jsonb NOT NULL CHECK (jsonb_typeof(items) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, preset_no)
);

ALTER TABLE game.mail_campaigns
  ADD COLUMN items jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) <= 5);
-- notices stay free of value
ALTER TABLE game.mail_campaigns
  ADD CONSTRAINT mail_campaigns_notice_no_items CHECK ((kind <> 'NOTICE' AND audience <> 'NOTICE_ALL') OR items = '[]'::jsonb);

-- what was approved is what players get: the published mail's items are frozen like its amounts
CREATE OR REPLACE FUNCTION game.mail_campaign_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'CANCELLED' THEN
    RAISE EXCEPTION 'mail campaign % is cancelled and cannot change', OLD.campaign_id;
  END IF;
  IF OLD.status = 'PUBLISHED' AND (
       NEW.status <> 'CANCELLED'
       OR (NEW.kind, NEW.title, NEW.body, NEW.coins, NEW.credits, NEW.items, NEW.audience, NEW.audience_cutoff,
           NEW.starts_at, NEW.expires_at, NEW.revision, NEW.publish_request, NEW.published_at)
          IS DISTINCT FROM
          (OLD.kind, OLD.title, OLD.body, OLD.coins, OLD.credits, OLD.items, OLD.audience, OLD.audience_cutoff,
           OLD.starts_at, OLD.expires_at, OLD.revision, OLD.publish_request, OLD.published_at)) THEN
    RAISE EXCEPTION 'published mail campaign % can only be cancelled', OLD.campaign_id;
  END IF;
  RETURN NEW;
END $$;

ALTER TABLE economy.redeem_campaigns
  ADD COLUMN items jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) <= 5);

-- a campaign may hand out items alone: replace the "coins or credits" rule with "coins, credits or items"
DO $$
DECLARE c text;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'economy.redeem_campaigns'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) = 'CHECK (((coins > 0) OR (credits > 0)))'
  LOOP
    EXECUTE format('ALTER TABLE economy.redeem_campaigns DROP CONSTRAINT %I', c);
  END LOOP;
END $$;
ALTER TABLE economy.redeem_campaigns
  ADD CONSTRAINT redeem_campaigns_has_reward CHECK (coins > 0 OR credits > 0 OR jsonb_array_length(items) > 0);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['game.nickname_changes', 'game.appearance_presets'] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY api_all ON %s TO ka_api USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;
-- nickname changes are append-only evidence; an account deletion removes the player's rows through the API's role
GRANT SELECT, INSERT, DELETE ON game.nickname_changes TO ka_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON game.appearance_presets TO ka_api;
