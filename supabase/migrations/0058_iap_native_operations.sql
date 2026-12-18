-- Native store purchase operations (ADR 0032, docs/IAP_03_07.md, tasks IAP-03, IAP-04, IAP-06).
--
-- 1. economy.iap_sandbox_testers: accounts allowed to settle App Store Sandbox purchases while the deployed API
--    accepts PRODUCTION store events (TestFlight and internal testing against the live environment). Rows are added
--    and revoked only through the Owner admin actions iap_tester_add / iap_tester_remove (services/api admin.ts), so
--    every change has an admin request and audit row. A row is never deleted; revoking sets revoked_at, adding again
--    clears it.
-- 2. economy.iap_store_notifications: append-only inbox of App Store Server Notifications V2, one row per
--    notificationUUID, for deduplication, reconciliation against Apple's notification history and the CMS view of
--    notifications that matched no account. Stores no signed payload, only its SHA-256 digest.
-- 3. economy.iap_transactions gains reconciliation bookkeeping (attempt count and next attempt time). The trigger from
--    migration 0057 still guards identity and status; these two columns may change freely. Evidence events may now
--    also come from the scheduled reconciliation (source 'reconcile').
--
-- Forward-only and additive. Code deployed before this migration never reads these objects, and the code that does
-- checks for them first (services/api/src/services/schema-caps.ts iapOperationsAvailable).

CREATE TABLE economy.iap_sandbox_testers (
  user_id            uuid PRIMARY KEY REFERENCES game.profiles (user_id),
  note               text CHECK (length(note) <= 200),
  added_at           timestamptz NOT NULL DEFAULT now(),
  added_request_id   uuid NOT NULL,
  revoked_at         timestamptz,
  revoked_request_id uuid,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CHECK ((revoked_at IS NULL) = (revoked_request_id IS NULL))
);

CREATE OR REPLACE FUNCTION economy.iap_sandbox_testers_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'economy.iap_sandbox_testers: DELETE forbidden (revoke instead)';
  END IF;
  IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'economy.iap_sandbox_testers: user_id is immutable';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER iap_sandbox_testers_guard BEFORE UPDATE OR DELETE ON economy.iap_sandbox_testers
  FOR EACH ROW EXECUTE FUNCTION economy.iap_sandbox_testers_guard();

CREATE TABLE economy.iap_store_notifications (
  notification_uuid    uuid PRIMARY KEY,
  platform             text NOT NULL CHECK (platform IN ('app_store', 'play_store')),
  environment          text NOT NULL CHECK (environment IN ('SANDBOX', 'PRODUCTION')),
  notification_type    text NOT NULL CHECK (length(notification_type) BETWEEN 1 AND 64),
  subtype              text CHECK (length(subtype) <= 64),
  store_transaction_id text CHECK (length(store_transaction_id) BETWEEN 1 AND 128),
  signed_at            timestamptz,
  received_at          timestamptz NOT NULL DEFAULT now(),
  source               text NOT NULL CHECK (source IN ('webhook', 'history')),
  outcome              text NOT NULL CHECK (outcome IN ('SETTLED', 'HELD', 'IGNORED', 'REVIEW')),
  detail               text CHECK (length(detail) <= 300),
  evidence_sha256      text NOT NULL CHECK (evidence_sha256 ~ '^[0-9a-f]{64}$')
);
CREATE INDEX iap_store_notifications_by_time ON economy.iap_store_notifications (received_at DESC);
CREATE INDEX iap_store_notifications_by_tx ON economy.iap_store_notifications (store_transaction_id)
  WHERE store_transaction_id IS NOT NULL;
CREATE TRIGGER iap_store_notifications_append_only BEFORE UPDATE OR DELETE ON economy.iap_store_notifications
  FOR EACH ROW EXECUTE FUNCTION ops.forbid_mutation();

ALTER TABLE economy.iap_transactions
  ADD COLUMN reconcile_attempts integer NOT NULL DEFAULT 0 CHECK (reconcile_attempts >= 0),
  ADD COLUMN next_reconcile_at timestamptz;
ALTER TABLE economy.iap_transaction_events DROP CONSTRAINT iap_transaction_events_source_check;
ALTER TABLE economy.iap_transaction_events
  ADD CONSTRAINT iap_transaction_events_source_check CHECK (source IN ('client', 'notification', 'reconcile'));
CREATE INDEX iap_transactions_reconcile ON economy.iap_transactions (next_reconcile_at)
  WHERE status = 'VERIFIED';

ALTER TABLE economy.iap_sandbox_testers ENABLE ROW LEVEL SECURITY;
ALTER TABLE economy.iap_sandbox_testers FORCE ROW LEVEL SECURITY;
ALTER TABLE economy.iap_store_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE economy.iap_store_notifications FORCE ROW LEVEL SECURITY;
REVOKE ALL ON economy.iap_sandbox_testers, economy.iap_store_notifications FROM PUBLIC;
REVOKE ALL ON FUNCTION economy.iap_sandbox_testers_guard() FROM PUBLIC;
CREATE POLICY api_all ON economy.iap_sandbox_testers TO ka_api USING (true) WITH CHECK (true);
CREATE POLICY api_all ON economy.iap_store_notifications TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON economy.iap_sandbox_testers TO ka_api;
GRANT SELECT, INSERT ON economy.iap_store_notifications TO ka_api;
