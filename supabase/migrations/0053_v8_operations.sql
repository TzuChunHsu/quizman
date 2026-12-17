-- V8 operations completion (Owner request, 2026-12-17). Forward-only and additive.
--
-- 1. 汪鑽 (gems) as an official reward: reward mail and redemption campaigns may attach gems, with per-campaign
--    budgets and issued counters, exactly like coins. Grants go through economy.ledger (wallet.credit) in the claim or
--    redeem transaction; incoming gems first repay refund debt, as with purchases.
-- 2. Freeze triggers cover every reward column. 0052 replaced game.mail_campaign_freeze() without the 0050 cohort and
--    budget columns, and economy.redeem_campaign_freeze() never covered the 0052 items column. Both are restored here
--    so that what was approved is exactly what runs.
-- 3. ops.operating_mode: the Owner may set the back-office operating mode from the CMS. With no row, the API uses the
--    OPERATING_MODE deploy variable (SINGLE_OWNER when unset). A stored value the API does not know refuses every
--    admin action (fail closed). Every change is audited in ops.audit_log.
--
-- Code deployed before this migration keeps its V7 behaviour (services/api/src/services/schema-caps.ts
-- v8OperationsAvailable): gems cannot be attached and the operating mode comes from the deploy variable only.

-- 1a. reward mail
ALTER TABLE game.mail_campaigns
  ADD COLUMN gems        int NOT NULL DEFAULT 0 CHECK (gems BETWEEN 0 AND 500),
  ADD COLUMN budget_gems bigint CHECK (budget_gems BETWEEN 1 AND 10000000);
ALTER TABLE game.mail_campaigns
  ADD CONSTRAINT mail_campaigns_notice_no_gems CHECK ((kind <> 'NOTICE' AND audience <> 'NOTICE_ALL') OR gems = 0),
  ADD CONSTRAINT mail_campaigns_gem_budget_covers_one CHECK (budget_gems IS NULL OR (gems > 0 AND budget_gems >= gems));
ALTER TABLE game.mail_campaign_spend
  ADD COLUMN gems_paid bigint NOT NULL DEFAULT 0 CHECK (gems_paid >= 0);

CREATE OR REPLACE FUNCTION game.mail_campaign_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'CANCELLED' THEN
    RAISE EXCEPTION 'mail campaign % is cancelled and cannot change', OLD.campaign_id;
  END IF;
  IF OLD.status = 'PUBLISHED' AND (
       NEW.status <> 'CANCELLED'
       OR (NEW.kind, NEW.title, NEW.body, NEW.coins, NEW.credits, NEW.gems, NEW.items, NEW.audience,
           NEW.audience_cutoff, NEW.starts_at, NEW.expires_at, NEW.revision, NEW.publish_request, NEW.published_at,
           NEW.cohort_joined_from, NEW.cohort_joined_to, NEW.cohort_min_level, NEW.budget_coins, NEW.budget_credits,
           NEW.budget_gems)
          IS DISTINCT FROM
          (OLD.kind, OLD.title, OLD.body, OLD.coins, OLD.credits, OLD.gems, OLD.items, OLD.audience,
           OLD.audience_cutoff, OLD.starts_at, OLD.expires_at, OLD.revision, OLD.publish_request, OLD.published_at,
           OLD.cohort_joined_from, OLD.cohort_joined_to, OLD.cohort_min_level, OLD.budget_coins, OLD.budget_credits,
           OLD.budget_gems)) THEN
    RAISE EXCEPTION 'published mail campaign % can only be cancelled', OLD.campaign_id;
  END IF;
  RETURN NEW;
END $$;

-- 1b. redemption campaigns
ALTER TABLE economy.redeem_campaigns
  ADD COLUMN gems        int NOT NULL DEFAULT 0 CHECK (gems BETWEEN 0 AND 500),
  ADD COLUMN budget_gems bigint NOT NULL DEFAULT 0 CHECK (budget_gems BETWEEN 0 AND 10000000),
  ADD COLUMN gems_issued bigint NOT NULL DEFAULT 0 CHECK (gems_issued >= 0);
ALTER TABLE economy.redeem_campaigns DROP CONSTRAINT redeem_campaigns_has_reward;
ALTER TABLE economy.redeem_campaigns
  ADD CONSTRAINT redeem_campaigns_has_reward CHECK (coins > 0 OR credits > 0 OR gems > 0 OR jsonb_array_length(items) > 0);
ALTER TABLE economy.redemptions
  ADD COLUMN gems int NOT NULL DEFAULT 0 CHECK (gems >= 0);

CREATE OR REPLACE FUNCTION economy.redeem_campaign_freeze() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
BEGIN
  IF OLD.status = 'CANCELLED' THEN
    RAISE EXCEPTION 'redeem campaign % is cancelled and cannot change', OLD.campaign_id;
  END IF;
  IF OLD.status <> 'DRAFT' AND (
       (NEW.code_type, NEW.purpose, NEW.title, NEW.description, NEW.coins, NEW.credits, NEW.gems, NEW.items,
        NEW.starts_at, NEW.ends_at, NEW.total_limit, NEW.per_player_limit, NEW.new_player_max_age_days,
        NEW.min_account_age_hours, NEW.budget_coins, NEW.budget_credits, NEW.budget_gems, NEW.revision,
        NEW.code_count, NEW.activate_request, NEW.activated_at, NEW.created_by)
       IS DISTINCT FROM
       (OLD.code_type, OLD.purpose, OLD.title, OLD.description, OLD.coins, OLD.credits, OLD.gems, OLD.items,
        OLD.starts_at, OLD.ends_at, OLD.total_limit, OLD.per_player_limit, OLD.new_player_max_age_days,
        OLD.min_account_age_hours, OLD.budget_coins, OLD.budget_credits, OLD.budget_gems, OLD.revision,
        OLD.code_count, OLD.activate_request, OLD.activated_at, OLD.created_by)
       OR NEW.status = 'DRAFT'
       OR NEW.redeemed_count < OLD.redeemed_count
       OR NEW.coins_issued < OLD.coins_issued
       OR NEW.credits_issued < OLD.credits_issued
       OR NEW.gems_issued < OLD.gems_issued) THEN
    RAISE EXCEPTION 'activated redeem campaign % can only be paused, resumed, cancelled or redeemed', OLD.campaign_id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION economy.redeem_campaign_freeze() FROM PUBLIC, anon, authenticated;

-- 3. operating mode, one row at most
CREATE TABLE ops.operating_mode (
  singleton  boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  mode       text NOT NULL CHECK (mode IN ('SINGLE_OWNER', 'MULTI_APPROVER')),
  changed_by text NOT NULL CHECK (char_length(changed_by) BETWEEN 1 AND 64),
  reason     text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 500),
  changed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE ops.operating_mode ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.operating_mode FORCE ROW LEVEL SECURITY;
REVOKE ALL ON ops.operating_mode FROM PUBLIC, anon, authenticated;
CREATE POLICY api_all ON ops.operating_mode TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON ops.operating_mode TO ka_api;

-- 1c. clawbacks of gem grants keep the same per-player evidence as coins
ALTER TABLE economy.clawback_items
  ADD COLUMN gems_granted   int NOT NULL DEFAULT 0 CHECK (gems_granted >= 0),
  ADD COLUMN gems_recovered int NOT NULL DEFAULT 0 CHECK (gems_recovered >= 0),
  ADD CONSTRAINT clawback_items_gems_check CHECK (gems_recovered <= gems_granted);
