-- Bounded, participant-only Category Survival results. Stores no answers, names, or rewards.
CREATE TABLE game.cs_match_history (
  user_id uuid NOT NULL REFERENCES game.profiles(user_id) ON DELETE CASCADE,
  match_id uuid NOT NULL,
  ended_at timestamptz NOT NULL,
  rank smallint NOT NULL CHECK (rank >= 1 AND rank <= player_count),
  player_count smallint NOT NULL CHECK (player_count BETWEEN 2 AND 12),
  accepted smallint NOT NULL CHECK (accepted BETWEEN 0 AND 1000),
  won boolean NOT NULL,
  abandoned boolean NOT NULL,
  PRIMARY KEY (user_id, match_id)
);
CREATE INDEX cs_match_history_player_page ON game.cs_match_history(user_id, ended_at DESC, match_id DESC);
CREATE INDEX cs_match_history_expiry ON game.cs_match_history(ended_at);
ALTER TABLE game.cs_match_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE game.cs_match_history FORCE ROW LEVEL SECURITY;
CREATE POLICY cs_match_history_api ON game.cs_match_history
  FOR ALL TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, DELETE ON game.cs_match_history TO ka_api;
