-- Reward mailbox V2 (takeover spec §6): targeted campaigns, campaign budgets and claim history.
--
-- 1. A new audience, COHORT, reaches registered players chosen by profile facts the server already keeps:
--      * account created inside [cohort_joined_from, cohort_joined_to) (either end may be open),
--      * level at least cohort_min_level.
--    (The server keeps no per-player activity time, and this migration does not add one: a "returning players"
--    cohort would need a new write on every request.)
--    It also keeps the anti-farming rule of every broadcast: the account existed at or before audience_cutoff.
--    Guests are never in a cohort (guest policy C keeps admin-sent value for registered players, as ALL_REGISTERED).
-- 2. budget_coins / budget_credits cap what one campaign can ever pay out in total. Claims of a budgeted campaign lock
--    its row in game.mail_campaign_spend, so the cap holds under any number of concurrent claims; once the next claim
--    would pass the budget it is refused and nothing is paid. Campaigns without a budget never touch that table, so
--    a global mail keeps its lock-free claim path.
-- 3. The freeze trigger now covers the new columns: what was approved is what players get.
--
-- Forward-only and additive. Code deployed before this migration keeps the V1 behaviour (services/api/src/services/
-- schema-caps.ts mailTargetingAvailable); a draft that uses COHORT or a budget is refused with FEATURE_UNAVAILABLE.

ALTER TABLE game.mail_campaigns
  ADD COLUMN cohort_joined_from  timestamptz,
  ADD COLUMN cohort_joined_to    timestamptz,
  ADD COLUMN cohort_min_level    int CHECK (cohort_min_level BETWEEN 1 AND 1000),
  ADD COLUMN budget_coins        bigint CHECK (budget_coins BETWEEN 1 AND 100000000),
  ADD COLUMN budget_credits      bigint CHECK (budget_credits BETWEEN 1 AND 1000000);

ALTER TABLE game.mail_campaigns DROP CONSTRAINT mail_campaigns_audience_check;
ALTER TABLE game.mail_campaigns ADD CONSTRAINT mail_campaigns_audience_check
  CHECK (audience IN ('ALL_REGISTERED', 'ALL_PLAYERS', 'USER_LIST', 'NOTICE_ALL', 'COHORT'));

ALTER TABLE game.mail_campaigns ADD CONSTRAINT mail_campaigns_cohort_check CHECK (
  CASE WHEN audience = 'COHORT'
    THEN (cohort_joined_from IS NOT NULL OR cohort_joined_to IS NOT NULL OR cohort_min_level IS NOT NULL)
         AND (cohort_joined_from IS NULL OR cohort_joined_to IS NULL OR cohort_joined_to > cohort_joined_from)
    ELSE cohort_joined_from IS NULL AND cohort_joined_to IS NULL AND cohort_min_level IS NULL
  END);

-- A budget smaller than one player's attachment could never pay anyone; a budget on a currency the mail does not
-- carry means nothing. Both are mistakes, so they cannot be stored.
ALTER TABLE game.mail_campaigns ADD CONSTRAINT mail_campaigns_budget_check CHECK (
  (budget_coins IS NULL OR (coins > 0 AND budget_coins >= coins))
  AND (budget_credits IS NULL OR (credits > 0 AND budget_credits >= credits)));

CREATE TABLE game.mail_campaign_spend (
  campaign_id   uuid PRIMARY KEY REFERENCES game.mail_campaigns,
  coins_paid    bigint NOT NULL DEFAULT 0 CHECK (coins_paid >= 0),
  credits_paid  bigint NOT NULL DEFAULT 0 CHECK (credits_paid >= 0),
  claims        int NOT NULL DEFAULT 0 CHECK (claims >= 0),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE game.mail_campaign_spend ENABLE ROW LEVEL SECURITY;
ALTER TABLE game.mail_campaign_spend FORCE ROW LEVEL SECURITY;
REVOKE ALL ON game.mail_campaign_spend FROM PUBLIC, anon, authenticated;
CREATE POLICY api_all ON game.mail_campaign_spend TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON game.mail_campaign_spend TO ka_api;

-- Claim history (GET /v1/me/mail/history): newest claims first, one player at a time.
CREATE INDEX mail_state_claimed ON game.mail_state (user_id, claimed_at DESC, campaign_id) WHERE claimed_at IS NOT NULL;

CREATE OR REPLACE FUNCTION game.mail_campaign_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'CANCELLED' THEN
    RAISE EXCEPTION 'mail campaign % is cancelled and cannot change', OLD.campaign_id;
  END IF;
  IF OLD.status = 'PUBLISHED' AND (
       NEW.status <> 'CANCELLED'
       OR (NEW.kind, NEW.title, NEW.body, NEW.coins, NEW.credits, NEW.audience, NEW.audience_cutoff, NEW.starts_at,
           NEW.expires_at, NEW.revision, NEW.publish_request, NEW.published_at, NEW.cohort_joined_from,
           NEW.cohort_joined_to, NEW.cohort_min_level, NEW.budget_coins, NEW.budget_credits)
          IS DISTINCT FROM
          (OLD.kind, OLD.title, OLD.body, OLD.coins, OLD.credits, OLD.audience, OLD.audience_cutoff, OLD.starts_at,
           OLD.expires_at, OLD.revision, OLD.publish_request, OLD.published_at, OLD.cohort_joined_from,
           OLD.cohort_joined_to, OLD.cohort_min_level, OLD.budget_coins, OLD.budget_credits)) THEN
    RAISE EXCEPTION 'published mail campaign % can only be cancelled', OLD.campaign_id;
  END IF;
  RETURN NEW;
END $$;
