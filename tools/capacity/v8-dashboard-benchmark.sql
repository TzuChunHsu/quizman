-- V8 dashboard load fixture for a scratch database migrated to 0054 (never a hosted one).
-- 100,000 profiles over 120 days, about 0.8 million activity days and 2 million coin and gem ledger rows.
-- Used by v8-dashboard-benchmark.ts; numbers are in v8-dashboard-notes.md.
\set ON_ERROR_STOP on
DO $$ BEGIN
  IF current_database() !~ '^bench' THEN RAISE EXCEPTION 'refusing: run only in a scratch database named bench*'; END IF;
END $$;
INSERT INTO game.profiles (user_id, is_guest, nickname, public_alias, created_at)
SELECT gen_random_uuid(), g % 4 = 0, 'p' || g, 'a' || g, now() - (g % 120) * interval '1 day' - (g % 1440) * interval '1 minute'
FROM generate_series(1, 100000) g;
INSERT INTO analytics.player_activity_days (day, user_id, guest)
SELECT d::date, p.user_id, p.is_guest
FROM game.profiles p
CROSS JOIN LATERAL generate_series(p.created_at::date, (now() - interval '1 day')::date, interval '1 day') d
WHERE (hashtext(p.user_id::text || d::text) & 7) = 0 OR d::date = p.created_at::date
ON CONFLICT DO NOTHING;
CREATE TEMP TABLE bench_users AS SELECT row_number() OVER (ORDER BY user_id) - 1 AS n, user_id FROM game.profiles;
CREATE INDEX ON bench_users (n);
INSERT INTO economy.ledger (user_id, currency, delta, balance_after, source_type, source_id, transaction_group, created_at)
SELECT u.user_id, CASE WHEN g % 10 = 0 THEN 'gems' ELSE 'coins' END,
       CASE WHEN g % 3 = 0 THEN -5 ELSE 20 END, 1000,
       (ARRAY['MATCH_REWARD','TOPIC_FIRST_CLEAR','MAIL_REWARD','SHOP_PURCHASE','NICKNAME_CHANGE'])[1 + g % 5],
       'bench-' || g, gen_random_uuid(), now() - (g % 120) * interval '1 day' - interval '1 hour'
FROM generate_series(1, 2000000) g
JOIN bench_users u ON u.n = g % 100000;
ANALYZE;
