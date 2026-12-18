-- Social system: permanent friend codes, friends, friend requests, presence, room invitations and the
-- 好友集結大作戰 referral campaign (ADR 0033, docs/SOCIAL_SYSTEM.md). Forward-only and additive.
--
-- * Blocking reuses game.blocks (0003); there is no second block table.
-- * Friend codes are immutable and never reused: the row stays when the account is deleted (the profile is
--   anonymised, not removed) and the lookup skips deleted profiles.
-- * Referral rewards are paid only through the official mailbox (USER_LIST mail campaigns that the Owner published
--   with budgets through mail_publish); this migration adds no new currency path. game.referral_rewards makes every
--   reward unique per (campaign, player, reward key) in the database.
-- * Code deployed before this migration answers FEATURE_UNAVAILABLE for every social route
--   (services/api/src/services/schema-caps.ts socialAvailable); flags.friends and flags.referrals default off.

-- ---------------------------------------------------------------- friend codes
CREATE TABLE game.friend_codes (
  user_id    uuid PRIMARY KEY REFERENCES game.profiles,
  -- 8 characters from a 31-symbol alphabet without 0/O/1/I/L; stored upper case, compared upper case
  code       text NOT NULL UNIQUE CHECK (code ~ '^[A-HJKMNP-Z2-9]{8}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER friend_codes_immutable BEFORE UPDATE OR DELETE ON game.friend_codes
  FOR EACH ROW EXECUTE FUNCTION ops.forbid_mutation();

-- ---------------------------------------------------------------- privacy settings
CREATE TABLE game.social_settings (
  user_id            uuid PRIMARY KEY REFERENCES game.profiles,
  allow_requests     boolean NOT NULL DEFAULT true,
  allow_room_invites boolean NOT NULL DEFAULT true,
  show_presence      boolean NOT NULL DEFAULT true,
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER social_settings_touch BEFORE UPDATE ON game.social_settings
  FOR EACH ROW EXECUTE FUNCTION ops.touch_updated_at();

-- ---------------------------------------------------------------- friend requests and friendships
CREATE TABLE game.friend_requests (
  request_id uuid PRIMARY KEY,
  from_user  uuid NOT NULL REFERENCES game.profiles,
  to_user    uuid NOT NULL REFERENCES game.profiles,
  status     text NOT NULL DEFAULT 'PENDING'
             CHECK (status IN ('PENDING', 'ACCEPTED', 'REJECTED', 'CANCELLED', 'EXPIRED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  CHECK (from_user <> to_user),
  CHECK ((status = 'PENDING') = (decided_at IS NULL))
);
-- one open request per pair, whichever side sent it (a reciprocal request accepts the open one instead)
CREATE UNIQUE INDEX friend_requests_one_open ON game.friend_requests
  (least(from_user, to_user), greatest(from_user, to_user)) WHERE status = 'PENDING';
CREATE INDEX friend_requests_incoming ON game.friend_requests (to_user, created_at DESC) WHERE status = 'PENDING';
CREATE INDEX friend_requests_outgoing ON game.friend_requests (from_user, created_at DESC) WHERE status = 'PENDING';
CREATE INDEX friend_requests_decided ON game.friend_requests (decided_at) WHERE status <> 'PENDING';

CREATE TABLE game.friendships (
  user_lo    uuid NOT NULL REFERENCES game.profiles,
  user_hi    uuid NOT NULL REFERENCES game.profiles,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_lo, user_hi),
  CHECK (user_lo < user_hi)
);
CREATE INDEX friendships_hi ON game.friendships (user_hi);

-- ---------------------------------------------------------------- presence (bounded TTL, throttled writes)
-- The API writes at most one row update per player per social.presenceWriteIntervalS and readers treat a row older
-- than social.presenceTtlS as offline, so presence never costs a write per heartbeat.
CREATE TABLE game.presence (
  user_id uuid PRIMARY KEY REFERENCES game.profiles,
  state   text NOT NULL CHECK (state IN ('ONLINE', 'IN_GAME')),
  seen_at timestamptz NOT NULL
);

-- ---------------------------------------------------------------- friend room invitations (short lived)
CREATE TABLE game.friend_invitations (
  invitation_id uuid PRIMARY KEY,
  from_user     uuid NOT NULL REFERENCES game.profiles,
  to_user       uuid NOT NULL REFERENCES game.profiles,
  room_id       uuid NOT NULL,
  room_code     text NOT NULL CHECK (room_code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  status        text NOT NULL DEFAULT 'SENT' CHECK (status IN ('SENT', 'ACCEPTED', 'DECLINED')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  CHECK (from_user <> to_user),
  CHECK (expires_at > created_at)
);
CREATE UNIQUE INDEX friend_invitations_one_per_room ON game.friend_invitations (from_user, to_user, room_id);
CREATE INDEX friend_invitations_incoming ON game.friend_invitations (to_user, expires_at DESC);
CREATE INDEX friend_invitations_expiry ON game.friend_invitations (expires_at);

-- ---------------------------------------------------------------- referral campaign (好友集結大作戰)
CREATE TABLE game.referral_campaigns (
  campaign_id           uuid PRIMARY KEY,
  title                 text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 40),
  rules_text            text NOT NULL DEFAULT '' CHECK (char_length(rules_text) <= 4000),
  status                text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'ACTIVE', 'SUSPENDED', 'ENDED')),
  starts_at             timestamptz NOT NULL,
  ends_at               timestamptz NOT NULL,
  -- qualification of an invitee (server-settled games after binding)
  qualify_min_games     int NOT NULL DEFAULT 3 CHECK (qualify_min_games BETWEEN 1 AND 50),
  qualify_min_days      int NOT NULL DEFAULT 2 CHECK (qualify_min_days BETWEEN 1 AND 14),
  qualify_window_days   int NOT NULL DEFAULT 30 CHECK (qualify_window_days BETWEEN 1 AND 90),
  -- caps and anti-abuse
  max_rewarded_invites  int NOT NULL DEFAULT 50 CHECK (max_rewarded_invites BETWEEN 1 AND 1000),
  review_binds_per_day  int NOT NULL DEFAULT 10 CHECK (review_binds_per_day BETWEEN 1 AND 1000),
  -- rewards: published USER_LIST mail campaigns (checked when the activation is requested and again when paid)
  invitee_mail_campaign uuid REFERENCES game.mail_campaigns,
  milestones            jsonb NOT NULL DEFAULT '[]'::jsonb
                        CHECK (jsonb_typeof(milestones) = 'array' AND jsonb_array_length(milestones) <= 10),
  revision              int NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_by            text NOT NULL,
  activate_request      text,
  activated_at          timestamptz,
  ended_at              timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CHECK (status = 'DRAFT' OR (activate_request IS NOT NULL AND activated_at IS NOT NULL)),
  CHECK (qualify_min_days <= qualify_min_games)
);
-- at most one campaign runs (or is paused) at a time, so a binding always knows which campaign it belongs to
CREATE UNIQUE INDEX referral_campaigns_one_live ON game.referral_campaigns ((true))
  WHERE status IN ('ACTIVE', 'SUSPENDED');
CREATE TRIGGER referral_campaigns_touch BEFORE UPDATE ON game.referral_campaigns
  FOR EACH ROW EXECUTE FUNCTION ops.touch_updated_at();

-- What was approved is what runs: after activation only the status (and its timestamps) may change, it never goes back
-- to DRAFT and an ENDED campaign never changes again.
CREATE FUNCTION game.referral_campaign_freeze() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'referral campaign % was activated and cannot be deleted', OLD.campaign_id;
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'ENDED' THEN
    RAISE EXCEPTION 'referral campaign % has ended and cannot change', OLD.campaign_id;
  END IF;
  IF OLD.status <> 'DRAFT' AND (
       NEW.status = 'DRAFT'
       OR (NEW.title, NEW.rules_text, NEW.starts_at, NEW.ends_at, NEW.qualify_min_games, NEW.qualify_min_days,
           NEW.qualify_window_days, NEW.max_rewarded_invites, NEW.review_binds_per_day, NEW.invitee_mail_campaign,
           NEW.milestones, NEW.revision, NEW.created_by, NEW.activate_request, NEW.activated_at)
          IS DISTINCT FROM
          (OLD.title, OLD.rules_text, OLD.starts_at, OLD.ends_at, OLD.qualify_min_games, OLD.qualify_min_days,
           OLD.qualify_window_days, OLD.max_rewarded_invites, OLD.review_binds_per_day, OLD.invitee_mail_campaign,
           OLD.milestones, OLD.revision, OLD.created_by, OLD.activate_request, OLD.activated_at)) THEN
    RAISE EXCEPTION 'activated referral campaign % can only change status', OLD.campaign_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER referral_campaigns_freeze BEFORE UPDATE OR DELETE ON game.referral_campaigns
  FOR EACH ROW EXECUTE FUNCTION game.referral_campaign_freeze();

-- ---------------------------------------------------------------- referral bindings (one inviter per player)
CREATE TABLE game.referral_bindings (
  invitee_id   uuid PRIMARY KEY REFERENCES game.profiles,
  inviter_id   uuid NOT NULL REFERENCES game.profiles,
  campaign_id  uuid REFERENCES game.referral_campaigns,
  bound_at     timestamptz NOT NULL,
  status       text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'QUALIFIED', 'REVIEW', 'REJECTED', 'VOID')),
  qualified_at timestamptz,
  CHECK (invitee_id <> inviter_id),
  CHECK ((status = 'QUALIFIED') = (qualified_at IS NOT NULL))
);
CREATE INDEX referral_bindings_inviter ON game.referral_bindings (inviter_id, bound_at DESC);
CREATE INDEX referral_bindings_open ON game.referral_bindings (campaign_id, bound_at) WHERE status = 'PENDING';

-- who invited whom is evidence: the pair, the campaign and the time never change and the row is never deleted
CREATE FUNCTION game.referral_binding_guard() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'referral bindings are kept as evidence';
  END IF;
  IF (NEW.invitee_id, NEW.inviter_id, NEW.campaign_id, NEW.bound_at)
     IS DISTINCT FROM (OLD.invitee_id, OLD.inviter_id, OLD.campaign_id, OLD.bound_at) THEN
    RAISE EXCEPTION 'a referral binding cannot be moved to another inviter, campaign or time';
  END IF;
  IF OLD.status IN ('QUALIFIED', 'REJECTED', 'VOID') AND NEW.status <> OLD.status AND NEW.status <> 'VOID' THEN
    RAISE EXCEPTION 'a decided referral binding can only be voided';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER referral_bindings_guard BEFORE UPDATE OR DELETE ON game.referral_bindings
  FOR EACH ROW EXECUTE FUNCTION game.referral_binding_guard();

-- qualifying games: one row per server-settled game, so progress is exact, bounded and idempotent, and it survives
-- the retention purge of the runs and matches it came from
CREATE TABLE game.referral_progress (
  invitee_id uuid NOT NULL REFERENCES game.referral_bindings,
  game_ref   text NOT NULL CHECK (game_ref ~ '^(run|match):[0-9a-f-]{36}$'),
  day_key    text NOT NULL CHECK (day_key ~ '^\d{4}-\d{2}-\d{2}$'),
  settled_at timestamptz NOT NULL,
  PRIMARY KEY (invitee_id, game_ref)
);

-- every reward once per (campaign, player, key), in the database
CREATE TABLE game.referral_rewards (
  reward_id        uuid PRIMARY KEY,
  campaign_id      uuid NOT NULL REFERENCES game.referral_campaigns,
  user_id          uuid NOT NULL REFERENCES game.profiles,
  reward_key       text NOT NULL CHECK (reward_key ~ '^(INVITEE|MILESTONE:[0-9]{1,4})$'),
  mail_campaign_id uuid NOT NULL REFERENCES game.mail_campaigns,
  invitee_id       uuid REFERENCES game.profiles,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (campaign_id, user_id, reward_key)
);
CREATE INDEX referral_rewards_user ON game.referral_rewards (user_id, created_at DESC);
CREATE TRIGGER referral_rewards_append_only BEFORE UPDATE OR DELETE ON game.referral_rewards
  FOR EACH ROW EXECUTE FUNCTION ops.forbid_mutation();

-- review queue for suspicious bindings (never an automatic ban)
CREATE TABLE game.referral_reviews (
  case_id    uuid PRIMARY KEY,
  invitee_id uuid NOT NULL REFERENCES game.referral_bindings,
  reason     text NOT NULL CHECK (reason IN ('VELOCITY', 'MANUAL')),
  status     text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'APPROVED', 'REJECTED')),
  detail     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by text,
  CHECK ((status = 'OPEN') = (decided_at IS NULL))
);
CREATE UNIQUE INDEX referral_reviews_one_open ON game.referral_reviews (invitee_id) WHERE status = 'OPEN';
CREATE INDEX referral_reviews_queue ON game.referral_reviews (created_at) WHERE status = 'OPEN';

