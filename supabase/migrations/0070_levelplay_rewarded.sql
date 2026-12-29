-- LIVEOPS-05: retain the unique provider transaction and existing wallet/claim invariants.
ALTER TABLE economy.ad_sessions DROP CONSTRAINT ad_sessions_provider_check,
  ADD CONSTRAINT ad_sessions_reward_provider_check CHECK (provider IN ('mock', 'admob', 'levelplay', 'ticket'));
