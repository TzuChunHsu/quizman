-- Owner decision 2026-12-12 (DBL-03..DBL-09, docs/DATA_RETENTION_POLICY.md): data with no lasting value is deleted
-- once its purpose is done. It is not moved to R2. This replaces the 180-day answer archive of 0028.
--
-- What this migration does (no row is deleted here; the scheduler deletes, in short bounded batches):
--  1. holds can name a match;
--  2. a new report, support request or hold and the lifecycle purge can never cross: the purge takes an exclusive
--     advisory lock for its short delete transaction, and every insert or status change of those three takes the same
--     lock in shared mode, so a dispute filed while a purge decides is seen by the purge's re-check;
--  3. the runtime role may delete only rows that have reached their end, enforced by RESTRICTIVE row policies (the
--     permissive api_all policy alone would allow any row): expired unused quotes, past daily counters, old stat
--     markers and old activity-lock events. Financial ledgers, refunds, purchases and audit tables are not touched;
--  4. activity-lock events: the append-only trigger now allows only the deletion of a normal event older than 90 days
--     (ops.forbid_mutation and every other append-only table are unchanged);
--  5. the CMS acknowledges the projection cursor it has stored, and a full projection re-sync can be requested;
--  6. analytics: per-question detail (analytics.topic_answers) is kept 30 days; analytics.question_daily keeps the
--     per-question daily aggregate without player ids, with an append-only table for manual corrections;
--  7. indexes the cleanup jobs need, and the answer archive record becomes read-only (its writer is removed).
--
-- Deploy order: apply after 0029. The API checks for this migration (ops.projection_consumers) before it runs any
-- step that needs it; with the old API deployed nothing here changes behaviour except that disputes take a shared
-- lock (a few microseconds) and the activity-lock trigger is replaced by one that still forbids every UPDATE and
-- every DELETE of a recent or admin event.

-- 1. Holds may name a match (its plan and room state then stay past their normal end).
ALTER TABLE ops.data_holds DROP CONSTRAINT data_holds_subject_type_check;
ALTER TABLE ops.data_holds ADD CONSTRAINT data_holds_subject_type_check
  CHECK (subject_type IN ('SOLO_RUN', 'MATCH', 'USER'));

-- 2. Disputes and the purge never cross. hashtextextended('ka.lifecycle.purge', 0) is the purge's lock key
-- (services/api/src/jobs/lifecycle.ts PURGE_LOCK). Shared locks never wait for each other, so reports do not queue
-- behind one another; they wait only for a purge transaction that is deleting at that moment (milliseconds).
CREATE FUNCTION ops.lifecycle_dispute_lock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('ka.lifecycle.purge', 0));
  RETURN NEW;
END $$;
CREATE TRIGGER reports_lifecycle_lock BEFORE INSERT OR UPDATE OF status, context_id ON game.reports
  FOR EACH ROW EXECUTE FUNCTION ops.lifecycle_dispute_lock();
CREATE TRIGGER support_requests_lifecycle_lock BEFORE INSERT OR UPDATE OF status, context_ids ON ops.support_requests
  FOR EACH ROW EXECUTE FUNCTION ops.lifecycle_dispute_lock();
CREATE TRIGGER data_holds_lifecycle_lock BEFORE INSERT OR UPDATE ON ops.data_holds
  FOR EACH ROW EXECUTE FUNCTION ops.lifecycle_dispute_lock();

-- Open reports and support requests are found by the run or match they name.
CREATE INDEX support_requests_context ON ops.support_requests USING gin (context_ids);

-- 3. Rows the runtime role may delete, and only these (RESTRICTIVE policies are ANDed with api_all).
-- Quotes: never used, expired more than 7 days ago. A used quote is referenced by its spend, order or exchange and
-- stays with it (those are financial records).
CREATE POLICY purge_expired_unused ON economy.entry_quotes AS RESTRICTIVE FOR DELETE TO ka_api
  USING (used_at IS NULL AND expires_at < now() - interval '7 days');
