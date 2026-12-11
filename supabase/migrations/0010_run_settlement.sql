-- Reward breakdown survives a reload (KI-REV-06, T03-03/04, handoff B07).
--
-- settle() computed the run's rewards (first clear, first three stars, refill, XP, classic score) and returned them
-- only in the response to the last answer or to finish. A reload, a lost response or a second device saw the report
-- card without them. The breakdown is now stored once, in the same transaction as settled_at, and returned with the
-- run. It is a read-only record of what the ledger already holds: it never grants anything.

ALTER TABLE game.solo_runs ADD COLUMN settlement jsonb;
