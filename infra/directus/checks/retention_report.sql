-- CMS database retention report (DBL-08). READ-ONLY: every statement is a SELECT; nothing is deleted or changed.
-- Run in the Supabase SQL editor of the CMS database (or psql) before and after the Directus retention settings are
-- turned on, and paste the output into the CMS task. Directus system tables are never cleaned by hand: Directus's
-- own retention job (RETENTION_ENABLED, ACTIVITY_RETENTION, REVISIONS_RETENTION, FLOW_LOGS_RETENTION) does it.
BEGIN TRANSACTION READ ONLY;

-- 1. Size and age of the tables that grow
SELECT 'directus_activity' AS table_name, count(*) AS rows, min("timestamp") AS oldest,
       pg_size_pretty(pg_total_relation_size('directus_activity')) AS size FROM directus_activity
UNION ALL
SELECT 'directus_revisions', count(*), min(a."timestamp"), pg_size_pretty(pg_total_relation_size('directus_revisions'))
FROM directus_revisions r LEFT JOIN directus_activity a ON a.id = r.activity
UNION ALL
SELECT 'directus_sessions', count(*), min(expires), pg_size_pretty(pg_total_relation_size('directus_sessions'))
FROM directus_sessions
UNION ALL
SELECT 'directus_notifications', count(*), min("timestamp"), pg_size_pretty(pg_total_relation_size('directus_notifications'))
FROM directus_notifications
UNION ALL
SELECT 'directus_files', count(*), min(uploaded_on), pg_size_pretty(pg_total_relation_size('directus_files'))
FROM directus_files
UNION ALL
SELECT 'ka_question_imports', count(*), min(date_created), pg_size_pretty(pg_total_relation_size('ka_question_imports'))
FROM ka_question_imports
UNION ALL
SELECT 'ana_reports', count(*), min(generated_at), pg_size_pretty(pg_total_relation_size('ana_reports'))
FROM ana_reports
UNION ALL
SELECT 'ka_cms_access_reports', count(*), min(ran_at), pg_size_pretty(pg_total_relation_size('ka_cms_access_reports'))
FROM ka_cms_access_reports
ORDER BY 1;

-- 2. Expired sessions still stored (Directus removes them on its own; a large number means it does not)
SELECT count(*) AS expired_sessions FROM directus_sessions WHERE expires < now();

-- 3. Activity and revisions older than the proposed limits (what Directus's retention job would remove)
SELECT
  (SELECT count(*) FROM directus_activity WHERE "timestamp" < now() - interval '90 days') AS activity_over_90d,
  (SELECT count(*) FROM directus_revisions r JOIN directus_activity a ON a.id = r.activity
    WHERE a."timestamp" < now() - interval '30 days') AS revisions_over_30d;

-- 4. Projection tables (rebuildable from the game database with a full re-sync)
SELECT 'ops_players' AS table_name, count(*) AS rows, count(*) FILTER (WHERE tombstoned) AS tombstoned,
       max("cursor") AS last_cursor FROM ops_players
UNION ALL SELECT 'ops_matches', count(*), count(*) FILTER (WHERE tombstoned), max("cursor") FROM ops_matches
UNION ALL SELECT 'ops_purchases', count(*), count(*) FILTER (WHERE tombstoned), max("cursor") FROM ops_purchases
UNION ALL SELECT 'ops_reports', count(*), count(*) FILTER (WHERE tombstoned), max("cursor") FROM ops_reports;

-- 5. Files that no item references (candidates for an Owner-approved cleanup; nothing is removed here).
-- A file is kept if a media item uses it as its source or thumbnail, or a report uses it as one of its CSVs.
SELECT f.id, f.filename_disk, f.type, f.filesize, f.uploaded_on
FROM directus_files f
WHERE NOT EXISTS (SELECT 1 FROM ka_media m WHERE m.source = f.id OR m.thumb = f.id)
  AND NOT EXISTS (SELECT 1 FROM ana_reports r WHERE f.id IN (r.topics_csv, r.trend_csv, r.questions_csv))
  AND NOT EXISTS (SELECT 1 FROM directus_users u WHERE u.avatar = f.id)
  AND NOT EXISTS (SELECT 1 FROM directus_settings s WHERE f.id IN (s.project_logo, s.public_foreground, s.public_background, s.public_favicon))
ORDER BY f.uploaded_on
LIMIT 500;

ROLLBACK;
