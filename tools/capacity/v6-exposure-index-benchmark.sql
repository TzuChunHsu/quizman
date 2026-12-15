-- Disposable benchmark only. Set cluster_name = 'quizman-v6-exposure-benchmark'
-- on a dedicated local PostgreSQL process and run with psql -X -v ON_ERROR_STOP=1.
DO $$
BEGIN
  IF current_setting('cluster_name') <> 'quizman-v6-exposure-benchmark'
     OR to_regnamespace('game') IS NOT NULL
     OR (inet_server_addr() IS NOT NULL AND inet_server_addr() <> '127.0.0.1'::inet) THEN
    RAISE EXCEPTION 'Use only a fresh disposable QuizMan exposure benchmark cluster';
  END IF;
END
$$;

CREATE TABLE exposure_indexed (
  user_id uuid NOT NULL,
  segment_id integer NOT NULL,
  encoding smallint NOT NULL,
  payload bytea NOT NULL,
  bit_count smallint NOT NULL,
  version integer NOT NULL,
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, segment_id)
) WITH (autovacuum_enabled = false);
CREATE TABLE exposure_compact (LIKE exposure_indexed INCLUDING ALL) WITH (autovacuum_enabled = false);
CREATE INDEX exposure_updated ON exposure_indexed(updated_at);
INSERT INTO exposure_indexed
SELECT md5((i / 100)::text)::uuid, i % 100, 1, decode(md5(i::text), 'hex'), 8, 1,
  timestamp with time zone '2026-12-15 00:00:00+00' + (i * interval '1 second')
FROM generate_series(0, 99999) AS i;
INSERT INTO exposure_compact SELECT * FROM exposure_indexed ORDER BY ctid;
VACUUM ANALYZE exposure_indexed;
VACUUM ANALYZE exposure_compact;

CHECKPOINT;
SELECT pg_current_wal_insert_lsn() AS indexed_start \gset
UPDATE exposure_indexed SET payload = set_byte(payload, 0, 0), bit_count = bit_count + 1, version = version + 1, updated_at = updated_at + interval '1 minute'
WHERE segment_id BETWEEN 20 AND 29;
SELECT 'indexed' AS layout, pg_wal_lsn_diff(pg_current_wal_insert_lsn(), :'indexed_start') AS update_wal_bytes,
       pg_indexes_size('exposure_indexed') AS index_bytes, pg_total_relation_size('exposure_indexed') AS total_bytes;

CHECKPOINT;
SELECT pg_current_wal_insert_lsn() AS compact_start \gset
UPDATE exposure_compact SET payload = set_byte(payload, 0, 0), bit_count = bit_count + 1, version = version + 1, updated_at = updated_at + interval '1 minute'
WHERE segment_id BETWEEN 20 AND 29;
SELECT 'compact' AS layout, pg_wal_lsn_diff(pg_current_wal_insert_lsn(), :'compact_start') AS update_wal_bytes,
       pg_indexes_size('exposure_compact') AS index_bytes, pg_total_relation_size('exposure_compact') AS total_bytes;

SELECT NOT EXISTS (
  (SELECT * FROM exposure_indexed EXCEPT ALL SELECT * FROM exposure_compact)
  UNION ALL
  (SELECT * FROM exposure_compact EXCEPT ALL SELECT * FROM exposure_indexed)
) AS same_output;
EXPLAIN (ANALYZE, BUFFERS)
SELECT encoding, payload, bit_count FROM exposure_compact
WHERE user_id = md5('10')::uuid AND segment_id = 25;
