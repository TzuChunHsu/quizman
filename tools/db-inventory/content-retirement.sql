-- DBOPT-05. Diagnostic estimates only: rows listed here do not carry authorization for deletion.
-- Catalog constraints are only one input. Backup manifests, R2 objects and DO references require separate evidence.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '12s';
SET LOCAL lock_timeout = '1s';

WITH rollback_releases AS (
  SELECT r.release_id
  FROM content.releases r
  WHERE r.status = 'VERIFIED'
    AND NOT EXISTS (SELECT 1 FROM content.active_release a WHERE a.release_id = r.release_id)
    AND EXISTS (SELECT 1 FROM content.active_release_history h WHERE h.to_release = r.release_id)
  ORDER BY r.seq DESC LIMIT 2
), release_report AS (
  SELECT r.release_id, r.status, r.seq, r.created_at, r.verified_at,
    EXISTS (SELECT 1 FROM content.active_release a WHERE a.release_id = r.release_id) AS active,
    EXISTS (SELECT 1 FROM rollback_releases b WHERE b.release_id = r.release_id) AS rollback_floor,
    greatest(r.created_at, r.verified_at) >= CURRENT_TIMESTAMP - interval '30 days' AS recent,
    r.summary->>'bankMembershipReleaseId' AS bank_membership_release,
    EXISTS (SELECT 1 FROM content.releases consumer
            WHERE consumer.summary->>'bankMembershipReleaseId' = r.release_id) AS recurring_bank_reference,
    EXISTS (SELECT 1 FROM game.solo_runs s WHERE s.release_id = r.release_id) AS solo_run_reference,
    EXISTS (SELECT 1 FROM game.match_plans m WHERE m.release_id = r.release_id) AS match_plan_reference,
    EXISTS (SELECT 1 FROM game.rooms g WHERE g.release_id = r.release_id) AS room_reference,
    EXISTS (SELECT 1 FROM analytics.topic_runs t WHERE t.release_id = r.release_id) AS analytics_run_reference
  FROM content.releases r
  ORDER BY r.seq DESC
  LIMIT 100
)
SELECT p.*,
  (SELECT count(*) FROM content.release_variants rv WHERE rv.release_id = p.release_id) AS variants,
  (SELECT count(*) FROM content.release_topic_variants tv WHERE tv.release_id = p.release_id) AS topic_variants
FROM release_report p
ORDER BY p.seq DESC;

-- Unreferenced in the release index only. Active plans and history can still use these variant IDs.
SELECT count(*) AS variants_outside_release_index,
  coalesce(sum(a.aliases), 0) AS aliases_for_these_variants
FROM content.answer_variants v
CROSS JOIN LATERAL (SELECT count(*) AS aliases FROM content.answer_aliases a WHERE a.variant_id = v.variant_id) a
WHERE NOT EXISTS (SELECT 1 FROM content.release_variants r WHERE r.variant_id = v.variant_id);

-- The base media case works at 0026, which already has topic cover and thumbnail fields.
-- Return a count only. A missing reference in these tables cannot prove R2 deletion is safe.
SELECT count(*) AS media_versions_without_prompt_or_topic_reference
FROM content.media_versions m
WHERE NOT EXISTS (SELECT 1 FROM content.prompt_versions p WHERE p.media_version_id = m.media_version_id)
  AND NOT EXISTS (SELECT 1 FROM content.release_topics t WHERE m.media_version_id IN (t.cover_media_id,t.cover_thumb_media_id));

SELECT ns.nspname AS source_schema, t.relname AS source_table, target.relname AS target_table,
  pg_get_constraintdef(f.oid) AS constraint_definition
FROM pg_constraint f
JOIN pg_class t ON t.oid = f.conrelid
JOIN pg_namespace ns ON ns.oid = t.relnamespace
JOIN pg_class target ON target.oid = f.confrelid
JOIN pg_namespace tn ON tn.oid = target.relnamespace
WHERE f.contype = 'f' AND tn.nspname = 'content'
  AND target.relname IN ('releases','release_variants','release_topic_variants','answer_variants','media_versions')
ORDER BY source_schema, source_table, target_table, f.conname;

COMMIT;
