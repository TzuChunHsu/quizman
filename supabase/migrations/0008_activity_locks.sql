-- Activity lock state machine (Stabilization Phase 2, plan §03.3 "one activity at a time").
--
-- game.activity_reservations keeps one row per user. A row blocks other activities only while its state is not
-- terminal and it has not expired. Every change goes through services/api/src/services/activity-lock.ts, which
-- checks the lock id (ownership), the expected ref and the revision, so a late or replayed request can never
-- release a newer lock. Each transition is written to game.activity_lock_events (append-only).
--
-- States: LOBBY, MATCHMAKING, IN_MATCH, DISCONNECTED, FORFEITED, SETTLEMENT_PENDING (blocking)
--         COMPLETED, CANCELLED, ABANDONED (terminal; the row stays so stale requests see what happened)

ALTER TABLE game.activity_reservations
  ADD COLUMN lock_id    uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN state      text NOT NULL DEFAULT 'LOBBY',
  ADD COLUMN revision   int  NOT NULL DEFAULT 1 CHECK (revision >= 1),
  ADD COLUMN session_id text,
  ADD COLUMN match_id   uuid,
  ADD COLUMN release_id text,
  ADD COLUMN season_id  uuid,
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

UPDATE game.activity_reservations
SET state = CASE kind WHEN 'QUEUE' THEN 'MATCHMAKING' WHEN 'ROOM' THEN 'LOBBY' ELSE 'IN_MATCH' END,
    match_id = CASE WHEN kind = 'MATCH' AND ref_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN ref_id::uuid END;

ALTER TABLE game.activity_reservations
  ADD CONSTRAINT activity_reservations_state_chk CHECK (state IN (
    'LOBBY', 'MATCHMAKING', 'IN_MATCH', 'DISCONNECTED', 'FORFEITED', 'SETTLEMENT_PENDING',
    'COMPLETED', 'CANCELLED', 'ABANDONED'));

CREATE UNIQUE INDEX activity_reservations_lock_id ON game.activity_reservations (lock_id);
CREATE INDEX activity_reservations_match ON game.activity_reservations (match_id) WHERE match_id IS NOT NULL;
CREATE INDEX activity_reservations_open_expiry ON game.activity_reservations (expires_at)
  WHERE state NOT IN ('COMPLETED', 'CANCELLED', 'ABANDONED');

CREATE TABLE game.activity_lock_events (
  event_id   bigserial PRIMARY KEY,
  lock_id    uuid NOT NULL,
  user_id    uuid NOT NULL,
  from_state text,
  to_state   text NOT NULL,
  revision   int NOT NULL,
  ref_id     text NOT NULL,
  reason     text NOT NULL CHECK (length(reason) BETWEEN 1 AND 80),
  actor      text NOT NULL CHECK (actor IN ('player', 'realtime', 'settlement', 'reaper', 'admin', 'system')),
  source_event_id uuid UNIQUE,
  at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (lock_id, revision)
);
CREATE INDEX activity_lock_events_user ON game.activity_lock_events (user_id, at DESC);

CREATE TRIGGER activity_lock_events_append_only BEFORE UPDATE OR DELETE ON game.activity_lock_events
  FOR EACH ROW EXECUTE FUNCTION ops.forbid_mutation();

-- same least-privilege pattern as 0006: RLS forced, no client roles, API may only read and append
ALTER TABLE game.activity_lock_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE game.activity_lock_events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON game.activity_lock_events FROM PUBLIC, anon, authenticated;
CREATE POLICY api_all ON game.activity_lock_events TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON game.activity_lock_events TO ka_api;
GRANT USAGE ON SEQUENCE game.activity_lock_events_event_id_seq TO ka_api;
