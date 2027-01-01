-- Codes redeemed on the website (Owner request 2027-01-01, ADR 0052, docs/REDEMPTION.md). The website never pays: it
-- leaves the reward in the player's in-game mailbox, and the claim there pays it.
--
-- One row per website redemption. What it pays is not repeated here: the amounts are on the append-only redemption and
-- the title, items and purpose on its campaign, which cannot change once it has run.
--
-- Additive. Until it is applied the website route answers FEATURE_UNAVAILABLE and the mailbox reads as before.

CREATE TABLE game.redemption_mail (
  redemption_id uuid PRIMARY KEY REFERENCES economy.redemptions,
  user_id       uuid NOT NULL REFERENCES game.profiles,
  sent_at       timestamptz NOT NULL,
  read_at       timestamptz,
  claimed_at    timestamptz,
  archived_at   timestamptz,
  claim_result  jsonb,
  CHECK ((claimed_at IS NULL) = (claim_result IS NULL)),
  -- a reward still waiting cannot be thrown away
  CHECK (archived_at IS NULL OR claimed_at IS NOT NULL)
);
CREATE INDEX redemption_mail_user ON game.redemption_mail (user_id, sent_at DESC);

-- A claim is final: the row can never go back to "waiting" and be paid again.
CREATE FUNCTION game.redemption_mail_guard() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF (NEW.redemption_id, NEW.user_id, NEW.sent_at) IS DISTINCT FROM (OLD.redemption_id, OLD.user_id, OLD.sent_at)
     OR (OLD.claimed_at IS NOT NULL
         AND (NEW.claimed_at, NEW.claim_result) IS DISTINCT FROM (OLD.claimed_at, OLD.claim_result)) THEN
    RAISE EXCEPTION 'redemption mail % cannot change this way', OLD.redemption_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER redemption_mail_guard BEFORE UPDATE ON game.redemption_mail
  FOR EACH ROW EXECUTE FUNCTION game.redemption_mail_guard();

ALTER TABLE game.redemption_mail ENABLE ROW LEVEL SECURITY;
ALTER TABLE game.redemption_mail FORCE ROW LEVEL SECURITY;
REVOKE ALL ON game.redemption_mail FROM PUBLIC;
CREATE POLICY api_all ON game.redemption_mail TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON game.redemption_mail TO ka_api;

-- Signing in on the website with a Google or Apple account that no player uses makes an empty Supabase Auth user, and
-- that user would then stop the player from linking the same account in the app ("already linked"). The API calls this
-- when it finds such a sign-in. It deletes only a user that has no player row, was made within the last hour and is not
-- a guest, so it can never remove somebody who plays. Owner: the migration role, for the reason given in 0073.
CREATE FUNCTION cleanup.forget_unused_login(p_user uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_rows integer;
BEGIN
  IF p_user IS NULL OR to_regclass('auth.users') IS NULL THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM game.profiles WHERE user_id = p_user) THEN RETURN false; END IF;
  DELETE FROM auth.users
  WHERE id = p_user AND created_at > now() - interval '1 hour' AND is_anonymous IS NOT TRUE;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN RETURN false; END IF;
  -- these two hold the user id without a foreign key
  IF to_regclass('auth.flow_state') IS NOT NULL THEN DELETE FROM auth.flow_state WHERE user_id = p_user; END IF;
  IF to_regclass('auth.audit_log_entries') IS NOT NULL THEN
    DELETE FROM auth.audit_log_entries WHERE payload->>'actor_id' = p_user::text;
  END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION cleanup.forget_unused_login(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cleanup.forget_unused_login(uuid) TO ka_api;
