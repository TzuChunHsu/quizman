-- Verification age (pool.verificationDays, KI-CFG-06 / KI-REV-07).
-- A release records whether each question is volatile (time-sensitive). Candidate loading and pool health skip a
-- variant whose release verified_at is older than verificationDays.volatile (volatile) or .stable (everything else).
-- Rows published before this migration are treated as stable.
ALTER TABLE content.release_variants ADD COLUMN volatile boolean NOT NULL DEFAULT false;