-- ---------------------------------------------------------------- access: API runtime role only
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['game.friend_codes', 'game.social_settings', 'game.friend_requests', 'game.friendships',
                           'game.presence', 'game.friend_invitations', 'game.referral_campaigns',
                           'game.referral_bindings', 'game.referral_progress', 'game.referral_rewards',
                           'game.referral_reviews'] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %s FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('CREATE POLICY api_all ON %s TO ka_api USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT ON game.friend_codes, game.referral_progress, game.referral_rewards TO ka_api;
GRANT SELECT, INSERT, UPDATE ON game.social_settings, game.friend_requests, game.presence, game.friend_invitations,
  game.referral_campaigns, game.referral_bindings, game.referral_reviews TO ka_api;
GRANT SELECT, INSERT, DELETE ON game.friendships TO ka_api;
-- deleted accounts: their presence, open invitations and qualifying-game rows are personal and removed
GRANT DELETE ON game.presence, game.friend_invitations, game.referral_progress, game.social_settings TO ka_api;
-- retention of decided requests and expired invitations (services/api/src/jobs/tasks.ts pruneSocial)
GRANT DELETE ON game.friend_requests TO ka_api;
-- drafts only: an activated campaign is refused by the freeze trigger
GRANT DELETE ON game.referral_campaigns TO ka_api;

-- ---------------------------------------------------------------- kill switches
-- friends and referrals get the same disable-only runtime kill switch as every other feature flag
ALTER TABLE ops.runtime_flags DROP CONSTRAINT runtime_flags_flag_check;
ALTER TABLE ops.runtime_flags ADD CONSTRAINT runtime_flags_flag_check CHECK (flag IN (
  'purchases', 'revive', 'ranked', 'rankedText', 'rooms', 'emotes', 'officialOffers', 'creditExchange', 'maintenance',
  'classic', 'topic', 'officialMail', 'customRedeem', 'friends', 'referrals'));
