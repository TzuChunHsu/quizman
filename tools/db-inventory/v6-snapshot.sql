-- Metadata-only snapshot for either QuizMan database. Never selects application records.
-- Run each SELECT in a read-only session and keep the raw output private.
WITH relations AS (
  SELECT c.*, n.nspname AS schema_name
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p', 'v', 'm')
    AND n.nspname IN ('public', 'content', 'game', 'economy', 'ops', 'analytics', 'cleanup')
)
SELECT schema_name, relname, relkind, relrowsecurity AS rls, relforcerowsecurity AS force_rls,
       pg_relation_size(oid) AS heap_bytes, pg_indexes_size(oid) AS index_bytes,
       CASE WHEN reltoastrelid <> 0 THEN pg_total_relation_size(reltoastrelid) ELSE 0 END AS toast_bytes,
       CASE WHEN relkind IN ('r', 'm') THEN pg_total_relation_size(oid) END AS total_bytes,
       (SELECT jsonb_agg(jsonb_build_object('name', a.attname, 'type', format_type(a.atttypid, a.atttypmod),
                'not_null', a.attnotnull) ORDER BY a.attnum)
        FROM pg_attribute a WHERE a.attrelid = relations.oid AND a.attnum > 0 AND NOT a.attisdropped) AS columns,
       (SELECT jsonb_agg(pg_get_indexdef(i.indexrelid) ORDER BY i.indexrelid::regclass::text)
        FROM pg_index i WHERE i.indrelid = relations.oid) AS indexes,
       (SELECT jsonb_agg(pg_get_constraintdef(k.oid) ORDER BY k.conname)
        FROM pg_constraint k WHERE k.conrelid = relations.oid) AS constraints,
       (SELECT jsonb_agg(pg_get_triggerdef(g.oid) ORDER BY g.tgname)
        FROM pg_trigger g WHERE g.tgrelid = relations.oid AND NOT g.tgisinternal) AS triggers,
       (SELECT jsonb_agg(jsonb_build_object('name', p.polname, 'command', p.polcmd,
                'permissive', p.polpermissive, 'using', pg_get_expr(p.polqual, p.polrelid),
                'check', pg_get_expr(p.polwithcheck, p.polrelid)) ORDER BY p.polname)
        FROM pg_policy p WHERE p.polrelid = relations.oid) AS policies
FROM relations
ORDER BY schema_name, relname;

SELECT n.nspname AS schema_name, p.proname AS routine_name,
       pg_get_function_identity_arguments(p.oid) AS arguments,
       p.prosecdef AS security_definer
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname IN ('content', 'game', 'economy', 'ops', 'analytics', 'cleanup')
ORDER BY 1, 2, 3;
