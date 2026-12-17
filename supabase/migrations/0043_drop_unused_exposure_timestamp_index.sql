-- Merge updates always change updated_at. No application reader, retention job, FK or constraint uses
-- this non-unique index; exposure reads use the existing (user_id, segment_id) primary key.
-- Fail rather than waiting behind a long-lived session. No exposure data or RLS policy is changed.
DO $exposure_index$
DECLARE previous_timeout text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout', '2s', true);
  DROP INDEX IF EXISTS game.idx_player_long_term_exposures_updated;
  PERFORM set_config('lock_timeout', previous_timeout, true);
END
$exposure_index$;
