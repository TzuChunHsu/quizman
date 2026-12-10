-- Players, solo runs, progress, matches, ratings (plan §08, §08.1, §08.2).

CREATE TABLE game.profiles (
  user_id               uuid PRIMARY KEY,           -- Supabase auth.users.id (stable UUID)
  is_guest              boolean NOT NULL DEFAULT false,
  nickname              text NOT NULL,
  nickname_changed_at   timestamptz,
  nickname_free_change  boolean NOT NULL DEFAULT true,
  public_alias          text NOT NULL,              -- anonymous leaderboard alias
  xp_total              bigint NOT NULL DEFAULT 0 CHECK (xp_total >= 0),
  level                 int NOT NULL DEFAULT 1 CHECK (level >= 1),
  settings              jsonb NOT NULL DEFAULT '{}'::jsonb,
  banned_until          timestamptz,
  ban_reason            text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  deleted_at            timestamptz
);
CREATE TRIGGER profiles_touch BEFORE UPDATE ON game.profiles FOR EACH ROW EXECUTE FUNCTION ops.touch_updated_at();

CREATE TABLE game.solo_runs (
  run_id              uuid PRIMARY KEY,
  user_id             uuid NOT NULL REFERENCES game.profiles,
  mode                text NOT NULL CHECK (mode IN ('CLASSIC', 'TOPIC')),
  answer_mode         text NOT NULL CHECK (answer_mode IN ('MULTIPLE_CHOICE', 'TEXT_ENTRY')),
  topic_id            uuid,
  difficulty          text CHECK (difficulty IN ('EASY', 'NORMAL', 'HARD')),
  release_id          text NOT NULL REFERENCES content.releases,
  config_hash         text NOT NULL,
  ruleset             text NOT NULL,                -- leaderboard ruleset id (mode+answer_mode+config subset hash)
  state               text NOT NULL CHECK (state IN ('NEXT_READY', 'QUESTION_OPEN', 'REVEAL', 'REVIVE_OFFER', 'FINISHED', 'CANCELLED')),
  engine_state        jsonb NOT NULL,
  revision            int NOT NULL DEFAULT 0,
  question_index      int NOT NULL DEFAULT 0,       -- index of the current/next question
  planned_count       int NOT NULL DEFAULT 0,
  revive_deadline_at  timestamptz,
  last_activity_at    timestamptz NOT NULL DEFAULT now(),
  started_at          timestamptz NOT NULL DEFAULT now(),
  finished_at         timestamptz,
  finish_reason       text,
  score               bigint NOT NULL DEFAULT 0,
  correct             int NOT NULL DEFAULT 0,
  levels_cleared      int NOT NULL DEFAULT 0,
  revives_used        int NOT NULL DEFAULT 0 CHECK (revives_used BETWEEN 0 AND 2),
  stars               int CHECK (stars BETWEEN 0 AND 3),
  settled_at          timestamptz,
  CHECK ((mode = 'TOPIC') = (topic_id IS NOT NULL AND difficulty IS NOT NULL))
);
-- one active formal solo run per account
CREATE UNIQUE INDEX solo_one_active ON game.solo_runs (user_id) WHERE state NOT IN ('FINISHED', 'CANCELLED');
CREATE INDEX solo_idle ON game.solo_runs (last_activity_at) WHERE state NOT IN ('FINISHED', 'CANCELLED');

CREATE TABLE game.solo_question_plan (
  run_id          uuid NOT NULL REFERENCES game.solo_runs,
  question_index  int NOT NULL CHECK (question_index >= 0),
  variant_id      uuid NOT NULL REFERENCES content.answer_variants,
  question_id     uuid NOT NULL,
  fact_family_id  uuid NOT NULL,
  difficulty      text NOT NULL,
  category        text NOT NULL,
  option_order    text[],                    -- MC display order (server-shuffled), NULL for TEXT
  limit_ms        int NOT NULL CHECK (limit_ms > 0),
  opened_at       timestamptz,
  deadline_at     timestamptz,
  nonce           text,
  fallback_reason text,
  PRIMARY KEY (run_id, question_index),
  UNIQUE (run_id, fact_family_id)
);

