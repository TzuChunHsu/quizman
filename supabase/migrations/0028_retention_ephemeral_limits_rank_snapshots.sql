-- Owner-approved changes from the scalability audit (2026-12-11; docs/DATA_RETENTION_POLICY.md, docs/SCALING_ROADMAP.md):
--  1. retention: exposure history 30 days (each player's newest rows that question selection reads are always kept),
--     solo answer details archived to private R2 180 days after the run ends, then removed here only after the
--     archive was read back and matched row for row (ops.archive_batches is the record);
--  2. short, non-critical API flood limits move to an UNLOGGED table (ops.rate_limits_ephemeral). Every other limit,
--     and every coin, purchase, reward, daily quota and idempotency table, stays a normal (logged, crash-safe) table;
--  3. personal ranks below the top 1,000 come from a sampled snapshot at most 5 minutes old, rebuilt only for boards
--     somebody asked about (game.leaderboard_rank_snapshots / game.leaderboard_rank_samples).
--
-- Deploy order: the API works before this migration. Without it, exposures keep the 90-day rule, every limit uses
-- ops.rate_limits, no answers are archived or removed, and every rank is counted live, exactly as before.
-- Apply it in the SQL editor any time after 0027. CREATE INDEX here is not CONCURRENTLY; before launch the tables are
-- small and it takes well under a second.

-- 2. Flood limits that may be lost on a database crash (PostgreSQL empties UNLOGGED tables after crash recovery; a
-- clean restart keeps them). Losing them only lets a player send one more minute's worth of requests, which the
-- server still judges, deadlines and idempotency included. Which buckets live here: services/api/src/lib/ratelimit.ts.
CREATE UNLOGGED TABLE ops.rate_limits_ephemeral (
  actor        text NOT NULL,
  bucket       text NOT NULL,
  window_start timestamptz NOT NULL,
  hits         int NOT NULL,
  PRIMARY KEY (actor, bucket, window_start)
);
CREATE INDEX rate_limits_ephemeral_window ON ops.rate_limits_ephemeral (window_start);
ALTER TABLE ops.rate_limits_ephemeral ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.rate_limits_ephemeral FORCE ROW LEVEL SECURITY;
CREATE POLICY api_all ON ops.rate_limits_ephemeral TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON ops.rate_limits_ephemeral TO ka_api;

-- Cursors for maintenance that walks a large table a page per tick (exposure pruning walks players).
CREATE TABLE ops.job_cursors (
  name       text PRIMARY KEY,
  position   text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE ops.job_cursors ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.job_cursors FORCE ROW LEVEL SECURITY;
CREATE POLICY api_all ON ops.job_cursors TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON ops.job_cursors TO ka_api;
GRANT SELECT ON ops.job_cursors TO ka_ops_reader;
CREATE POLICY reader_job_cursors ON ops.job_cursors FOR SELECT TO ka_ops_reader USING (true);

-- 1. One row per archive object. status: PENDING (runs chosen, object not yet verified), PURGED (object written, read
-- back, every row matched the live rows, then the live rows were removed), FAILED (stopped after repeated mismatches;
-- nothing removed, archiving waits for a person). The runtime role can never delete a batch record.
CREATE TABLE ops.archive_batches (
  batch_id          uuid PRIMARY KEY,
  kind              text NOT NULL CHECK (kind IN ('solo_answers')),
  run_ids           uuid[] NOT NULL,
  first_finished_at timestamptz NOT NULL,
  last_finished_at  timestamptz NOT NULL,
  last_run_id       uuid NOT NULL,
  object_key        text,
  row_count         int,
  content_sha256    text,
  object_bytes      int,
  status            text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PURGED', 'FAILED')),
  attempts          int NOT NULL DEFAULT 0,
  last_error        text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  verified_at       timestamptz,
  purged_at         timestamptz,
  CHECK (status <> 'PURGED' OR (row_count IS NOT NULL AND verified_at IS NOT NULL AND purged_at IS NOT NULL))
);
CREATE INDEX archive_batches_cursor ON ops.archive_batches (kind, last_finished_at DESC, last_run_id DESC);
CREATE INDEX archive_batches_open ON ops.archive_batches (kind, created_at) WHERE status <> 'PURGED';
ALTER TABLE ops.archive_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.archive_batches FORCE ROW LEVEL SECURITY;
CREATE POLICY api_all ON ops.archive_batches TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON ops.archive_batches TO ka_api;
GRANT SELECT ON ops.archive_batches TO ka_ops_reader;
CREATE POLICY reader_archive_batches ON ops.archive_batches FOR SELECT TO ka_ops_reader USING (true);

-- The archive walks ended runs oldest first.
CREATE INDEX solo_runs_ended ON game.solo_runs (finished_at, run_id) WHERE state IN ('FINISHED', 'CANCELLED');

-- 3. Rank snapshots. A board is one ranked season × mode, classic ruleset × mode × kind, or topic × mode × difficulty
-- × ruleset (services/leaderboards.ts boardKey). requested_at is set when a player asks for a rank below the top 1,000
-- and the snapshot is missing or older than 5 minutes; the cron rebuilds only boards requested since their last build.
CREATE TABLE game.leaderboard_rank_snapshots (
  board_key      text PRIMARY KEY,
  as_of          timestamptz,
  eligible_count int,
  sample_every   int,
  requested_at   timestamptz NOT NULL DEFAULT now(),
  build_ms       int
);
-- Every sample_every-th listed row of a board at as_of, in board order: s1 is the main value (rating, score or
-- correct answers, higher first), t the tie-break time (earlier first; a fixed value on ranked boards), then user_id.
CREATE TABLE game.leaderboard_rank_samples (
  board_key text NOT NULL REFERENCES game.leaderboard_rank_snapshots ON DELETE CASCADE,
  position  int NOT NULL,
  s1        bigint NOT NULL,
  t         timestamptz NOT NULL,
  user_id   uuid NOT NULL,
  PRIMARY KEY (board_key, position)
);
CREATE INDEX leaderboard_rank_samples_key ON game.leaderboard_rank_samples (board_key, s1, t DESC, user_id DESC);
ALTER TABLE game.leaderboard_rank_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE game.leaderboard_rank_snapshots FORCE ROW LEVEL SECURITY;
CREATE POLICY api_all ON game.leaderboard_rank_snapshots TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON game.leaderboard_rank_snapshots TO ka_api;
ALTER TABLE game.leaderboard_rank_samples ENABLE ROW LEVEL SECURITY;
ALTER TABLE game.leaderboard_rank_samples FORCE ROW LEVEL SECURITY;
CREATE POLICY api_all ON game.leaderboard_rank_samples TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, DELETE ON game.leaderboard_rank_samples TO ka_api;
