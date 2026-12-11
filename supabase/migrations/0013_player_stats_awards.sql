-- Player statistics, achievements and milestones (handoff D, NEW-PROF-01/03/04/05).
--
-- game.player_stats is a server-side projection updated in the same transaction as solo settlement and match
-- settlement (services/api/src/services/stats.ts). game.stat_events records which settlement already counted, so a
-- replay or retry never counts twice. game.player_awards holds unlocked achievements and reached milestone tiers,
-- one row per (player, award): the primary key is the grant key. Rewards are not granted yet (Owner approval).
--
-- Scopes: 'ALL', a mode ('CLASSIC', 'TOPIC', 'RANKED', 'ROOM') or a mode and answer mode ('TOPIC:TEXT_ENTRY').

CREATE TABLE game.player_stats (
  user_id      uuid NOT NULL,
  scope        text NOT NULL CHECK (scope ~ '^(ALL|(CLASSIC|TOPIC|RANKED|ROOM)(:(MULTIPLE_CHOICE|TEXT_ENTRY))?)$'),
  games        int NOT NULL DEFAULT 0 CHECK (games >= 0),
  questions    int NOT NULL DEFAULT 0 CHECK (questions >= 0),
  correct      int NOT NULL DEFAULT 0 CHECK (correct >= 0 AND correct <= questions),
  wins         int NOT NULL DEFAULT 0 CHECK (wins >= 0),
  losses       int NOT NULL DEFAULT 0 CHECK (losses >= 0),
  draws        int NOT NULL DEFAULT 0 CHECK (draws >= 0),
  best_score   bigint,
  best_levels  int,
  play_ms      bigint NOT NULL DEFAULT 0 CHECK (play_ms >= 0),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, scope)
);

CREATE TABLE game.stat_events (
  event_key   text PRIMARY KEY,          -- 'run:<run_id>' or 'match:<match_id>:<user_id>'
  user_id     uuid NOT NULL,
  applied_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE game.player_awards (
  user_id             uuid NOT NULL,
  award_id            text NOT NULL,      -- achievement id, or 'ms:<family>:<tier>'
  kind                text NOT NULL CHECK (kind IN ('ACHIEVEMENT', 'MILESTONE')),
  definition_version  int NOT NULL,
  unlocked_at         timestamptz NOT NULL,
  source_event        text,               -- stat_events.event_key that crossed the threshold, NULL for backfill
  PRIMARY KEY (user_id, award_id)
);
CREATE INDEX player_awards_recent ON game.player_awards (user_id, unlocked_at DESC);

-- History: count finished, settled solo runs and completed matches that were settled before this migration.
WITH runs AS (
  SELECT r.user_id, r.mode, r.answer_mode, r.run_id::text AS key,
         coalesce((r.engine_state->>'questionsAnswered')::int, (r.engine_state->>'answered')::int, 0) AS questions,
         r.correct,
         CASE WHEN r.mode = 'CLASSIC' THEN r.score END AS score,
         CASE WHEN r.mode = 'CLASSIC' THEN r.levels_cleared END AS levels,
         greatest(0, (extract(epoch FROM (r.finished_at - r.started_at)) * 1000)::bigint) AS play_ms
  FROM game.solo_runs r WHERE r.state = 'FINISHED' AND r.settled_at IS NOT NULL
), pvp AS (
  SELECT mp.user_id, m.kind AS mode, m.answer_mode, m.match_id::text || ':' || mp.user_id::text AS key,
         CASE WHEN mp.abandoned THEN least(mp.correct, m.question_count) ELSE m.question_count END AS questions,
         least(mp.correct, m.question_count) AS correct,
         mp.outcome
  FROM game.match_players mp JOIN game.matches m USING (match_id)
  -- a ranked leaver still played a rated game and lost it; a room leaver is not counted
  WHERE m.status = 'COMPLETED' AND (m.kind = 'RANKED' OR NOT mp.abandoned)
), rows AS (
  SELECT user_id, mode, answer_mode, questions, correct, score, levels, play_ms,
         0 AS wins, 0 AS losses, 0 AS draws FROM runs
  UNION ALL
  SELECT user_id, mode, answer_mode, questions, correct, NULL, NULL, 0,
         (outcome = 'WIN')::int, (outcome = 'LOSS')::int, (outcome = 'DRAW')::int FROM pvp
)
INSERT INTO game.player_stats (user_id, scope, games, questions, correct, wins, losses, draws, best_score, best_levels, play_ms)
SELECT user_id,
       CASE WHEN mode IS NULL THEN 'ALL' WHEN answer_mode IS NULL THEN mode ELSE mode || ':' || answer_mode END,
       count(*), sum(questions), sum(correct), sum(wins), sum(losses), sum(draws), max(score), max(levels), sum(play_ms)
FROM rows
GROUP BY GROUPING SETS ((user_id), (user_id, mode), (user_id, mode, answer_mode));

INSERT INTO game.stat_events (event_key, user_id)
SELECT 'run:' || run_id, user_id FROM game.solo_runs WHERE state = 'FINISHED' AND settled_at IS NOT NULL;
INSERT INTO game.stat_events (event_key, user_id)
SELECT 'match:' || mp.match_id || ':' || mp.user_id, mp.user_id
FROM game.match_players mp JOIN game.matches m USING (match_id)
WHERE m.status = 'COMPLETED' AND (m.kind = 'RANKED' OR NOT mp.abandoned);

GRANT SELECT, INSERT, UPDATE ON game.player_stats, game.stat_events, game.player_awards TO ka_api;
