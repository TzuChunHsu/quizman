-- Freeze the earned definition and its item catalog in the same write as the unlock.
ALTER TABLE game.player_awards
  ADD COLUMN definition_snapshot jsonb,
  ADD COLUMN unlock_release_id text REFERENCES content.releases,
  ADD CONSTRAINT award_snapshot_identity CHECK (definition_snapshot IS NULL OR
    (kind = 'ACHIEVEMENT' AND definition_snapshot ->> 'id' = award_id
      AND (definition_snapshot ->> 'version')::int = definition_version));

ALTER TABLE game.player_counters DROP CONSTRAINT player_counters_counter_check,
  ADD CONSTRAINT player_counters_counter_check CHECK (counter IN (
    'activeDays', 'loginStreak', 'loginStreakBest', 'lastActiveDay', 'missionsCompleted',
    'weeklyMissionsCompleted', 'dailyChests', 'survivalGames', 'streakBreaks',
    'perfectSolo', 'survivalAnswers', 'survivalWins'
  ));
