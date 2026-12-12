-- Owner decision 2026-12-12 (DBL-02, docs/adr/0022-bounded-solo-plan-lifecycle.md): a solo run's full question plan
-- (game.solo_question_plan) is kept only while it is needed (the run is in progress or can reconnect, settlement and
-- the analytics projection are done, a 7-day support window after settlement, and any open dispute or hold), then
-- deleted. It is not archived to R2. Player results stay in game.solo_runs (score, stars, settlement), game.player_stats,
-- game.personal_bests, leaderboards and analytics.topic_answers, none of which this touches.
--
-- Deploy order: the API works before this migration (plans are never deleted and every column is still written). With
-- it, the scheduler deletes plans that finished their purpose and new plan rows stop copying four values that the
-- immutable content version already holds. Apply it in the SQL editor any time after 0028.

-- 1. Answers no longer point at a plan row. A plan row is deleted 7 days after settlement while game.solo_answers stays
-- until its own retention (180 days, then the verified R2 archive), and an archived batch must be restorable after its
-- plan is gone. Answers still must belong to an existing run. Every answer is written by services/solo.ts in the same
-- transaction that read the plan row under the run's row lock, so the plan link was never the only guard.
ALTER TABLE game.solo_answers DROP CONSTRAINT solo_answers_run_id_question_index_fkey;
ALTER TABLE game.solo_answers
  ADD CONSTRAINT solo_answers_run_id_fkey FOREIGN KEY (run_id) REFERENCES game.solo_runs NOT VALID;
ALTER TABLE game.solo_answers VALIDATE CONSTRAINT solo_answers_run_id_fkey;

-- 2. question_id, difficulty and category are copies of content.question_versions.question_id,
-- content.answer_variants.difficulty and content.question_versions.primary_category for the row's variant_id. Those
-- content rows are immutable (0009 forbids UPDATE and DELETE), so reading through variant_id always gives the values
-- the question was planned with. The API stops writing them once this migration is applied; older rows keep theirs
-- until the plan is deleted. fact_family_id stays written: UNIQUE (run_id, fact_family_id) guarantees that a run never
-- repeats a fact family, and that check has to happen at insert time.
ALTER TABLE game.solo_question_plan ALTER COLUMN question_id DROP NOT NULL;
ALTER TABLE game.solo_question_plan ALTER COLUMN difficulty DROP NOT NULL;
ALTER TABLE game.solo_question_plan ALTER COLUMN category DROP NOT NULL;

-- 3. Holds: keep a run's plan (and anything else a lifecycle job would delete) past its normal end because of a
-- dispute, a security case or a legal request. A hold names one run or one player. Rows are added and released by the
-- Owner in the SQL editor (docs/DATA_RETENTION_POLICY.md "保留（hold）"); the API only reads them. Open player reports and
-- support requests that name a run hold it automatically for 90 days (services/api/src/jobs/plan-lifecycle.ts).
CREATE TABLE ops.data_holds (
  hold_id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_type text NOT NULL CHECK (subject_type IN ('SOLO_RUN', 'USER')),
  subject_id   uuid NOT NULL,
  reason       text NOT NULL CHECK (length(reason) BETWEEN 3 AND 500),
  case_ref     text CHECK (case_ref IS NULL OR length(case_ref) <= 200),
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  released_at  timestamptz,
  released_by  text,
  CHECK ((released_at IS NULL) = (released_by IS NULL))
);
CREATE INDEX data_holds_active ON ops.data_holds (subject_type, subject_id) WHERE released_at IS NULL;
ALTER TABLE ops.data_holds ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.data_holds FORCE ROW LEVEL SECURITY;
CREATE POLICY api_read ON ops.data_holds FOR SELECT TO ka_api USING (true);
GRANT SELECT ON ops.data_holds TO ka_api;
GRANT SELECT ON ops.data_holds TO ka_ops_reader;
CREATE POLICY reader_data_holds ON ops.data_holds FOR SELECT TO ka_ops_reader USING (true);

-- Reports that name a run (context_id) are looked up per run by the plan purge.
CREATE INDEX reports_context ON game.reports (context_id) WHERE context_id IS NOT NULL;