CREATE POLICY purge_expired_unused ON economy.price_quotes AS RESTRICTIVE FOR DELETE TO ka_api
  USING (used_at IS NULL AND expires_at < now() - interval '7 days');
CREATE POLICY purge_expired_unused ON economy.credit_exchange_quotes AS RESTRICTIVE FOR DELETE TO ka_api
  USING (used_at IS NULL AND expires_at < now() - interval '7 days');
GRANT DELETE ON economy.entry_quotes, economy.price_quotes, economy.credit_exchange_quotes TO ka_api;
-- partial: used quotes stay forever, so the cleanup only ever looks at the unused ones
CREATE INDEX entry_quotes_expires ON economy.entry_quotes (expires_at) WHERE used_at IS NULL;
CREATE INDEX price_quotes_expires ON economy.price_quotes (expires_at) WHERE used_at IS NULL;
CREATE INDEX credit_exchange_quotes_expires ON economy.credit_exchange_quotes (expires_at) WHERE used_at IS NULL;

-- Daily counters: only dated rows (day_key YYYY-MM-DD, in the reward time zone) more than 8 UTC days old. Rows whose
-- day_key is 'once' are permanent one-time grant markers (XP per source, three-star refill) and can never be deleted.
CREATE POLICY purge_past_days ON economy.daily_counters AS RESTRICTIVE FOR DELETE TO ka_api
  USING (day_key ~ '^\d{4}-\d{2}-\d{2}$' AND day_key < to_char(now() - interval '8 days', 'YYYY-MM-DD'));
GRANT DELETE ON economy.daily_counters TO ka_api;
CREATE INDEX daily_counters_day ON economy.daily_counters (day_key);

