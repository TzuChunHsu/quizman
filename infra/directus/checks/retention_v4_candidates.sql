-- Counts only. Evaluate the proposed import and report windows without expiring records or changing Directus config.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '8s';
SET LOCAL lock_timeout = '1s';

SELECT status, count(*) AS rows,
  count(*) FILTER (WHERE status = 'imported' AND date_created < now() - interval '30 days' AND csv IS NOT NULL)
    AS import_payloads_past_proposed_window,
  coalesce(sum(octet_length(csv)) FILTER (
    WHERE status = 'imported' AND date_created < now() - interval '30 days'
  ), 0) AS proposed_import_payload_bytes
FROM ka_question_imports
GROUP BY status ORDER BY status;

SELECT status, count(*) AS rows, count(*) FILTER (
    WHERE status = 'DONE' AND generated_at < now() - interval '90 days'
    AND (topics_csv IS NOT NULL OR trend_csv IS NOT NULL OR questions_csv IS NOT NULL)
  ) AS old_reports_with_csv
FROM ana_reports
GROUP BY status ORDER BY status;

COMMIT;
