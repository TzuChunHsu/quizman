-- QuizMan database security validation. Read-only: one SELECT, safe to run any time.
--
-- Where:  Supabase Dashboard → SQL Editor (quizman-staging), or `pnpm db:verify` with MIGRATOR_DATABASE_URL set.
-- Result: one row per check. Every row must have passed = true. `detail` names whatever failed.
-- The same file runs in the test suite against a fresh local database (services/api/test/hosted-setup.db.test.ts).
WITH
app_schemas AS (
  SELECT oid, nspname FROM pg_namespace WHERE nspname IN ('content', 'game', 'economy', 'ops', 'analytics')
),
app_tables AS (
  SELECT c.oid, n.nspname || '.' || c.relname AS name, c.relrowsecurity, c.relforcerowsecurity, c.relpersistence
  FROM pg_class c JOIN app_schemas n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p')
),
-- roles that must see nothing in the game schemas (Supabase client roles; service_role only exists on Supabase)
outsiders AS (
  SELECT r FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r WHERE to_regrole(r) IS NOT NULL
),
checks AS (
  SELECT 'schemas.present' AS check_id,
         count(*) = 5 AS passed,
         'found: ' || coalesce(string_agg(nspname, ', ' ORDER BY nspname), 'none') AS detail
  FROM app_schemas

  UNION ALL
  SELECT 'migrations.applied',
         count(*) >= 22,
         count(*) || ' rows in public.schema_migrations, latest ' || coalesce(max(name), 'none')
  FROM public.schema_migrations

  UNION ALL
  SELECT 'tables.rls_forced',
         count(*) FILTER (WHERE NOT (relrowsecurity AND relforcerowsecurity)) = 0 AND count(*) > 40,
         count(*) || ' tables; without forced RLS: ' ||
           coalesce(string_agg(name, ', ' ORDER BY name) FILTER (WHERE NOT (relrowsecurity AND relforcerowsecurity)), 'none')
  FROM app_tables

  UNION ALL
  SELECT 'tables.have_policy',
         count(*) = 0,
         'without a policy: ' || coalesce(string_agg(t.name, ', ' ORDER BY t.name), 'none')
  FROM app_tables t WHERE NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = t.oid)

  UNION ALL
  -- policies may only name the server roles; a policy for PUBLIC (roles = {0}) or a client role would open rows
  SELECT 'policies.server_roles_only',
         count(*) = 0,
         'policies for other roles: ' || coalesce(string_agg(t.name || '/' || p.polname, ', '), 'none')
  FROM pg_policy p JOIN app_tables t ON t.oid = p.polrelid
  WHERE EXISTS (
    SELECT 1 FROM unnest(p.polroles) AS pr
    WHERE pr = 0 OR pr NOT IN (SELECT oid FROM pg_roles WHERE rolname IN ('ka_api', 'ka_ops_reader'))
  )

  UNION ALL
  SELECT 'schemas.no_client_usage',
         count(*) = 0,
         'USAGE/CREATE granted: ' || coalesce(string_agg(o.r || ' on ' || s.nspname, ', '), 'none')
  FROM app_schemas s CROSS JOIN (SELECT r FROM outsiders UNION ALL SELECT 'public') o
  WHERE CASE WHEN o.r = 'public'
             THEN EXISTS (SELECT 1 FROM aclexplode(coalesce((SELECT nspacl FROM pg_namespace WHERE oid = s.oid), '{}'))
                          WHERE grantee = 0)
             ELSE has_schema_privilege(o.r, s.oid, 'USAGE') OR has_schema_privilege(o.r, s.oid, 'CREATE') END

  UNION ALL
  SELECT 'tables.no_client_grants',
         count(*) = 0,
         'grants: ' || coalesce(string_agg(DISTINCT n.nspname || '.' || c.relname || ' → ' ||
                                  CASE a.grantee WHEN 0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END, ', '), 'none')
  FROM pg_class c JOIN app_schemas n ON n.oid = c.relnamespace,
       aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
  WHERE c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
    AND (a.grantee = 0 OR a.grantee IN (SELECT to_regrole(r) FROM outsiders))

  UNION ALL
  SELECT 'migration_ledger.private',
         (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.schema_migrations'::regclass) AND count(*) = 0,
         'grants on public.schema_migrations: ' ||
           coalesce(string_agg(CASE a.grantee WHEN 0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END || ' ' ||
                               a.privilege_type, ', '), 'none')
  FROM pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
  WHERE c.oid = 'public.schema_migrations'::regclass
    AND a.grantee <> c.relowner
    AND a.grantee NOT IN (SELECT oid FROM pg_roles WHERE rolname IN ('postgres', 'supabase_admin'))

  UNION ALL
  SELECT 'role.ka_api',
         count(*) = 1 AND bool_and(NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole
                                   AND NOT rolcreatedb AND NOT rolreplication),
         coalesce(string_agg(format('login=%s super=%s bypassrls=%s createrole=%s createdb=%s', rolcanlogin, rolsuper,
                                    rolbypassrls, rolcreaterole, rolcreatedb), ''), 'role missing')
  FROM pg_roles WHERE rolname = 'ka_api'

  UNION ALL
  SELECT 'role.quizman_api',
         count(*) = 1 AND bool_and(rolcanlogin AND rolinherit AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole
                                   AND NOT rolcreatedb AND NOT rolreplication)
           AND bool_and(pg_has_role('quizman_api', 'ka_api', 'USAGE')),
         coalesce(string_agg(format('login=%s inherit=%s super=%s bypassrls=%s createrole=%s connlimit=%s', rolcanlogin,
                                    rolinherit, rolsuper, rolbypassrls, rolcreaterole, rolconnlimit), ''), 'role missing')
  FROM pg_roles WHERE rolname = 'quizman_api'

  UNION ALL
  -- the login role may only be a member of ka_api (no client or admin roles reachable through it)
  SELECT 'role.quizman_api_memberships',
         count(*) = 0,
         'extra memberships: ' || coalesce(string_agg(g.rolname, ', '), 'none')
  FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid
  WHERE m.member = to_regrole('quizman_api') AND g.rolname <> 'ka_api'

  UNION ALL
  SELECT 'role.quizman_api_timeouts',
         count(*) FILTER (WHERE s LIKE 'statement_timeout=%') = 1
           AND count(*) FILTER (WHERE s LIKE 'idle_in_transaction_session_timeout=%') = 1,
         'settings: ' || coalesce(string_agg(s, ', '), 'none')
  FROM pg_db_role_setting d, unnest(d.setconfig) AS s
  WHERE d.setrole = to_regrole('quizman_api')

  UNION ALL
  -- the runtime role never owns objects and can never create them (no DDL)
  SELECT 'role.runtime_no_ddl',
         NOT has_database_privilege('ka_api', current_database(), 'CREATE')
           AND NOT has_database_privilege('quizman_api', current_database(), 'CREATE')
           AND count(*) = 0,
         'CREATE on: ' || coalesce(string_agg(nspname, ', '), 'none') ||
           '; db CREATE ka_api=' || has_database_privilege('ka_api', current_database(), 'CREATE')
  FROM pg_namespace
  WHERE nspname NOT LIKE 'pg\_%' AND nspname <> 'information_schema'
    AND (has_schema_privilege('ka_api', oid, 'CREATE') OR has_schema_privilege('quizman_api', oid, 'CREATE'))

  UNION ALL
  SELECT 'role.runtime_owns_nothing',
         count(*) = 0,
         'owned: ' || coalesce(string_agg(c.relname, ', '), 'none')
  FROM pg_class c WHERE c.relowner IN (SELECT oid FROM pg_roles WHERE rolname IN ('ka_api', 'quizman_api'))

  UNION ALL
  SELECT 'append_only.no_update_delete',
         count(*) = 0,
         'ka_api may change: ' || coalesce(string_agg(t || ' ' || p, ', '), 'none')
  FROM unnest(ARRAY['economy.ledger', 'economy.play_credit_ledger', 'ops.audit_log']) AS t,
       unnest(ARRAY['UPDATE', 'DELETE']) AS p
  WHERE has_table_privilege('ka_api', t, p)

  UNION ALL
  SELECT 'append_only.triggers',
         count(*) = 4,
         'append-only triggers on: ' || coalesce(string_agg(tgrelid::regclass::text, ', ' ORDER BY tgrelid::regclass::text), 'none')
  FROM pg_trigger
  WHERE NOT tgisinternal AND tgfoid = 'ops.forbid_mutation()'::regprocedure
    AND tgrelid IN ('economy.ledger'::regclass, 'economy.play_credit_ledger'::regclass, 'ops.audit_log'::regclass,
                    'ops.action_approvals'::regclass)

  UNION ALL
  SELECT 'staff.read_only_for_api',
         NOT has_table_privilege('ka_api', 'ops.staff', 'INSERT')
           AND NOT has_table_privilege('ka_api', 'ops.staff', 'UPDATE')
           AND NOT has_table_privilege('ka_api', 'ops.staff', 'DELETE'),
         format('INSERT=%s UPDATE=%s DELETE=%s', has_table_privilege('ka_api', 'ops.staff', 'INSERT'),
                has_table_privilege('ka_api', 'ops.staff', 'UPDATE'), has_table_privilege('ka_api', 'ops.staff', 'DELETE'))

  UNION ALL
  -- SECURITY DEFINER functions run with their owner's rights; none are expected in the game schemas
  SELECT 'functions.no_security_definer',
         count(*) = 0,
         'security definer: ' || coalesce(string_agg(p.oid::regprocedure::text, ', '), 'none')
  FROM pg_proc p JOIN app_schemas s ON s.oid = p.pronamespace
  WHERE p.prosecdef

  UNION ALL
  -- Supabase Data API: the game schemas must not be exposed through PostgREST (Owner turned the Data API off;
  -- this also catches someone adding them to "Exposed schemas" later). Passes where no authenticator role exists.
  SELECT 'data_api.schemas_not_exposed',
         count(*) = 0,
         'exposed: ' || coalesce(string_agg(s, ', '), 'none')
  FROM pg_db_role_setting d, unnest(d.setconfig) AS s
  WHERE d.setrole = to_regrole('authenticator') AND s LIKE 'pgrst.db_schemas=%'
    AND s ~ '(^|[=, ])(content|game|economy|ops)(,|$| )'
  UNION ALL
  -- UNLOGGED tables are emptied by crash recovery. Only the short API flood limits may live in one (0028, Owner
  -- approval 2026-12-11); coins, purchases, rewards, daily quotas, idempotency and every other table stay logged.
  SELECT 'tables.unlogged_only_flood_limits',
         count(*) FILTER (WHERE relpersistence <> 'p' AND name <> 'ops.rate_limits_ephemeral') = 0,
         'not crash-safe: ' || coalesce(string_agg(name, ', ' ORDER BY name)
                                         FILTER (WHERE relpersistence <> 'p' AND name <> 'ops.rate_limits_ephemeral'), 'none')
  FROM app_tables

  UNION ALL
  SELECT 'tables.critical_logged',
         count(*) FILTER (WHERE c.oid IS NULL OR c.relpersistence <> 'p') = 0,
         'missing or not crash-safe: ' || coalesce(string_agg(t, ', ' ORDER BY t)
                                                    FILTER (WHERE c.oid IS NULL OR c.relpersistence <> 'p'), 'none')
  FROM unnest(ARRAY['economy.wallets', 'economy.ledger', 'economy.play_credit_ledger', 'economy.play_credit_state',
                    'economy.daily_counters', 'economy.store_transactions', 'economy.shop_orders',
                    'economy.early_refunds', 'economy.refund_adjustments', 'economy.entry_spends',
                    'ops.idempotency_keys', 'ops.rate_limits', 'ops.audit_log', 'ops.action_approvals',
                    'ops.archive_batches', 'game.solo_runs', 'game.topic_rewards', 'game.level_claims']) AS t
  LEFT JOIN pg_class c ON c.oid = to_regclass(t)
  WHERE t <> 'ops.archive_batches' OR to_regclass('ops.archive_batches') IS NOT NULL

  UNION ALL
  -- the archive record is how anyone can tell which answers left PostgreSQL and where they went
  SELECT 'archive_batches.no_delete',
         NOT coalesce(has_table_privilege('ka_api', to_regclass('ops.archive_batches'), 'DELETE'), false),
         coalesce('ka_api DELETE=' || has_table_privilege('ka_api', to_regclass('ops.archive_batches'), 'DELETE'),
                  'not created yet (0028)')

  UNION ALL
  -- holds keep data past its normal end (disputes, security cases, legal requests); only the Owner adds or releases
  -- them, so the runtime role may read them but never change them (0029)
  SELECT 'data_holds.api_read_only',
         NOT coalesce(has_table_privilege('ka_api', to_regclass('ops.data_holds'), 'INSERT')
                   OR has_table_privilege('ka_api', to_regclass('ops.data_holds'), 'UPDATE')
                   OR has_table_privilege('ka_api', to_regclass('ops.data_holds'), 'DELETE'), false),
         coalesce('ka_api INSERT/UPDATE/DELETE=' ||
                  (has_table_privilege('ka_api', to_regclass('ops.data_holds'), 'INSERT')
                   OR has_table_privilege('ka_api', to_regclass('ops.data_holds'), 'UPDATE')
                   OR has_table_privilege('ka_api', to_regclass('ops.data_holds'), 'DELETE')),
                  'not created yet (0029)')
)
SELECT check_id, passed, detail FROM checks ORDER BY passed, check_id;