CREATE TABLE game.solo_answers (
  run_id          uuid NOT NULL,
  question_index  int NOT NULL,
  answer_kind     text NOT NULL CHECK (answer_kind IN ('OPTION', 'TEXT', 'PASS', 'TIMEOUT')),
  option_id       text,
  private_text    text CHECK (private_text IS NULL OR octet_length(private_text) <= 256),  -- owner-only, short retention
  matched         text,
  is_correct      boolean NOT NULL,
  received_at     timestamptz NOT NULL,
  elapsed_ms      int,
  request_id      text,
  PRIMARY KEY (run_id, question_index),
  FOREIGN KEY (run_id, question_index) REFERENCES game.solo_question_plan,
  CHECK ((answer_kind = 'OPTION') = (option_id IS NOT NULL)),
  CHECK (answer_kind = 'TEXT' OR private_text IS NULL)
);

-- Bounded recent exposure (pruned by jobs) — plan §02.2 step 7.
CREATE TABLE game.question_exposures (
  user_id          uuid NOT NULL,
  context_id       uuid NOT NULL,             -- run_id or match_id
  question_index   int NOT NULL,
  question_id      uuid NOT NULL,
  fact_family_id   uuid NOT NULL,
  topic_id         uuid,
  answer_mode      text NOT NULL,
  difficulty       text NOT NULL,
  exposed_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, context_id, question_index)
);
CREATE INDEX exposures_recent ON game.question_exposures (user_id, exposed_at DESC);

CREATE TABLE game.topic_progress (
  user_id          uuid NOT NULL REFERENCES game.profiles,
  topic_id         uuid NOT NULL,
  answer_mode      text NOT NULL,
  difficulty       text NOT NULL,
  ruleset          text NOT NULL,
  question_count   int NOT NULL,
  best_stars       int NOT NULL DEFAULT 0 CHECK (best_stars BETWEEN 0 AND 3),
  best_correct     int NOT NULL DEFAULT 0,
  plays            int NOT NULL DEFAULT 0,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, topic_id, answer_mode, difficulty, ruleset)
);
CREATE INDEX topic_board ON game.topic_progress (topic_id, answer_mode, difficulty, ruleset, best_correct DESC, user_id);

CREATE TABLE game.topic_rewards (
  user_id      uuid NOT NULL,
  topic_id     uuid NOT NULL,
  answer_mode  text NOT NULL,
  difficulty   text NOT NULL,
  reward_kind  text NOT NULL CHECK (reward_kind IN ('FIRST_CLEAR', 'FIRST_THREE_STAR')),
  campaign_id  text NOT NULL DEFAULT 'base',
  run_id       uuid NOT NULL,
  amount       bigint NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, topic_id, answer_mode, difficulty, reward_kind, campaign_id)
);

CREATE TABLE game.personal_bests (
  user_id     uuid NOT NULL REFERENCES game.profiles,
  mode        text NOT NULL,
  answer_mode text NOT NULL,
  ruleset     text NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('ANY', 'PURE')),
  score       bigint NOT NULL,
  levels      int NOT NULL,
  revives     int NOT NULL,
  run_id      uuid NOT NULL,
  achieved_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, mode, answer_mode, ruleset, kind)
);
CREATE INDEX pb_board ON game.personal_bests (mode, answer_mode, ruleset, kind, score DESC, user_id);

CREATE TABLE game.level_claims (
  user_id uuid NOT NULL,
  level   int NOT NULL,
  coins   bigint NOT NULL,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, level)
);

CREATE TABLE game.seasons (
  season_id   uuid PRIMARY KEY,
  name        text NOT NULL,
  starts_at   timestamptz NOT NULL,
  ends_at     timestamptz NOT NULL,
  status      text NOT NULL CHECK (status IN ('ACTIVE', 'CLOSING', 'FINALIZED')),
  ruleset_hash text NOT NULL,
  CHECK (ends_at > starts_at)
);
CREATE UNIQUE INDEX one_active_season ON game.seasons ((status)) WHERE status = 'ACTIVE';

