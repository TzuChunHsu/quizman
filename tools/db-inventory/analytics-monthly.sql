-- Read-only rehearsal on schema 0032+. Use a complete Taipei month: psql -v sample_month=2026-11-01 -f this-file.
-- The projections repeat this month's observed volume. They do not authorize retention or define older reports.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '12s';
SET LOCAL lock_timeout = '1s';

SELECT to_regclass('analytics.topic_player_daily') IS NOT NULL
   AND to_regclass('analytics.question_daily_corrections') IS NOT NULL AS monthly_available \gset
\if :monthly_available

\if :{?sample_month}
\else
SELECT (date_trunc('month', CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Taipei') - interval '1 month')::date AS sample_month \gset
\endif

WITH bounds AS (
  SELECT date_trunc('month', :'sample_month'::date)::date AS first_day,
    (date_trunc('month', :'sample_month'::date) + interval '1 month')::date AS next_month
), player_daily AS (
  SELECT d.* FROM analytics.topic_player_daily d, bounds b
  WHERE d.day >= b.first_day AND d.day < b.next_month
    AND NOT d.synthetic
    AND NOT EXISTS (
      SELECT 1 FROM analytics.exclusions e WHERE e.revoked_at IS NULL AND e.kind = 'USER' AND e.target = d.user_id
    )
), player_month AS (
  SELECT count(*) AS player_daily_rows, count(DISTINCT day) AS player_days_with_rows,
    count(DISTINCT user_id) FILTER (WHERE started > 0) AS exact_monthly_started_players,
    count(DISTINCT user_id) FILTER (WHERE passed > 0) AS exact_monthly_passed_players,
    count(DISTINCT (day, user_id)) FILTER (WHERE started > 0) AS started_player_days,
    coalesce(sum(started), 0) AS started,
    coalesce(sum(passed), 0) AS passed,
    count(DISTINCT (topic_id, answer_mode, difficulty, release_id, guest, first_time, prompt_types))
      AS projected_topic_month_cells
  FROM player_daily
), question_inputs AS (
  SELECT q.day, q.topic_id, q.variant_id, q.answer_mode, q.difficulty, q.release_id,
    q.guest, q.first_attempt, q.prompt_type, q.answered, q.correct, q.ms_sum, q.ms_n, false AS correction
  FROM analytics.question_daily q, bounds b
  WHERE q.day >= b.first_day AND q.day < b.next_month AND NOT q.synthetic
  UNION ALL
  SELECT c.day, c.topic_id, c.variant_id, c.answer_mode, c.difficulty, c.release_id,
    c.guest, c.first_attempt, c.prompt_type, c.answered, c.correct, c.ms_sum, c.ms_n, true AS correction
  FROM analytics.question_daily_corrections c, bounds b
  WHERE c.day >= b.first_day AND c.day < b.next_month AND NOT c.synthetic
), question_month AS (
  SELECT count(*) FILTER (WHERE NOT correction) AS question_daily_rows,
    count(DISTINCT day) FILTER (WHERE NOT correction) AS question_days_with_rows,
    count(*) FILTER (WHERE correction) AS correction_rows,
    coalesce(sum(answered), 0) AS adjusted_answers,
    coalesce(sum(correct), 0) AS adjusted_correct,
    coalesce(sum(ms_sum), 0) AS adjusted_answer_ms_sum,
    coalesce(sum(ms_n), 0) AS adjusted_answer_ms_n,
    count(DISTINCT (topic_id, variant_id, answer_mode, difficulty, release_id, guest, first_attempt, prompt_type))
      AS projected_question_month_cells
  FROM question_inputs
), cohort AS (
  SELECT b.*, p.*, q.* FROM bounds b, player_month p, question_month q
  WHERE b.next_month <= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Taipei')::date
)
SELECT m.months AS projection_horizon_months, c.*,
  round(c.player_daily_rows::numeric * least(30 * m.months, 90) / (c.next_month - c.first_day))
    AS projected_detailed_player_daily_rows,
  round(c.question_daily_rows::numeric * least(30 * m.months, 90) / (c.next_month - c.first_day))
    AS projected_detailed_question_daily_rows,
  (c.projected_topic_month_cells + c.projected_question_month_cells) * least(m.months, 24)
    AS projected_monthly_summary_rows
FROM cohort c CROSS JOIN (VALUES (1), (6), (12), (24)) AS m(months)
ORDER BY m.months;

\else
\echo 'Monthly rehearsal unavailable. analytics.topic_player_daily and analytics.question_daily_corrections are required.'
\endif
COMMIT;
