-- Read-only aggregates. Run on the game database after 0032; the first two queries also work on 0026.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '12s';
SET LOCAL lock_timeout = '1s';

SELECT day, count(*) AS runs, count(DISTINCT user_id) AS players,
  count(DISTINCT topic_id) AS topics, count(DISTINCT release_id) AS releases,
  count(DISTINCT (answer_mode, difficulty, guest)) AS active_mode_tier_audience_cells
FROM analytics.topic_runs
WHERE day >= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Taipei')::date - 29
GROUP BY day ORDER BY day;

SELECT a.day, count(*) AS answers, count(DISTINCT a.variant_id) AS variants,
  count(*) FILTER (WHERE r.run_id IS NULL) AS answers_without_run_detail,
  count(DISTINCT (a.topic_id, a.answer_mode, a.difficulty, r.release_id, r.guest, r.attempt_no = 1, r.synthetic))
    FILTER (WHERE r.run_id IS NOT NULL) AS dimensional_cells
FROM analytics.topic_answers a LEFT JOIN analytics.topic_runs r ON r.run_id = a.run_id
WHERE a.day >= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Taipei')::date - 29
GROUP BY a.day ORDER BY a.day;

SELECT day, count(*) AS player_daily_rows, count(DISTINCT user_id) AS players,
  count(DISTINCT (topic_id, answer_mode, difficulty, release_id, guest, first_time, synthetic, prompt_types)) AS dimensional_cells
FROM analytics.topic_player_daily
WHERE day >= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Taipei')::date - 29
GROUP BY day ORDER BY day;

SELECT day, count(*) AS question_daily_rows, count(DISTINCT variant_id) AS variants,
  count(DISTINCT (topic_id, answer_mode, difficulty, release_id, guest, first_attempt, synthetic)) AS dimensional_cells
FROM analytics.question_daily
WHERE day >= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Taipei')::date - 29
GROUP BY day ORDER BY day;

COMMIT;
