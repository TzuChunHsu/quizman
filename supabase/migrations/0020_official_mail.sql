-- Official mailbox (Owner brand brief 2026-12-11, NEW-MAIL-01..06): official notices, event rewards and maintenance
-- compensation, with optional attachments of 好寶寶貼紙 (coins) and 愛的小手 (play credits). 滿分考卷 (gems, paid) can never
-- be attached.
--
-- How a campaign reaches players:
--   1. The CMS writes a DRAFT through the signed /internal/mail/drafts route. Every edit bumps `revision`.
--   2. Staff request the admin action mail_publish (targetId = campaign id). The API reads the draft itself and puts
--      its revision, amounts and audience into the request params, so approvers approve exactly what will be sent.
--      Execution checks that the revision has not moved; an edit after the request fails the publish.
--   3. Players see a published campaign lazily: there is no fan-out insert per player. A player's row in
--      game.mail_state appears when they first read, claim or archive.
--   4. Claims credit through wallet.credit / grantCredits with source_type MAIL_REWARD and a per-player source id,
--      so a replay, a double tap or two devices can never pay twice (the ledger's unique keys decide).
--
-- Audiences:
--   ALL_REGISTERED  every non-guest, non-deleted profile created at or before audience_cutoff (default: publish time)
--   USER_LIST       exactly the rows in game.mail_recipients (non-guest players only; checked at publish)
--   NOTICE_ALL      everyone, guests included; text only, no attachments (guest policy C, docs/GUEST_POLICY.md)

CREATE TABLE game.mail_campaigns (
  campaign_id      uuid PRIMARY KEY,
  kind             text NOT NULL CHECK (kind IN ('NOTICE', 'EVENT_REWARD', 'MAINTENANCE_COMPENSATION')),
  title            text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 40),
  body             text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  coins            int NOT NULL DEFAULT 0 CHECK (coins BETWEEN 0 AND 5000),
  credits          int NOT NULL DEFAULT 0 CHECK (credits BETWEEN 0 AND 20),
  audience         text NOT NULL CHECK (audience IN ('ALL_REGISTERED', 'USER_LIST', 'NOTICE_ALL')),
  audience_cutoff  timestamptz,
  starts_at        timestamptz,
  expires_at       timestamptz,
  status           text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED', 'CANCELLED')),
  revision         int NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_by       text NOT NULL,
  publish_request  text,
  published_at     timestamptz,
  cancelled_at     timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (audience <> 'NOTICE_ALL' OR (coins = 0 AND credits = 0)),
  CHECK (kind <> 'NOTICE' OR (coins = 0 AND credits = 0)),
  CHECK (expires_at IS NULL OR starts_at IS NULL OR expires_at > starts_at),
  CHECK (status = 'DRAFT' OR (publish_request IS NOT NULL AND published_at IS NOT NULL))
);
CREATE INDEX mail_campaigns_live ON game.mail_campaigns (published_at DESC) WHERE status = 'PUBLISHED';
CREATE TRIGGER mail_campaigns_touch BEFORE UPDATE ON game.mail_campaigns FOR EACH ROW EXECUTE FUNCTION ops.touch_updated_at();

-- What was approved is what players get: once published, only the move to CANCELLED is allowed.
CREATE FUNCTION game.mail_campaign_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'CANCELLED' THEN
    RAISE EXCEPTION 'mail campaign % is cancelled and cannot change', OLD.campaign_id;
  END IF;
  IF OLD.status = 'PUBLISHED' AND (
       NEW.status <> 'CANCELLED'
       OR (NEW.kind, NEW.title, NEW.body, NEW.coins, NEW.credits, NEW.audience, NEW.audience_cutoff, NEW.starts_at,
           NEW.expires_at, NEW.revision, NEW.publish_request, NEW.published_at)
          IS DISTINCT FROM
          (OLD.kind, OLD.title, OLD.body, OLD.coins, OLD.credits, OLD.audience, OLD.audience_cutoff, OLD.starts_at,
           OLD.expires_at, OLD.revision, OLD.publish_request, OLD.published_at)) THEN
    RAISE EXCEPTION 'published mail campaign % can only be cancelled', OLD.campaign_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER mail_campaigns_freeze BEFORE UPDATE ON game.mail_campaigns FOR EACH ROW EXECUTE FUNCTION game.mail_campaign_freeze();

CREATE TABLE game.mail_recipients (
  campaign_id  uuid NOT NULL REFERENCES game.mail_campaigns ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES game.profiles,
  PRIMARY KEY (campaign_id, user_id)
);
CREATE INDEX mail_recipients_user ON game.mail_recipients (user_id);

CREATE TABLE game.mail_state (
  campaign_id  uuid NOT NULL REFERENCES game.mail_campaigns,
  user_id      uuid NOT NULL REFERENCES game.profiles,
  read_at      timestamptz,
  claimed_at   timestamptz,
  archived_at  timestamptz,
  claim_result jsonb,
  PRIMARY KEY (campaign_id, user_id)
);
CREATE INDEX mail_state_user ON game.mail_state (user_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['game.mail_campaigns', 'game.mail_recipients', 'game.mail_state'] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %s FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('CREATE POLICY api_all ON %s TO ka_api USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;
-- Drafts may be replaced as a whole (recipient lists), never after publishing (the freeze trigger and the service).
GRANT SELECT, INSERT, UPDATE ON game.mail_campaigns, game.mail_state TO ka_api;
GRANT SELECT, INSERT, DELETE ON game.mail_recipients TO ka_api;

-- The officialMail flag gets a kill switch like every other feature flag (set_flag; disabling needs no approval).
ALTER TABLE ops.runtime_flags DROP CONSTRAINT runtime_flags_flag_check;
ALTER TABLE ops.runtime_flags ADD CONSTRAINT runtime_flags_flag_check CHECK (flag IN (
  'purchases', 'revive', 'ranked', 'rankedText', 'rooms', 'emotes', 'officialOffers', 'creditExchange', 'maintenance',
  'classic', 'topic', 'officialMail'));
