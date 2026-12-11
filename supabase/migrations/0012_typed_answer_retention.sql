-- Retention of typed solo answers (KI-SEC-04, handoff B12).
--
-- game.solo_answers.private_text keeps what a player typed so a disputed answer can be checked. 0003 promised short
-- retention but nothing purged it. The scheduled prune job now clears it after TYPED_ANSWER_RETENTION_DAYS
-- (services/api/src/jobs/tasks.ts), and account deletion clears it at once. The partial index keeps that sweep cheap.

CREATE INDEX solo_answers_private_text_age ON game.solo_answers (received_at) WHERE private_text IS NOT NULL;
