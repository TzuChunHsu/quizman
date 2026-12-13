-- Run separately on the QuizMan game and Directus databases using a read-only diagnostic login.
-- Omits query text, client addresses, credentials and application rows.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '8s';
SET LOCAL lock_timeout = '1s';

SELECT current_database() AS database_name, clock_timestamp() AS observed_at,
  pg_database_size(current_database()) AS database_bytes,
  xact_commit, xact_rollback, deadlocks, blks_read, blks_hit,
  temp_files, temp_bytes, stats_reset
FROM pg_stat_database WHERE datname = current_database();

SELECT s.schemaname, s.relname, pg_total_relation_size(s.relid) AS total_bytes,
  pg_table_size(s.relid) AS table_bytes, pg_indexes_size(s.relid) AS index_bytes,
  CASE WHEN c.reltoastrelid <> 0 THEN pg_total_relation_size(c.reltoastrelid) ELSE 0 END AS toast_bytes,
  s.n_live_tup, s.n_dead_tup, s.n_tup_ins, s.n_tup_upd, s.n_tup_del,
  s.last_autovacuum, s.autovacuum_count, s.last_autoanalyze, c.reloptions
FROM pg_stat_user_tables s JOIN pg_class c ON c.oid = s.relid
ORDER BY total_bytes DESC, s.schemaname, s.relname;

-- WAL is cluster-wide. A second sample from the same cluster with the same stats_reset permits a rate estimate.
SELECT wal_records, wal_fpi, wal_bytes, stats_reset FROM pg_stat_wal;

-- Query text and actor identities are intentionally excluded. The view is optional on self-hosted databases.
SELECT count(*) AS long_transactions,
  count(*) FILTER (WHERE state = 'idle in transaction') AS long_idle_transactions,
  max(clock_timestamp() - xact_start) AS oldest_transaction
FROM pg_stat_activity
WHERE datname = current_database() AND pid <> pg_backend_pid()
  AND xact_start < current_timestamp - interval '5 minutes';

SELECT slot_type, count(*) AS slots, count(*) FILTER (WHERE NOT active) AS inactive_slots,
  max(pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)) AS max_retained_wal_bytes
FROM pg_replication_slots
WHERE database = current_database() OR database IS NULL
GROUP BY slot_type ORDER BY slot_type;

COMMIT;
