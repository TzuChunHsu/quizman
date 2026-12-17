-- Private, target-specific account-deletion intent. No tokens, nicknames, or room payloads.
CREATE TABLE ops.account_deletion_realtime_outbox (
  user_id uuid NOT NULL,
  lock_id uuid NOT NULL,
  target_kind text NOT NULL CHECK (target_kind IN ('ROOM', 'QUEUE')),
  target_ref text NOT NULL,
  queued_at timestamptz NOT NULL,
  retry_at timestamptz NOT NULL,
  attempts int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  PRIMARY KEY (user_id, target_kind, target_ref),
  CHECK (
    (target_kind = 'ROOM' AND target_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    OR (target_kind = 'QUEUE' AND target_ref IN ('MULTIPLE_CHOICE', 'TEXT_ENTRY'))
  )
);
CREATE INDEX account_deletion_realtime_outbox_ready
  ON ops.account_deletion_realtime_outbox (retry_at, user_id, target_kind, target_ref) WHERE attempts < 12;
ALTER TABLE ops.account_deletion_realtime_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.account_deletion_realtime_outbox FORCE ROW LEVEL SECURITY;
REVOKE ALL ON ops.account_deletion_realtime_outbox FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ops.account_deletion_realtime_outbox TO ka_api;
CREATE POLICY account_deletion_realtime_outbox_api ON ops.account_deletion_realtime_outbox
  TO ka_api USING (true) WITH CHECK (true);
