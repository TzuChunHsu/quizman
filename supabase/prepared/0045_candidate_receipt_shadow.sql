-- PREPARED FOR ISOLATED VERIFICATION ONLY. Not listed in the normal migration bundle.
-- Copy immutable evidence without changing the hot table, ingestion, moderation, or retention.
-- Before hosted use: approve a mixed-version compatibility plan and evidence-retention period.
DO $guard$
BEGIN
  IF current_database() <> 'ka_test_candidate_shadow'
     OR current_setting('quizman.candidate_shadow_fixture', true) IS DISTINCT FROM 'synthetic'
  THEN
    RAISE EXCEPTION 'requires an explicit synthetic candidate fixture';
  END IF;
END
$guard$;
CREATE TABLE game.cs_candidate_receipt_shadow (
  receipt_key text PRIMARY KEY,
  candidate_id uuid NOT NULL,
  match_id uuid NOT NULL,
  group_hash bytea NOT NULL CHECK (octet_length(group_hash) = 32),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX cs_candidate_shadow_match_idx ON game.cs_candidate_receipt_shadow(candidate_id, match_id);
CREATE INDEX cs_candidate_shadow_group_idx ON game.cs_candidate_receipt_shadow(candidate_id, group_hash);
CREATE INDEX cs_candidate_shadow_cursor_idx ON game.cs_candidate_receipts(expires_at, receipt_key);
ALTER TABLE game.cs_candidate_receipt_shadow ENABLE ROW LEVEL SECURITY;
ALTER TABLE game.cs_candidate_receipt_shadow FORCE ROW LEVEL SECURITY;
REVOKE ALL ON game.cs_candidate_receipt_shadow FROM PUBLIC, anon, authenticated, ka_api;

CREATE FUNCTION cleanup.copy_candidate_receipt_shadow(
  p_before timestamptz,
  p_after_time text,
  p_after_key text,
  p_limit integer
) RETURNS TABLE (
  selected_count integer,
  copied_count integer,
  skipped_count integer,
  next_expires_at text,
  next_receipt_key text
)
LANGUAGE plpgsql
SET search_path = pg_catalog
SET lock_timeout = '2s'
AS $body$
DECLARE
  mismatches int;
  exact_after_time timestamptz;
BEGIN
  IF p_after_time IS NOT NULL AND p_after_time !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{6}Z$'
  THEN
    RAISE EXCEPTION 'invalid candidate shadow cursor';
  END IF;
  exact_after_time := p_after_time::timestamptz;
  IF p_before IS NULL OR NOT isfinite(p_before) OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500
    OR (p_after_time IS NULL) <> (p_after_key IS NULL)
    OR (exact_after_time IS NOT NULL AND exact_after_time >= p_before)
  THEN
    RAISE EXCEPTION 'invalid candidate shadow batch';
  END IF;

  -- The copy never treats another transaction's lock as permission to skip an evidence row.
  PERFORM pg_advisory_xact_lock(hashtextextended('quizman:candidate-receipt-shadow', 0));
  WITH page AS MATERIALIZED (
    SELECT r.*
    FROM game.cs_candidate_receipts r
    WHERE r.expires_at < p_before
      AND (r.expires_at, r.receipt_key) > (coalesce(exact_after_time, '-infinity'::timestamptz), coalesce(p_after_key, ''))
    ORDER BY r.expires_at, r.receipt_key LIMIT p_limit FOR SHARE
  ),
  typed AS MATERIALIZED (
    SELECT page.receipt_key, a.candidate_id,
      CASE WHEN page.match_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN page.match_id::uuid END AS match_id,
      CASE WHEN page.group_hash ~ '^[0-9a-f]{64}$' THEN decode(page.group_hash, 'hex') END AS group_hash,
      page.created_at, page.expires_at
    FROM page JOIN game.cs_candidate_answers a USING (category_id, normalized_answer)
  ),
  good AS MATERIALIZED (
    SELECT * FROM typed WHERE match_id IS NOT NULL AND group_hash IS NOT NULL
  ),
  wrote AS (
    INSERT INTO game.cs_candidate_receipt_shadow (receipt_key, candidate_id, match_id, group_hash, created_at, expires_at)
    SELECT * FROM good ON CONFLICT (receipt_key) DO NOTHING RETURNING receipt_key
  ),
  drift AS (
    SELECT count(*)::int AS n
    FROM good g JOIN game.cs_candidate_receipt_shadow s USING (receipt_key)
    WHERE (s.candidate_id, s.match_id, s.group_hash, s.created_at, s.expires_at)
      IS DISTINCT FROM (g.candidate_id, g.match_id, g.group_hash, g.created_at, g.expires_at)
  ),
  last_row AS (
    SELECT expires_at, receipt_key FROM page ORDER BY expires_at DESC, receipt_key DESC LIMIT 1
  )
  SELECT (SELECT count(*)::int FROM page), (SELECT count(*)::int FROM wrote),
         (SELECT count(*)::int FROM page) - (SELECT count(*)::int FROM good),
         (SELECT to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') FROM last_row),
         (SELECT receipt_key FROM last_row), (SELECT n FROM drift)
    INTO selected_count, copied_count, skipped_count, next_expires_at, next_receipt_key, mismatches;

  IF mismatches <> 0 THEN
    RAISE EXCEPTION 'shadow receipt conflict; verify source evidence before retrying';
  END IF;
  RETURN NEXT;
END
$body$;
REVOKE ALL ON FUNCTION cleanup.copy_candidate_receipt_shadow(timestamptz, text, text, integer)
  FROM PUBLIC, anon, authenticated, ka_api;
