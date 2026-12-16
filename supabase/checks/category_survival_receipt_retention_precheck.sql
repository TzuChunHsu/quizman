-- Read-only Category Survival receipt-retention preflight for staging.
-- Run as an authorized operator with visibility into all candidate rows.
-- This report is diagnostic only: zero evidence loss now is not authorization to enable a TTL.
-- The timeout deliberately fails closed. It emits counts, not answers, receipts, or hashes.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '1s';

WITH per_candidate AS (
  SELECT category_id, normalized_answer,
         count(*) AS receipts,
         count(*) FILTER (WHERE expires_at > transaction_timestamp()) AS kept_receipts,
         count(DISTINCT match_id) AS matches,
         count(DISTINCT match_id) FILTER (WHERE expires_at > transaction_timestamp()) AS kept_matches,
         count(DISTINCT group_hash) AS groups,
         count(DISTINCT group_hash) FILTER (WHERE expires_at > transaction_timestamp()) AS kept_groups
  FROM game.cs_candidate_receipts
  GROUP BY category_id, normalized_answer
)
SELECT transaction_timestamp() AS evaluated_at,
       coalesce(sum(e.receipts), 0) AS observed_receipts,
       coalesce(sum(e.receipts - e.kept_receipts), 0) AS expiring_replay_keys,
       coalesce(sum(e.matches - e.kept_matches), 0) AS lost_candidate_match_keys,
       coalesce(sum(e.groups - e.kept_groups), 0) AS lost_candidate_group_keys,
       count(*) FILTER (
         WHERE c.candidate_id IS NOT NULL AND (
           c.accepted_count <> coalesce(e.receipts, 0)
           OR c.distinct_match_count <> coalesce(e.matches, 0)
           OR c.distinct_group_hash_count <> coalesce(e.groups, 0)
         )
       ) AS candidates_with_existing_evidence_drift,
       count(*) FILTER (WHERE c.candidate_id IS NULL) AS receipt_groups_without_candidate,
       'BLOCKED: durable replay and distinct evidence must be separated before receipt expiry'
         AS activation_decision
FROM per_candidate e
FULL OUTER JOIN game.cs_candidate_answers c USING (category_id, normalized_answer);

ROLLBACK;
