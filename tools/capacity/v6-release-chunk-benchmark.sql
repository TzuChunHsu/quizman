-- Run only on a disposable local cluster:
-- psql -X -v ON_ERROR_STOP=1 -f tools/capacity/v6-release-chunk-benchmark.sql postgres
-- cluster_name must be quizman-v6-release-bench; only Unix sockets/loopback are accepted.
DO $guard$
BEGIN
  IF current_setting('cluster_name') <> 'quizman-v6-release-bench'
    OR (inet_server_addr() IS NOT NULL AND inet_server_addr() <> '127.0.0.1'::inet)
    OR current_setting('listen_addresses') NOT IN ('', '127.0.0.1')
    OR to_regnamespace('content') IS NOT NULL
    OR to_regnamespace('v6_release_bench') IS NOT NULL THEN
    RAISE EXCEPTION 'Use a marked fresh local benchmark cluster';
  END IF;
END
$guard$;

BEGIN;
CREATE SCHEMA v6_release_bench;
SET LOCAL search_path TO v6_release_bench, pg_catalog;

-- One logical membership, represented by a stable question key and immutable variant,
-- family, and pool attributes; indexes cover release/variant and release/pool as in runtime.
CREATE TABLE full_members (
  release_id text NOT NULL,
  item_id integer NOT NULL,
  variant_id uuid NOT NULL,
  family_id uuid NOT NULL,
  pool text NOT NULL,
  PRIMARY KEY (release_id, variant_id)
);
CREATE INDEX full_pool ON full_members(release_id, pool);
INSERT INTO full_members
SELECT 'synthetic-original-release', n, md5(n::text)::uuid, md5((n/2)::text)::uuid, 'pool-' || n%21
FROM generate_series(0,999999) n;

CREATE TABLE manifest (
  release_id text NOT NULL,
  slot integer NOT NULL,
  chunk_id integer NOT NULL,
  PRIMARY KEY (release_id, slot)
);
CREATE TABLE chunk_members (
  chunk_id integer NOT NULL,
  item_id integer NOT NULL,
  variant_id uuid NOT NULL,
  family_id uuid NOT NULL,
  pool text NOT NULL,
  PRIMARY KEY (chunk_id, variant_id)
);
CREATE INDEX chunk_pool ON chunk_members(chunk_id,pool);
INSERT INTO manifest SELECT 'synthetic-original-release', n, n FROM generate_series(0,999) n;
INSERT INTO chunk_members SELECT item_id/1000,item_id,variant_id,family_id,pool FROM full_members;

CREATE TEMP TABLE edit_ids (item_id integer PRIMARY KEY, variant_id uuid) ON COMMIT DROP;
CREATE TEMP TABLE dirty (slot integer PRIMARY KEY) ON COMMIT DROP;

CREATE FUNCTION measure_release(edits integer, clustered boolean) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  q_start timestamptz;
  full_ms double precision;
  chunk_ms double precision;
  full_wal bigint;
  chunk_wal bigint;
  lsn pg_lsn;
  dirty_count integer;
  changes bigint;
BEGIN
  TRUNCATE edit_ids, dirty;
  INSERT INTO edit_ids
  SELECT k, md5('new-' || k)::uuid
  FROM (SELECT CASE WHEN clustered THEN g ELSE ((g::bigint * 104729 + 317) % 1000000)::int END AS k
        FROM generate_series(0,edits-1) g) keys;
  INSERT INTO dirty SELECT DISTINCT item_id/1000 FROM edit_ids;
  GET DIAGNOSTICS dirty_count = ROW_COUNT;

  lsn := pg_current_wal_insert_lsn();
  q_start := clock_timestamp();
  INSERT INTO full_members
  SELECT 'synthetic-updated-release', m.item_id, coalesce(e.variant_id,m.variant_id), m.family_id, m.pool
  FROM full_members m LEFT JOIN edit_ids e USING(item_id) WHERE m.release_id='synthetic-original-release';
  full_ms := extract(epoch from clock_timestamp()-q_start)*1000;
  full_wal := pg_wal_lsn_diff(pg_current_wal_insert_lsn(), lsn);

  lsn := pg_current_wal_insert_lsn();
  q_start := clock_timestamp();
  INSERT INTO chunk_members
  SELECT m.chunk_id+1000,m.item_id,coalesce(e.variant_id,m.variant_id),m.family_id,m.pool
  FROM chunk_members m JOIN dirty d ON d.slot=m.chunk_id LEFT JOIN edit_ids e USING(item_id);
  INSERT INTO manifest
  SELECT 'synthetic-updated-release',m.slot,CASE WHEN d.slot IS NULL THEN m.chunk_id ELSE m.chunk_id+1000 END
  FROM manifest m LEFT JOIN dirty d USING(slot) WHERE m.release_id='synthetic-original-release';
  chunk_ms := extract(epoch from clock_timestamp()-q_start)*1000;
  chunk_wal := pg_wal_lsn_diff(pg_current_wal_insert_lsn(), lsn);

  WITH full_bank AS (
    SELECT item_id,variant_id,family_id,pool FROM full_members WHERE release_id='synthetic-updated-release'
  ), chunk_bank AS (
    SELECT item_id,variant_id,family_id,pool FROM manifest JOIN chunk_members USING(chunk_id)
    WHERE release_id='synthetic-updated-release'
  )
  SELECT count(*) INTO changes FROM (
    (SELECT * FROM full_bank EXCEPT ALL SELECT * FROM chunk_bank)
    UNION ALL
    (SELECT * FROM chunk_bank EXCEPT ALL SELECT * FROM full_bank)
  ) difference;
  IF changes <> 0 THEN RAISE EXCEPTION 'Release content mismatch'; END IF;

  RETURN jsonb_build_object('edits',edits,'clustered',clustered,'dirty_chunks',dirty_count,
    'full_ms',full_ms, 'chunk_ms',chunk_ms, 'full_wal_bytes',full_wal, 'chunk_wal_bytes',chunk_wal,
    'full_added_rows',1000000, 'chunk_added_rows',1000*dirty_count+1000, 'equivalent',true);
END $$;

-- Savepoints keep the former release intact between branches and separately measured scenarios.
-- Posted times and WAL only cover membership writes, not CMS publishing, switching, restore or GC.
SAVEPOINT trial;
SELECT measure_release(1,false);
ROLLBACK TO trial;
SELECT measure_release(10,false);
ROLLBACK TO trial;
SELECT measure_release(100,false);
ROLLBACK TO trial;
SELECT measure_release(1000,false);
ROLLBACK TO trial;
SELECT measure_release(10000,false);
ROLLBACK TO trial;
SELECT measure_release(10000,true);
ROLLBACK;
