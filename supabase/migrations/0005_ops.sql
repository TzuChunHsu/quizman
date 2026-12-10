-- Idempotency, admin actions, audit, outbox, projection, deletion (plan §06, §07, §08.1, §09.1).

CREATE TABLE ops.idempotency_keys (
  actor        text NOT NULL,
  operation    text NOT NULL,
  key          text NOT NULL CHECK (length(key) BETWEEN 8 AND 64),
  payload_hash text NOT NULL,
  status       text NOT NULL CHECK (status IN ('IN_PROGRESS', 'DONE')),
  http_status  int,
  response     jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL DEFAULT now() + interval '7 days',
  PRIMARY KEY (actor, operation, key)
);

CREATE TABLE ops.admin_action_requests (
  request_id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  action             text NOT NULL,
  target_id          text NOT NULL,
  params             jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason             text NOT NULL CHECK (length(reason) >= 5),
  requested_by       uuid NOT NULL,
  requested_role     text NOT NULL,
  idempotency_key    text NOT NULL UNIQUE,
  required_approvals int NOT NULL CHECK (required_approvals BETWEEN 0 AND 2),
  status             text NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'EXECUTED', 'FAILED')),
  result             jsonb,
  created_at         timestamptz NOT NULL DEFAULT now(),
  executed_at        timestamptz
);
CREATE TABLE ops.action_approvals (
  request_id uuid NOT NULL REFERENCES ops.admin_action_requests,
  approver   uuid NOT NULL,
  approver_role text NOT NULL,
  decision   text NOT NULL CHECK (decision IN ('APPROVE', 'REJECT')),
  note       text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (request_id, approver)
);

CREATE TABLE ops.audit_log (
  id          bigserial PRIMARY KEY,
  actor       text NOT NULL,
  actor_role  text NOT NULL,
  action      text NOT NULL,
  target      text NOT NULL,
  detail      jsonb NOT NULL DEFAULT '{}'::jsonb,
  request_id  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER audit_append_only BEFORE UPDATE OR DELETE ON ops.audit_log FOR EACH ROW EXECUTE FUNCTION ops.forbid_mutation();

-- Signed, scoped, expiring emergency overrides (kill switches) applied on top of the active config.
CREATE TABLE ops.runtime_flags (
  flag       text PRIMARY KEY CHECK (flag IN ('purchases', 'revive', 'ranked', 'rankedText', 'rooms', 'emotes', 'officialOffers', 'creditExchange', 'maintenance', 'classic', 'topic')),
  enabled    boolean NOT NULL,
  reason     text NOT NULL,
  set_by     text NOT NULL,
  expires_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ops.settlement_inbox (
  match_id     uuid PRIMARY KEY,
  payload_hash text NOT NULL,
  status       text NOT NULL CHECK (status IN ('PROCESSED', 'REJECTED')),
  result       jsonb,
  received_at  timestamptz NOT NULL DEFAULT now()
);

-- Cursor-based ops projection feed for the CMS (minimal PII; tombstones on deletion).
CREATE TABLE ops.projection_outbox (
  cursor     bigserial PRIMARY KEY,
  entity     text NOT NULL CHECK (entity IN ('player', 'match', 'run', 'wallet', 'purchase', 'report', 'pool_health')),
  entity_id  text NOT NULL,
  op         text NOT NULL CHECK (op IN ('UPSERT', 'TOMBSTONE')),
  payload    jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ops.account_deletion_jobs (
  user_id      uuid PRIMARY KEY,
  requested_at timestamptz NOT NULL DEFAULT now(),
  status       text NOT NULL CHECK (status IN ('PENDING', 'COMPLETED')),
  completed_at timestamptz
);

CREATE TABLE ops.release_publish_log (
  id          bigserial PRIMARY KEY,
  release_id  text NOT NULL,
  outcome     text NOT NULL,
  detail      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ops.support_requests (
  ticket_id   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL,
  category    text NOT NULL CHECK (category IN ('PAYMENT', 'ACCOUNT', 'BUG', 'CONTENT', 'DELETION', 'OTHER')),
  message     text NOT NULL CHECK (length(message) <= 2000),
  context_ids text[] NOT NULL DEFAULT '{}',
  status      text NOT NULL DEFAULT 'OPEN',
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Simple fixed-window rate limiter (per actor+bucket+window). Workers may layer CF rate limiting on top.
CREATE TABLE ops.rate_limits (
  actor      text NOT NULL,
  bucket     text NOT NULL,
  window_start timestamptz NOT NULL,
  hits       int NOT NULL,
  PRIMARY KEY (actor, bucket, window_start)
);
