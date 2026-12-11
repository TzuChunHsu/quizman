-- Large official rewards with a time lock, and clawback of a mistaken grant (Owner decisions 2026-12-11,
-- docs/SINGLE_OPERATOR_APPROVALS.md §大額發放 and §錯誤獎勵回收).
--
-- Deploy order: the API code that writes these objects only runs in the two new flows (a TIMELOCK mail_publish and
-- the grant_clawback action). Until this migration is applied those two flows answer INVALID_STATE "apply migration
-- 0026"; every other route keeps working. Apply it in the SQL editor any time after 0025.

-- A third single-owner tier: a reward mail over the daily single-owner limits. TOTP when proposing and when executing,
-- a 24-hour cooldown, at most one in any 7 days, and caps on the whole payout (services/api/src/services/owner-mode.ts).
ALTER TABLE ops.admin_action_requests DROP CONSTRAINT admin_action_requests_solo_tier_check;
ALTER TABLE ops.admin_action_requests ADD CONSTRAINT admin_action_requests_solo_tier_check
  CHECK (solo_tier IN ('CONFIRM', 'PROTECTED', 'TIMELOCK'));

-- A play-credit entitlement that was still waiting when its grant was clawed back. The row also gets claimed_at, so
-- every existing reader (claimPending: claimed_at IS NULL) skips it without a code change.
ALTER TABLE economy.pending_entitlements ADD COLUMN voided_at timestamptz;

-- One clawback per mistaken grant, ever: the primary key is the grant's own admin request.
CREATE TABLE ops.grant_clawbacks (
  grant_request_id    uuid PRIMARY KEY REFERENCES ops.admin_action_requests,
  clawback_request_id uuid NOT NULL UNIQUE REFERENCES ops.admin_action_requests,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER grant_clawbacks_append_only BEFORE UPDATE OR DELETE ON ops.grant_clawbacks
  FOR EACH ROW EXECUTE FUNCTION ops.forbid_mutation();

-- What a clawback did for each player. Only free value from the one grant is ever taken back: coins and play credits
-- the player has not spent since that grant (spending is counted against the grant first, in the player's favour).
-- The rest stays with the player and is recorded here as *_kept; it never becomes a negative balance or a debt.
CREATE TABLE economy.clawback_items (
  clawback_request_id uuid NOT NULL REFERENCES ops.admin_action_requests,
  user_id             uuid NOT NULL,
  coins_granted       int NOT NULL CHECK (coins_granted >= 0),
  coins_recovered     int NOT NULL CHECK (coins_recovered >= 0 AND coins_recovered <= coins_granted),
  credits_granted     int NOT NULL CHECK (credits_granted >= 0),
  credits_withdrawn   int NOT NULL CHECK (credits_withdrawn >= 0),  -- still waiting as a pending entitlement
  credits_recovered   int NOT NULL CHECK (credits_recovered >= 0),  -- taken from free slots and reserve lots
  created_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (clawback_request_id, user_id),
  CHECK (credits_withdrawn + credits_recovered <= credits_granted)
);
CREATE TRIGGER clawback_items_append_only BEFORE UPDATE OR DELETE ON economy.clawback_items
  FOR EACH ROW EXECUTE FUNCTION ops.forbid_mutation();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ops.grant_clawbacks', 'economy.clawback_items'] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %s FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('CREATE POLICY api_all ON %s TO ka_api USING (true) WITH CHECK (true)', t);
    EXECUTE format('GRANT SELECT, INSERT ON %s TO ka_api', t);
  END LOOP;
END $$;
