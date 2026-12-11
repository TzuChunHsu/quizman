-- Topic analytics (Owner addendum 2026-12-11 topics & analytics §5–8, §10; NEW-ANALYTICS-*; docs/ANALYTICS_METRICS.md).
-- Facts are copied from the server's own settlement records (solo_runs, solo_answers, entry_spends, topic_rewards) by
-- an incremental, idempotent job; nothing here is sent by the app. The game tables stay the source of truth: facts can
-- be dropped and rebuilt (backfill) at any time. Dashboards never scan the game tables.
CREATE SCHEMA IF NOT EXISTS analytics;
REVOKE ALL ON SCHEMA analytics FROM PUBLIC;
REVOKE ALL ON SCHEMA analytics FROM anon, authenticated;
GRANT USAGE ON SCHEMA analytics TO ka_api;

-- One row per topic run that has ended (FINISHED or CANCELLED). `day` is the Asia/Taipei date the run started.
CREATE TABLE analytics.topic_runs (
  run_id            uuid PRIMARY KEY,
  user_id           uuid NOT NULL,
  topic_id          uuid NOT NULL,
  answer_mode       text NOT NULL,
  difficulty        text NOT NULL,
  release_id        text NOT NULL,
  day               date NOT NULL,
  started_at        timestamptz NOT NULL,
  finished_at       timestamptz NOT NULL,
  outcome           text NOT NULL CHECK (outcome IN ('COMPLETED', 'ABANDONED', 'CANCELLED')),
  finish_reason     text,
  question_count    int NOT NULL,
  answered          int NOT NULL,
  correct           int NOT NULL,
  timeouts          int NOT NULL,
  passes            int NOT NULL,
  stars             int NOT NULL CHECK (stars BETWEEN 0 AND 3),
  passed            boolean NOT NULL,   -- completed with ≥ 1 star (the approved first-clear rule)
  three_star        boolean NOT NULL,
  duration_ms       bigint NOT NULL,
  answer_ms_sum     bigint NOT NULL,    -- answers with a measured time only
  answer_ms_n       int NOT NULL,
  credits_spent     int NOT NULL,       -- 愛的小手, net of refunds
  reward_coins      bigint NOT NULL,    -- first-clear / first-three-star coins paid for this run
  guest             boolean NOT NULL,   -- account type when the fact was (re)built
  attempt_no        int NOT NULL,       -- nth non-cancelled run of this player for topic + answer mode + difficulty
  topic_attempt_no  int NOT NULL,       -- nth non-cancelled run of this player in the topic (1 = first time)
  synthetic         boolean NOT NULL,   -- used placeholder/synthetic questions (development content)
  built_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX topic_runs_topic_day ON analytics.topic_runs (topic_id, day);
CREATE INDEX topic_runs_day ON analytics.topic_runs (day);
CREATE INDEX topic_runs_user ON analytics.topic_runs (user_id, topic_id);

-- One row per question that was shown (opened) in a topic run.
CREATE TABLE analytics.topic_answers (
  run_id               uuid NOT NULL,
  question_index       int NOT NULL,
  user_id              uuid NOT NULL,
  topic_id             uuid NOT NULL,
  answer_mode          text NOT NULL,
  difficulty           text NOT NULL,
  day                  date NOT NULL,
  question_id          uuid NOT NULL,
  question_version_id  uuid NOT NULL,
  variant_id           uuid NOT NULL,
  prompt_type          text NOT NULL,
  answer_kind          text,            -- OPTION / TEXT / PASS / TIMEOUT; NULL = shown but the run ended first
  option_id            text,
  is_correct           boolean NOT NULL,
  elapsed_ms           int,
  PRIMARY KEY (run_id, question_index)
);
CREATE INDEX topic_answers_topic_day ON analytics.topic_answers (topic_id, day);
CREATE INDEX topic_answers_question ON analytics.topic_answers (question_id, day);

-- Test accounts, cheating and voided runs are left out of every metric. Reversible (revoked_at), never deleted.
CREATE TABLE analytics.exclusions (
  exclusion_id  bigserial PRIMARY KEY,
  kind          text NOT NULL CHECK (kind IN ('USER', 'RUN')),
  target        uuid NOT NULL,
  reason        text NOT NULL CHECK (reason IN ('TEST_ACCOUNT', 'CHEATING', 'VOIDED', 'OTHER')),
  note          text CHECK (note IS NULL OR length(note) <= 500),
  request_id    uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  revoked_at    timestamptz,
  revoke_request_id uuid
);
CREATE UNIQUE INDEX exclusions_active ON analytics.exclusions (kind, target) WHERE revoked_at IS NULL;

-- Daily rollup per topic / answer mode / difficulty / account type, without synthetic or excluded runs. Rebuilt for
-- every (day, topic) the job touches and whenever an exclusion changes. Sums only: distinct players over a range are
-- always counted from topic_runs, never by adding daily numbers.
CREATE TABLE analytics.topic_daily (
  day            date NOT NULL,
  topic_id       uuid NOT NULL,
  answer_mode    text NOT NULL,
  difficulty     text NOT NULL,
  guest          boolean NOT NULL,
  started        int NOT NULL,
  completed      int NOT NULL,
  passed         int NOT NULL,
  three_star     int NOT NULL,
  abandoned      int NOT NULL,
  cancelled      int NOT NULL,
  answered       int NOT NULL,
  correct        int NOT NULL,
  duration_ms    bigint NOT NULL,
  credits_spent  bigint NOT NULL,
  reward_coins   bigint NOT NULL,
  players        int NOT NULL,      -- distinct players that day (not additive across days)
  PRIMARY KEY (day, topic_id, answer_mode, difficulty, guest)
);

CREATE TABLE analytics.job_state (
  name        text PRIMARY KEY,
  cursor_at   timestamptz NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  last_result jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- The job reads ended topic runs by finish time, and attempt numbers by player.
CREATE INDEX solo_runs_topic_finished ON game.solo_runs (finished_at) WHERE mode = 'TOPIC';
CREATE INDEX solo_runs_topic_player ON game.solo_runs (user_id, topic_id, started_at) WHERE mode = 'TOPIC';
CREATE INDEX entry_spends_refunded ON economy.entry_spends (refunded_at) WHERE refunded_at IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['analytics.topic_runs', 'analytics.topic_answers', 'analytics.exclusions',
                           'analytics.topic_daily', 'analytics.job_state'] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY api_all ON %s TO ka_api USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON analytics.topic_runs, analytics.topic_answers, analytics.topic_daily,
  analytics.job_state TO ka_api;
GRANT SELECT, INSERT, UPDATE ON analytics.exclusions TO ka_api;
GRANT USAGE ON SEQUENCE analytics.exclusions_exclusion_id_seq TO ka_api;
