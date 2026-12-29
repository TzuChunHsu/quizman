-- LIVEOPS-05 / LIVEOPS-07. Deploy the ticket-free API first. Existing ad rows remain untouched.
-- Keep the method column for ad writers and the provider constraint name used by the LevelPlay readiness check.
-- Validation fails atomically if a database contains a historical ticket. Never erase reward evidence.
ALTER TABLE economy.ad_sessions
  DROP CONSTRAINT ad_sessions_check1,
  DROP CONSTRAINT ad_sessions_method_check,
  DROP CONSTRAINT ad_sessions_reward_provider_check,
  ADD CONSTRAINT ad_sessions_method_check CHECK (method = 'AD'),
  ADD CONSTRAINT ad_sessions_reward_provider_check CHECK (provider IN ('mock', 'admob', 'levelplay'));
