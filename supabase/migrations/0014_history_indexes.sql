-- Player history and ranked summary (handoff D, NEW-PROF-02): keyset pagination per user without full scans.
CREATE INDEX solo_runs_user_history ON game.solo_runs (user_id, started_at DESC, run_id DESC);
CREATE INDEX match_players_user ON game.match_players (user_id, match_id);
CREATE INDEX matches_ended ON game.matches (ended_at DESC, match_id DESC);
CREATE INDEX rating_history_user ON game.rating_history (user_id, season_id, answer_mode);
