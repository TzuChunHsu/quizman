-- Scalability audit (docs/DATABASE_SCALABILITY_AUDIT.md): indexes that match the hot queries, and a small table that
-- gives the per-minute cron a lease and a health record.
--
-- Deploy order: the API code that uses these objects works before this migration too. Without the indexes the same
-- queries run, only slower; without ops.job_runs the cron runs without a lease and without a health record (it logs
-- once per tick that 0027 is missing). Apply it in the SQL editor any time after 0026.
--
-- CREATE INDEX here is not CONCURRENTLY (the migration runs in one transaction). Writes to each table wait while its
-- index builds. Before launch these tables are small, so that takes well under a second.

-- Question selection reads the newest exposures of one player in one topic, answer mode and difficulty
-- (services/plans.ts recentExposure, recentPerTopic). exposures_recent only covers (user_id, exposed_at), so the topic
-- filter had to walk a player's whole history.
CREATE INDEX exposures_recent_topic ON game.question_exposures (user_id, topic_id, answer_mode, difficulty, exposed_at DESC)
  WHERE topic_id IS NOT NULL;

-- Exposure retention (jobs/tasks.ts pruneEphemeral) deletes by age. Rows arrive in time order, so a BRIN index finds
-- old rows for a few kilobytes of index instead of a full scan every minute.
CREATE INDEX exposures_age ON game.question_exposures USING brin (exposed_at);

-- Leaderboard pages and "my rank" order by the full tie order. The old indexes stopped at the score, so every page
-- sorted all tied rows and every rank count re-checked them.
CREATE INDEX pb_board_order ON game.personal_bests (mode, answer_mode, ruleset, kind, score DESC, achieved_at, user_id);
DROP INDEX game.pb_board;
CREATE INDEX topic_board_order ON game.topic_progress
  (topic_id, answer_mode, difficulty, ruleset, best_correct DESC, updated_at, user_id);
DROP INDEX game.topic_board;

-- Batched cleanup of short-lived rows by age (jobs/tasks.ts pruneEphemeral). Without these each delete scanned the table.
CREATE INDEX rate_limits_window ON ops.rate_limits (window_start);
CREATE INDEX idempotency_keys_expiry ON ops.idempotency_keys (expires_at);

-- Cron lease and health, one row per scheduled step plus one 'scheduler' row that holds the lease. A tick that finds an
-- unexpired lease held by another tick skips, so slow ticks never stack up and double the connections in use.
CREATE TABLE ops.job_runs (
  name                 text PRIMARY KEY,
  lease_until          timestamptz,
  lease_holder         uuid,
  last_started_at      timestamptz,
  last_finished_at     timestamptz,
  last_status          text CHECK (last_status IN ('OK', 'ERROR', 'SKIPPED')),
  last_duration_ms     integer,
  last_result          jsonb,
  last_error           text,
  consecutive_failures integer NOT NULL DEFAULT 0
);
ALTER TABLE ops.job_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.job_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY api_all ON ops.job_runs TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON ops.job_runs TO ka_api;
-- Read-only view for monitoring (the same role that reads the projection outbox).
GRANT SELECT ON ops.job_runs TO ka_ops_reader;
CREATE POLICY reader_job_runs ON ops.job_runs FOR SELECT TO ka_ops_reader USING (true);
