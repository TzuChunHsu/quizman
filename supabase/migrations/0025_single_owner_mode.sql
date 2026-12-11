-- Operating modes for back-office actions (Owner decision 2026-12-11, docs/SINGLE_OPERATOR_APPROVALS.md).
--   MULTI_APPROVER  the original rules: approvals by staff other than the requester (unchanged).
--   SINGLE_OWNER    the Owner may carry out an action that would need approvals alone, through a separate,
--                   recorded self-confirmation: a server-built impact preview, a typed confirmation phrase, a
--                   cooldown, re-authentication for protected actions, budgets and an expiry. It is never stored as
--                   an approval: ops.action_approvals keeps meaning "another person approved".
-- The mode is a Worker variable (OPERATING_MODE), not a table, so changing it is a reviewed deploy.

ALTER TABLE ops.admin_action_requests DROP CONSTRAINT admin_action_requests_status_check;
ALTER TABLE ops.admin_action_requests ADD CONSTRAINT admin_action_requests_status_check
  CHECK (status IN ('PENDING', 'AWAITING_CONFIRMATION', 'APPROVED', 'REJECTED', 'EXECUTED', 'FAILED', 'CANCELLED', 'EXPIRED'));

ALTER TABLE ops.admin_action_requests
  ADD COLUMN operating_mode text NOT NULL DEFAULT 'MULTI_APPROVER'
    CHECK (operating_mode IN ('SINGLE_OWNER', 'MULTI_APPROVER')),
  -- set only on the single-owner path: CONFIRM (preview + phrase) or PROTECTED (+ re-authentication, cooldown, budget)
  ADD COLUMN solo_tier text CHECK (solo_tier IN ('CONFIRM', 'PROTECTED')),
  -- what the Owner confirms, built by the server from its own reads at request time
  ADD COLUMN preview jsonb,
  ADD COLUMN confirm_phrase text,
  ADD COLUMN not_before timestamptz,
  ADD COLUMN confirm_by timestamptz,
  ADD COLUMN closed_at timestamptz,
  ADD CONSTRAINT solo_fields CHECK (
    (solo_tier IS NULL) = (confirm_phrase IS NULL) AND (solo_tier IS NULL) = (confirm_by IS NULL));

-- open single-owner requests and the 24-hour budget window are read on every request
CREATE INDEX admin_action_requests_solo_idx ON ops.admin_action_requests (action, status, executed_at)
  WHERE solo_tier IS NOT NULL;

-- One row per request the Owner confirmed or cancelled. Append-only, like ops.audit_log and ops.action_approvals.
CREATE TABLE ops.owner_confirmations (
  request_id    uuid PRIMARY KEY REFERENCES ops.admin_action_requests,
  owner         uuid NOT NULL,
  decision      text NOT NULL CHECK (decision IN ('CONFIRM', 'CANCEL')),
  -- how the CMS re-authenticated the Owner for a PROTECTED action (TOTP), and when
  reauth_method text CHECK (reauth_method IN ('TOTP')),
  reauth_at     timestamptz,
  phrase        text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER owner_confirmations_append_only BEFORE UPDATE OR DELETE ON ops.owner_confirmations
  FOR EACH ROW EXECUTE FUNCTION ops.forbid_mutation();

ALTER TABLE ops.owner_confirmations ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.owner_confirmations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON ops.owner_confirmations FROM PUBLIC, anon, authenticated;
CREATE POLICY api_all ON ops.owner_confirmations TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON ops.owner_confirmations TO ka_api;
