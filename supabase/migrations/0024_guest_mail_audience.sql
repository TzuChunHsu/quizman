-- Guest policy (Owner decision 2026-12-11, docs/GUEST_POLICY.md rule 5): guests may claim eligible free official
-- event rewards and maintenance compensation. A new audience, ALL_PLAYERS, reaches registered players and guests alike,
-- with two guards against farming anonymous accounts (checked in services/api/src/services/mail.ts):
--   * the account existed at or before audience_cutoff (default: publish time), as for ALL_REGISTERED, and
--   * a guest also finished at least one formal run that started at or before the cutoff.
-- A claim is still once per campaign and player (mail_state), and binding keeps the same user id, so linking an
-- account never opens a second claim. Attachments stay free currency only (coins, play credits); gems cannot be sent.
ALTER TABLE game.mail_campaigns DROP CONSTRAINT mail_campaigns_audience_check;
ALTER TABLE game.mail_campaigns ADD CONSTRAINT mail_campaigns_audience_check
  CHECK (audience IN ('ALL_REGISTERED', 'ALL_PLAYERS', 'USER_LIST', 'NOTICE_ALL'));