CREATE TABLE game.ratings (
  season_id   uuid NOT NULL REFERENCES game.seasons,
  answer_mode text NOT NULL CHECK (answer_mode IN ('MULTIPLE_CHOICE', 'TEXT_ENTRY')),
  user_id     uuid NOT NULL REFERENCES game.profiles,
  rating      int NOT NULL CHECK (rating >= 0),
  wins        int NOT NULL DEFAULT 0,
  losses      int NOT NULL DEFAULT 0,
  draws       int NOT NULL DEFAULT 0,
  games       int NOT NULL DEFAULT 0,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (season_id, answer_mode, user_id)
);
CREATE INDEX ratings_board ON game.ratings (season_id, answer_mode, rating DESC, user_id);

CREATE TABLE game.matches (
  match_id      uuid PRIMARY KEY,
  kind          text NOT NULL CHECK (kind IN ('ROOM', 'RANKED')),
  answer_mode   text NOT NULL,
  season_id     uuid REFERENCES game.seasons,
  ruleset_hash  text NOT NULL,
  status        text NOT NULL CHECK (status IN ('COMPLETED', 'ABORTED', 'NO_CONTEST')),
  question_count int NOT NULL,
  ended_at      timestamptz NOT NULL,
  summary_hash  text NOT NULL,
  settled_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE game.match_players (
  match_id      uuid NOT NULL REFERENCES game.matches,
  user_id       uuid NOT NULL,
  total         int NOT NULL,
  correct       int NOT NULL,
  rank          int NOT NULL,
  outcome       text CHECK (outcome IN ('WIN', 'LOSS', 'DRAW')),
  abandoned     boolean NOT NULL,
  valid_for_reward boolean NOT NULL,
  coins_awarded bigint NOT NULL DEFAULT 0,
  xp_awarded    int NOT NULL DEFAULT 0,
  PRIMARY KEY (match_id, user_id)
);

CREATE TABLE game.rating_history (
  match_id    uuid NOT NULL REFERENCES game.matches,
  user_id     uuid NOT NULL,
  season_id   uuid NOT NULL,
  answer_mode text NOT NULL,
  before      int NOT NULL,
  after       int NOT NULL,
  delta       int NOT NULL,
  outcome     text NOT NULL,
  PRIMARY KEY (match_id, user_id)
);

-- Global activity lock: a user may hold one queue/room/ranked reservation at a time (plan §03.3).
CREATE TABLE game.activity_reservations (
  user_id     uuid PRIMARY KEY,
  kind        text NOT NULL CHECK (kind IN ('QUEUE', 'ROOM', 'MATCH')),
  ref_id      text NOT NULL,
  answer_mode text,
  expires_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE game.rooms (
  room_id        uuid PRIMARY KEY,
  code           text NOT NULL CHECK (code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  host_user_id   uuid NOT NULL,
  answer_mode    text NOT NULL,
  settings       jsonb NOT NULL,
  invite_hash    text NOT NULL,
  release_id     text NOT NULL,
  config_hash    text NOT NULL,
  status         text NOT NULL CHECK (status IN ('OPEN', 'PLAYING', 'CLOSED')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL
);
CREATE UNIQUE INDEX rooms_code_active ON game.rooms (code) WHERE status <> 'CLOSED';

CREATE TABLE game.match_plans (
  match_id    uuid PRIMARY KEY,
  kind        text NOT NULL,
  answer_mode text NOT NULL,
  release_id  text NOT NULL,
  plan        jsonb NOT NULL,              -- server-only: variants + answer keys for the DO
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE game.reports (
  report_id   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid NOT NULL,
  target_type text NOT NULL,
  target_id   text NOT NULL,
  reason      text NOT NULL,
  note        text,
  context_id  uuid,
  status      text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'TRIAGED', 'RESOLVED', 'REJECTED')),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX reports_open ON game.reports (status, created_at);

CREATE TABLE game.blocks (
  user_id         uuid NOT NULL,
  blocked_user_id uuid NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, blocked_user_id),
  CHECK (user_id <> blocked_user_id)
);