-- Stat markers: kept 30 days. They are not the only guard against counting a game twice: a solo run is settled only
-- on its one transition to FINISHED and records settled_at (services/solo.ts settle() also stops if settled_at is
-- set), and a match is settled once per match_id (ops.settlement_inbox, and game.matches' primary key).
CREATE POLICY purge_after_30_days ON game.stat_events AS RESTRICTIVE FOR DELETE TO ka_api
  USING (applied_at < now() - interval '30 days');
GRANT DELETE ON game.stat_events TO ka_api;
CREATE INDEX stat_events_applied ON game.stat_events (applied_at);

-- 4. Activity-lock events: a normal event is deleted 90 days after it happened. Events written by an admin, and
-- events of a player under an active hold, are kept. Every UPDATE stays forbidden. The table's own trigger is
-- replaced; ops.forbid_mutation() and the ledgers, audit log and approvals keep theirs.
CREATE FUNCTION game.activity_lock_events_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD.at < now() - interval '90 days' AND OLD.actor <> 'admin' AND NOT EXISTS (
       SELECT 1 FROM ops.data_holds h WHERE h.released_at IS NULL AND h.subject_type = 'USER'
         AND h.subject_id = OLD.user_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'append-only table %: % forbidden', TG_TABLE_NAME, TG_OP;
END $$;
DROP TRIGGER activity_lock_events_append_only ON game.activity_lock_events;
CREATE TRIGGER activity_lock_events_append_only BEFORE UPDATE OR DELETE ON game.activity_lock_events
  FOR EACH ROW EXECUTE FUNCTION game.activity_lock_events_guard();
CREATE POLICY purge_after_90_days ON game.activity_lock_events AS RESTRICTIVE FOR DELETE TO ka_api
  USING (at < now() - interval '90 days' AND actor <> 'admin');
GRANT DELETE ON game.activity_lock_events TO ka_api;
CREATE INDEX activity_lock_events_at ON game.activity_lock_events (at);

-- Other lifecycle indexes: closed rooms (deleted 30 days after the lobby expired; a room is closed at the latest when
-- its lobby expires), match plans by age, analytics detail by day.
CREATE INDEX rooms_closed ON game.rooms (expires_at) WHERE status = 'CLOSED';
CREATE INDEX match_plans_created ON game.match_plans (created_at);
CREATE INDEX topic_answers_day ON analytics.topic_answers (day);

-- 5. Projection outbox. A consumer (the CMS) reports the highest cursor it has stored; rows at or below the lowest
-- acknowledged cursor are deleted 14 days later. With no consumer row nothing is deleted. A re-sync re-emits the
-- current state of one entity type as new UPSERT rows, so a rebuilt CMS can catch up after old rows are gone.
CREATE TABLE ops.projection_consumers (
  consumer      text PRIMARY KEY CHECK (consumer ~ '^[a-z][a-z0-9_-]{1,39}$'),
  acked_cursor  bigint NOT NULL CHECK (acked_cursor >= 0),
  acked_at      timestamptz NOT NULL DEFAULT now(),
  registered_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE ops.projection_consumers ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.projection_consumers FORCE ROW LEVEL SECURITY;
CREATE POLICY api_all ON ops.projection_consumers TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON ops.projection_consumers TO ka_api;
CREATE POLICY reader_projection_consumers ON ops.projection_consumers FOR SELECT TO ka_ops_reader USING (true);
GRANT SELECT ON ops.projection_consumers TO ka_ops_reader;

CREATE TABLE ops.projection_resyncs (
  resync_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity       text NOT NULL CHECK (entity IN ('player', 'match', 'purchase', 'report')),
  after_key    text NOT NULL DEFAULT '',
  emitted      int NOT NULL DEFAULT 0,
  requested_at timestamptz NOT NULL DEFAULT now(),
  requested_by text NOT NULL CHECK (length(requested_by) BETWEEN 1 AND 100),
  finished_at  timestamptz
);
CREATE UNIQUE INDEX projection_resyncs_open ON ops.projection_resyncs (entity) WHERE finished_at IS NULL;
ALTER TABLE ops.projection_resyncs ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.projection_resyncs FORCE ROW LEVEL SECURITY;
CREATE POLICY api_all ON ops.projection_resyncs TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON ops.projection_resyncs TO ka_api;
CREATE POLICY reader_projection_resyncs ON ops.projection_resyncs FOR SELECT TO ka_ops_reader USING (true);
GRANT SELECT ON ops.projection_resyncs TO ka_ops_reader;

-- 6. Analytics. Which prompt types a run showed, so the media filter keeps working after the 30-day detail is gone.
ALTER TABLE analytics.topic_runs ADD COLUMN prompt_types text[] NOT NULL DEFAULT '{}';
UPDATE analytics.topic_runs f SET prompt_types = x.types
FROM (SELECT run_id, array_agg(DISTINCT prompt_type ORDER BY prompt_type) AS types
      FROM analytics.topic_answers GROUP BY run_id) x
WHERE x.run_id = f.run_id;

-- Per question variant per Taipei day, without player ids. Built from analytics.topic_answers while that detail
-- exists (rebuilt in place, idempotent), then kept as the snapshot. Cancelled runs and excluded runs and players are
-- left out when a day is built; synthetic content is a dimension (reports leave it out unless asked).
CREATE TABLE analytics.question_daily (
  day                 date NOT NULL,
  topic_id            uuid NOT NULL,
  answer_mode         text NOT NULL,
  difficulty          text NOT NULL,
  release_id          text NOT NULL,
  guest               boolean NOT NULL,
  first_attempt       boolean NOT NULL,
  synthetic           boolean NOT NULL,
  variant_id          uuid NOT NULL,
  question_id         uuid NOT NULL,
  question_version_id uuid NOT NULL,
  prompt_type         text NOT NULL,
  shown               int NOT NULL,
  answered            int NOT NULL,
  correct             int NOT NULL,
  wrong               int NOT NULL,
  timeouts            int NOT NULL,
  passes              int NOT NULL,
  ms_sum              bigint NOT NULL,
  ms_n                int NOT NULL,
  option_counts       jsonb NOT NULL DEFAULT '{}'::jsonb,
  built_at            timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day, topic_id, variant_id, answer_mode, difficulty, release_id, guest, first_attempt, synthetic)
);
CREATE INDEX question_daily_topic_day ON analytics.question_daily (topic_id, day);
ALTER TABLE analytics.question_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics.question_daily FORCE ROW LEVEL SECURITY;
CREATE POLICY api_all ON analytics.question_daily TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON analytics.question_daily TO ka_api;

-- Corrections to a day whose detail is already gone (for example an exclusion found after 30 days): signed deltas
-- added by the Owner in the SQL editor, summed with question_daily by every report. Append-only.
CREATE TABLE analytics.question_daily_corrections (
  correction_id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  day                 date NOT NULL,
  topic_id            uuid NOT NULL,
  answer_mode         text NOT NULL,
  difficulty          text NOT NULL,
  release_id          text NOT NULL,
  guest               boolean NOT NULL,
  first_attempt       boolean NOT NULL,
  synthetic           boolean NOT NULL DEFAULT false,
  variant_id          uuid NOT NULL,
  question_id         uuid NOT NULL,
  question_version_id uuid NOT NULL,
  prompt_type         text NOT NULL,
  shown               int NOT NULL DEFAULT 0,
  answered            int NOT NULL DEFAULT 0,
  correct             int NOT NULL DEFAULT 0,
  wrong               int NOT NULL DEFAULT 0,
  timeouts            int NOT NULL DEFAULT 0,
  passes              int NOT NULL DEFAULT 0,
  ms_sum              bigint NOT NULL DEFAULT 0,
  ms_n                int NOT NULL DEFAULT 0,
  option_counts       jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason              text NOT NULL CHECK (length(reason) BETWEEN 3 AND 500),
  created_by          text NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX question_daily_corrections_topic_day ON analytics.question_daily_corrections (topic_id, day);
CREATE TRIGGER question_daily_corrections_append_only BEFORE UPDATE OR DELETE ON analytics.question_daily_corrections
  FOR EACH ROW EXECUTE FUNCTION ops.forbid_mutation();
ALTER TABLE analytics.question_daily_corrections ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics.question_daily_corrections FORCE ROW LEVEL SECURITY;
CREATE POLICY api_read ON analytics.question_daily_corrections FOR SELECT TO ka_api USING (true);
GRANT SELECT ON analytics.question_daily_corrections TO ka_api;

-- Rebuilds the aggregate of the given (day, topic) pairs from analytics.topic_answers, in place. The API calls it only
-- for days whose detail is still complete (services/api/src/services/analytics.ts refreshQuestionDaily), so a day
-- whose detail is gone keeps its snapshot. Same rules as the rest of the analytics: cancelled runs and excluded runs
-- and players are left out; first_attempt is the player's first run of the topic (topic_attempt_no = 1).
CREATE FUNCTION analytics.rebuild_question_daily(p_days date[], p_topics uuid[]) RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE v_rows integer;
BEGIN
  DELETE FROM analytics.question_daily d USING unnest(p_days, p_topics) AS k(day, topic_id)
  WHERE d.day = k.day AND d.topic_id = k.topic_id;
  WITH src AS (
    SELECT a.day, a.topic_id, a.answer_mode, a.difficulty, f.release_id, f.guest,
      (f.topic_attempt_no = 1) AS first_attempt, f.synthetic, a.variant_id, a.question_id, a.question_version_id,
      a.prompt_type, a.answer_kind, a.option_id, a.is_correct, a.elapsed_ms
    FROM analytics.topic_answers a
    JOIN analytics.topic_runs f ON f.run_id = a.run_id
    JOIN (SELECT DISTINCT * FROM unnest(p_days, p_topics)) AS k(day, topic_id) ON k.day = a.day AND k.topic_id = a.topic_id
    WHERE f.outcome <> 'CANCELLED'
      AND NOT EXISTS (SELECT 1 FROM analytics.exclusions e WHERE e.revoked_at IS NULL
        AND ((e.kind = 'USER' AND e.target = f.user_id) OR (e.kind = 'RUN' AND e.target = f.run_id)))),
  counts AS (
    SELECT day, topic_id, variant_id, answer_mode, difficulty, release_id, guest, first_attempt, synthetic,
      min(question_id::text)::uuid AS question_id, min(question_version_id::text)::uuid AS question_version_id,
      min(prompt_type) AS prompt_type,
      count(*)::int AS shown,
      count(answer_kind)::int AS answered,
      count(*) FILTER (WHERE is_correct AND answer_kind IS NOT NULL)::int AS correct,
      count(*) FILTER (WHERE answer_kind IN ('OPTION', 'TEXT') AND NOT is_correct)::int AS wrong,
      count(*) FILTER (WHERE answer_kind = 'TIMEOUT')::int AS timeouts,
      count(*) FILTER (WHERE answer_kind = 'PASS')::int AS passes,
      COALESCE(sum(elapsed_ms) FILTER (WHERE answer_kind IN ('OPTION', 'TEXT')), 0)::bigint AS ms_sum,
      count(elapsed_ms) FILTER (WHERE answer_kind IN ('OPTION', 'TEXT'))::int AS ms_n
    FROM src GROUP BY day, topic_id, variant_id, answer_mode, difficulty, release_id, guest, first_attempt, synthetic),
  picks AS (
    SELECT day, topic_id, variant_id, answer_mode, difficulty, release_id, guest, first_attempt, synthetic,
      jsonb_object_agg(option_id, n) AS option_counts
    FROM (SELECT day, topic_id, variant_id, answer_mode, difficulty, release_id, guest, first_attempt, synthetic,
            option_id, count(*)::int AS n
          FROM src WHERE option_id IS NOT NULL
          GROUP BY day, topic_id, variant_id, answer_mode, difficulty, release_id, guest, first_attempt, synthetic,
            option_id) o
    GROUP BY day, topic_id, variant_id, answer_mode, difficulty, release_id, guest, first_attempt, synthetic)
  INSERT INTO analytics.question_daily (day, topic_id, answer_mode, difficulty, release_id, guest, first_attempt,
    synthetic, variant_id, question_id, question_version_id, prompt_type, shown, answered, correct, wrong, timeouts,
    passes, ms_sum, ms_n, option_counts)
  SELECT c.day, c.topic_id, c.answer_mode, c.difficulty, c.release_id, c.guest, c.first_attempt, c.synthetic,
    c.variant_id, c.question_id, c.question_version_id, c.prompt_type, c.shown, c.answered, c.correct, c.wrong,
    c.timeouts, c.passes, c.ms_sum, c.ms_n, COALESCE(p.option_counts, '{}'::jsonb)
  FROM counts c LEFT JOIN picks p USING (day, topic_id, variant_id, answer_mode, difficulty, release_id, guest,
    first_attempt, synthetic);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END $$;
REVOKE ALL ON FUNCTION analytics.rebuild_question_daily(date[], uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.rebuild_question_daily(date[], uuid[]) TO ka_api;

-- Build the aggregate for every day that has detail today, so reports switch to it with nothing missing.
SELECT analytics.rebuild_question_daily(array_agg(day), array_agg(topic_id))
FROM (SELECT DISTINCT day, topic_id FROM analytics.topic_answers) k;

-- Where the per-question detail is complete from is kept in analytics.job_state ('topic_answers_detail'), written by
-- the purge job the first time it moves it. No row means 1970-01-01: no seed row here, because a migration that
-- writes rows breaks the backup restore, which applies migrations to an empty database before loading the data.

-- 7. The answer archive writer is removed (Owner 2026-12-12: no R2 archive). The record of any batch written before
-- stays as history and becomes read-only for the runtime role.
REVOKE INSERT, UPDATE ON ops.archive_batches FROM ka_api;
