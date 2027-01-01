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
    WHERE pr = 0 OR pr NOT IN (SELECT oid FROM pg_roles WHERE rolname IN ('ka_api', 'ka_ops_reader', 'ka_cleanup'))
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
  WHERE NOT tgisinternal AND tgfoid IN ('ops.forbid_mutation()'::regprocedure, to_regprocedure('economy.ledger_guard()'))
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
  -- 0055: every function in the game schemas runs with a pinned search_path (Supabase advisor 0011)
  SELECT 'functions.fixed_search_path',
         NOT EXISTS (SELECT 1 FROM public.schema_migrations WHERE name = '0055_trigger_function_search_path.sql')
           OR count(*) = 0,
         'mutable search_path: ' || coalesce(string_agg(p.oid::regprocedure::text, ', ' ORDER BY p.oid::regprocedure::text), 'none')
  FROM pg_proc p JOIN app_schemas s ON s.oid = p.pronamespace
  WHERE NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) c WHERE c LIKE 'search_path=%')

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

  UNION ALL
  -- 0030 (data minimization): the runtime role may delete only rows past their end. Every table it may now delete
  -- from carries a RESTRICTIVE DELETE policy for ka_api, with row security on
  SELECT 'lifecycle.restrictive_delete_policies',
         count(*) FILTER (WHERE p.polname IS NULL OR NOT c.relrowsecurity) = 0,
         coalesce('missing: ' || string_agg(t, ', ') FILTER (WHERE p.polname IS NULL OR NOT c.relrowsecurity), 'none')
  FROM unnest(ARRAY['economy.entry_quotes', 'economy.price_quotes', 'economy.credit_exchange_quotes',
                    'economy.daily_counters', 'game.stat_events', 'game.activity_lock_events']) AS t
  JOIN pg_class c ON c.oid = to_regclass(t)
  LEFT JOIN pg_policy p ON p.polrelid = c.oid AND p.polcmd = 'd' AND NOT p.polpermissive
                       AND (SELECT oid FROM pg_roles WHERE rolname = 'ka_api') = ANY(p.polroles)
  WHERE to_regclass('ops.projection_consumers') IS NOT NULL

  UNION ALL
  -- money, audit and correction records are never deleted by the runtime role, whatever a cleanup does. (Game result
  -- tables lost the broad DELETE grant of 0006 in 0032, Owner decision DBL-10; see lifecycle.results_not_deleted_by_api)
  SELECT 'lifecycle.never_deleted',
         count(*) FILTER (WHERE has_table_privilege('ka_api', to_regclass(t), 'DELETE')) = 0,
         coalesce('ka_api may delete: ' || string_agg(t, ', ') FILTER (WHERE has_table_privilege('ka_api', to_regclass(t), 'DELETE')), 'none')
  FROM unnest(ARRAY['economy.ledger', 'economy.play_credit_ledger', 'economy.wallets', 'economy.store_transactions',
                    'economy.store_event_inbox', 'economy.refund_adjustments', 'economy.early_refunds',
                    'economy.entry_spends', 'economy.shop_orders', 'economy.credit_exchanges',
                    'economy.play_credit_lots', 'analytics.question_daily_corrections']) AS t
  WHERE to_regclass(t) IS NOT NULL

  UNION ALL
  -- per-question corrections are append-only: read by the API, written only by the Owner (0030)
  SELECT 'question_daily_corrections.api_read_only',
         NOT coalesce(has_table_privilege('ka_api', to_regclass('analytics.question_daily_corrections'), 'INSERT')
                   OR has_table_privilege('ka_api', to_regclass('analytics.question_daily_corrections'), 'UPDATE'), false)
         AND (to_regclass('analytics.question_daily_corrections') IS NULL OR EXISTS (
               SELECT 1 FROM pg_trigger WHERE tgrelid = to_regclass('analytics.question_daily_corrections')
                 AND tgname = 'question_daily_corrections_append_only')),
         coalesce('ka_api INSERT/UPDATE=' ||
                  (has_table_privilege('ka_api', to_regclass('analytics.question_daily_corrections'), 'INSERT')
                   OR has_table_privilege('ka_api', to_regclass('analytics.question_daily_corrections'), 'UPDATE')),
                  'not created yet (0030)')

  UNION ALL
  -- the archive record is read-only to the API once the archive is retired (0030)
  SELECT 'archive_batches.api_read_only',
         to_regclass('ops.projection_consumers') IS NULL
         OR NOT coalesce(has_table_privilege('ka_api', to_regclass('ops.archive_batches'), 'INSERT')
                      OR has_table_privilege('ka_api', to_regclass('ops.archive_batches'), 'UPDATE'), false),
         CASE WHEN to_regclass('ops.projection_consumers') IS NULL THEN 'not checked before 0030'
              ELSE coalesce('ka_api INSERT/UPDATE=' ||
                            (has_table_privilege('ka_api', to_regclass('ops.archive_batches'), 'INSERT')
                             OR has_table_privilege('ka_api', to_regclass('ops.archive_batches'), 'UPDATE')),
                            'not created yet (0028)') END

  UNION ALL
  -- the append-only guard on activity lock events stays; it allows only deletes of ordinary events past 90 days (0030)
  SELECT 'activity_lock_events.guarded',
         to_regclass('ops.projection_consumers') IS NULL OR EXISTS (
           SELECT 1 FROM pg_trigger WHERE tgrelid = 'game.activity_lock_events'::regclass
             AND tgname = 'activity_lock_events_append_only' AND tgenabled <> 'D'),
         CASE WHEN to_regclass('ops.projection_consumers') IS NULL THEN 'not created yet (0030)' ELSE 'trigger present' END

  UNION ALL
  -- disputes filed while a cleanup decides must be seen by it: reports, support requests and holds take the purge lock
  SELECT 'lifecycle.dispute_lock_triggers',
         to_regclass('ops.projection_consumers') IS NULL OR (
           SELECT count(*) FROM pg_trigger
           WHERE tgname IN ('reports_lifecycle_lock', 'support_requests_lifecycle_lock', 'data_holds_lifecycle_lock')
             AND tgenabled <> 'D') = CASE WHEN to_regclass('ops.support_requests') IS NULL THEN 2 ELSE 3 END,
         CASE WHEN to_regclass('ops.projection_consumers') IS NULL THEN 'not created yet (0030)'
              WHEN to_regclass('ops.support_requests') IS NULL THEN '2 expected (ticket table retired)'
              ELSE '3 expected' END

  UNION ALL
  -- the aggregate rebuild is callable by the API only, with a fixed search_path
  SELECT 'rebuild_question_daily.locked_down',
         to_regprocedure('analytics.rebuild_question_daily(date[],uuid[])') IS NULL OR (
           NOT has_function_privilege('public', 'analytics.rebuild_question_daily(date[],uuid[])', 'EXECUTE')
           AND NOT (SELECT prosecdef FROM pg_proc WHERE oid = to_regprocedure('analytics.rebuild_question_daily(date[],uuid[])'))
           AND EXISTS (SELECT 1 FROM pg_proc WHERE oid = to_regprocedure('analytics.rebuild_question_daily(date[],uuid[])')
                         AND proconfig @> ARRAY['search_path=pg_catalog, pg_temp'])),
         coalesce((SELECT array_to_string(proconfig, ';') FROM pg_proc
                   WHERE oid = to_regprocedure('analytics.rebuild_question_daily(date[],uuid[])')), 'not created yet (0030)')

  UNION ALL
  -- 0032: the per-player topic rebuild and the day freeze run with the API's own rights, with a fixed search_path
  SELECT 'topic_player_functions.locked_down',
         to_regclass('analytics.topic_player_daily') IS NULL OR (
           SELECT count(*) = 2 AND bool_and(NOT p.prosecdef AND p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp']
                                            AND NOT has_function_privilege('public', p.oid, 'EXECUTE'))
           FROM pg_proc p
           WHERE p.oid IN (to_regprocedure('analytics.rebuild_topic_player_daily(date[],uuid[])'),
                           to_regprocedure('analytics.freeze_topic_day(date)'))),
         CASE WHEN to_regclass('analytics.topic_player_daily') IS NULL THEN 'not created yet (0032)' ELSE '2 expected' END

  UNION ALL
  -- 0032 (DBL-10): the cleanup role cannot log in, bypass row security or be used by runtime roles; it may read what the
  -- rules look at and delete only the four history tables, expired ad sessions (0034) and deleted players' supply
  -- progress (0035), never insert or change anything
  SELECT 'cleanup.role_locked',
         to_regrole('ka_cleanup') IS NULL OR (
           SELECT NOT r.rolcanlogin AND NOT r.rolbypassrls AND NOT r.rolsuper AND NOT r.rolcreaterole
             -- PostgreSQL 16+ grants a non-superuser role creator ADMIN-only membership automatically.
             -- The hosted postgres migrator is already trusted to manage roles. No runtime user may
             -- inherit, SET ROLE, administer this role, or give ka_cleanup membership in another role.
             AND NOT EXISTS (
               SELECT 1 FROM pg_auth_members m
               WHERE (m.roleid = r.oid OR m.member = r.oid)
                 AND NOT (
                   m.roleid = r.oid AND m.member = to_regrole('postgres')
                   AND m.admin_option AND NOT m.inherit_option AND NOT m.set_option
                   AND EXISTS (SELECT 1 FROM pg_roles owner_role
                               WHERE owner_role.oid = m.member AND owner_role.rolcreaterole)
                   AND EXISTS (SELECT 1 FROM pg_roles grantor_role
                               WHERE grantor_role.oid = m.grantor AND grantor_role.rolsuper)
                 )
             )
             AND NOT EXISTS (
               SELECT 1 FROM app_tables t, unnest(ARRAY['INSERT', 'UPDATE', 'TRUNCATE', 'DELETE']) AS pv
               WHERE has_table_privilege('ka_cleanup', t.oid, pv)
                 AND NOT (pv = 'DELETE' AND t.name IN ('game.solo_runs', 'game.matches', 'game.match_players',
                                                       'game.rating_history'))
                 AND NOT (pv = 'DELETE' AND t.name = 'economy.ad_sessions'
                          AND EXISTS (SELECT 1 FROM public.schema_migrations WHERE name='0034_liveops_retention.sql'))
                 AND NOT (pv = 'DELETE' AND t.name = 'economy.supply_progress'
                          AND EXISTS (SELECT 1 FROM public.schema_migrations WHERE name='0035_deleted_supply_cleanup.sql'))
                 AND NOT (pv = 'DELETE' AND t.name IN ('economy.ledger', 'economy.play_credit_ledger')
                          AND EXISTS (SELECT 1 FROM public.schema_migrations WHERE name='0069_ledger_retention.sql')))
             AND NOT has_schema_privilege('ka_cleanup', 'cleanup', 'CREATE')
           FROM pg_roles r WHERE r.rolname = 'ka_cleanup'),
         CASE WHEN to_regrole('ka_cleanup') IS NULL THEN 'not created yet (0032)'
              ELSE 'may change: ' || coalesce((
                SELECT string_agg(t.name || ' ' || pv, ', ') FROM app_tables t,
                  unnest(ARRAY['INSERT', 'UPDATE', 'TRUNCATE', 'DELETE']) AS pv
                WHERE has_table_privilege('ka_cleanup', t.oid, pv)), 'none') END

  UNION ALL
  -- the only SECURITY DEFINER functions: the explicitly named cleanup functions, owned by ka_cleanup, search_path fixed, callable
  -- by the API only. 0073 and 0076 stay with the migration role, the owner of the schema: Supabase does not let that role pass on
  -- its right to delete from auth.users
  SELECT 'cleanup.functions_locked',
         to_regnamespace('cleanup') IS NULL OR (
           SELECT count(*) = 2
                   + CASE WHEN EXISTS (SELECT 1 FROM public.schema_migrations WHERE name='0034_liveops_retention.sql')
                          THEN 1 ELSE 0 END
                   + CASE WHEN EXISTS (SELECT 1 FROM public.schema_migrations WHERE name='0035_deleted_supply_cleanup.sql')
                          THEN 1 ELSE 0 END
                   + CASE WHEN EXISTS (SELECT 1 FROM public.schema_migrations
                                       WHERE name='0038_retention_v3_history_cleanup.sql')
                          THEN 2 ELSE 0 END
                   + CASE WHEN EXISTS (SELECT 1 FROM public.schema_migrations WHERE name='0069_ledger_retention.sql')
                          THEN 1 ELSE 0 END
                   + CASE WHEN EXISTS (SELECT 1 FROM public.schema_migrations
                                       WHERE name='0073_deleted_account_logins.sql')
                          THEN 1 ELSE 0 END
                   + CASE WHEN EXISTS (SELECT 1 FROM public.schema_migrations
                                       WHERE name='0076_web_redemption_mail.sql')
                          THEN 1 ELSE 0 END
                 AND bool_and(p.oid::regprocedure::text IN ('cleanup.purge_solo_runs(uuid[])',
                              'cleanup.purge_matches(uuid[])','cleanup.purge_ad_sessions(integer)',
                              'cleanup.forget_deleted_supply(uuid[])','cleanup.purge_solo_runs_v3(uuid[])',
                              'cleanup.purge_matches_v3(uuid[])','cleanup.purge_ledgers(integer)',
                              'cleanup.forget_deleted_logins(integer)','cleanup.forget_unused_login(uuid)')
                              AND has_function_privilege('ka_api', p.oid, 'EXECUTE')
                              AND p.prosecdef
                              AND p.proowner = CASE WHEN p.proname IN ('forget_deleted_logins', 'forget_unused_login')
                                THEN (SELECT n.nspowner FROM pg_namespace n WHERE n.oid = p.pronamespace)
                                ELSE to_regrole('ka_cleanup') END
                                            AND p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp']
                                            AND NOT has_function_privilege('public', p.oid, 'EXECUTE'))
           FROM pg_proc p WHERE p.pronamespace = to_regnamespace('cleanup')),
         CASE WHEN to_regnamespace('cleanup') IS NULL THEN 'not created yet (0032)'
              ELSE coalesce((SELECT string_agg(p.oid::regprocedure::text || ' owner ' || p.proowner::regrole::text
                                               || CASE WHEN p.prosecdef THEN ' definer' ELSE ' invoker' END, ', ')
                             FROM pg_proc p WHERE p.pronamespace = to_regnamespace('cleanup')), 'none') END

  UNION ALL
  -- 0032 (DBL-10): the runtime role no longer deletes result rows; history goes only through the cleanup functions
  SELECT 'lifecycle.results_not_deleted_by_api',
         to_regnamespace('cleanup') IS NULL
         OR count(*) FILTER (WHERE has_table_privilege('ka_api', to_regclass(t), 'DELETE')) = 0,
         CASE WHEN to_regnamespace('cleanup') IS NULL THEN 'not checked before 0032'
              ELSE coalesce('ka_api may delete: ' || string_agg(t, ', ')
                              FILTER (WHERE has_table_privilege('ka_api', to_regclass(t), 'DELETE')), 'none') END
  FROM unnest(ARRAY['game.solo_runs', 'game.matches', 'game.match_players', 'game.rating_history',
                    'game.personal_bests', 'game.player_stats', 'ops.settlement_inbox','economy.ad_sessions']) AS t

  UNION ALL
  -- 0056 (ASSET-04): cosmetic versions and revocations are append-only for the API and guarded by a trigger
  SELECT 'cosmetics.append_only',
         to_regclass('content.cosmetic_revocations') IS NULL
         OR (count(*) FILTER (WHERE has_table_privilege('ka_api', to_regclass(t), 'UPDATE')
                                 OR has_table_privilege('ka_api', to_regclass(t), 'DELETE')) = 0
             AND (SELECT count(*) FROM pg_trigger
                  WHERE NOT tgisinternal AND tgfoid = to_regprocedure('content.forbid_content_mutation()')
                    AND tgrelid IN (to_regclass('content.cosmetic_asset_versions'),
                                    to_regclass('content.cosmetic_revocations'))) = 2),
         CASE WHEN to_regclass('content.cosmetic_revocations') IS NULL THEN 'not created yet (0056)'
              ELSE coalesce('ka_api may change: ' || string_agg(t, ', ')
                              FILTER (WHERE has_table_privilege('ka_api', to_regclass(t), 'UPDATE')
                                         OR has_table_privilege('ka_api', to_regclass(t), 'DELETE')),
                            'immutable; triggers present') END
  FROM unnest(ARRAY['content.cosmetic_asset_versions', 'content.cosmetic_revocations']) AS t

  UNION ALL
  -- 0057 (IAP-02): the native purchase ledger is never deleted by the API; intents and evidence events are
  -- append-only, and verdicts move forward only (trigger economy.iap_transactions_forward_only)
  SELECT 'iap.ledger_guarded',
         to_regclass('economy.iap_transaction_events') IS NULL
         OR (count(*) FILTER (WHERE has_table_privilege('ka_api', to_regclass(t), 'DELETE')
                                 OR (t <> 'economy.iap_transactions'
                                     AND has_table_privilege('ka_api', to_regclass(t), 'UPDATE'))) = 0
             AND (SELECT count(*) FROM pg_trigger
                  WHERE NOT tgisinternal AND tgfoid = 'ops.forbid_mutation()'::regprocedure
                    AND tgrelid IN (to_regclass('economy.iap_purchase_intents'),
                                    to_regclass('economy.iap_transaction_events'))) = 2
             AND (SELECT count(*) FROM pg_trigger
                  WHERE NOT tgisinternal AND tgrelid = to_regclass('economy.iap_transactions')
                    AND tgfoid = to_regprocedure('economy.iap_transactions_forward_only()')) = 1),
         CASE WHEN to_regclass('economy.iap_transaction_events') IS NULL THEN 'not created yet (0057)'
              ELSE coalesce('ka_api may change: ' || string_agg(t, ', ')
                              FILTER (WHERE has_table_privilege('ka_api', to_regclass(t), 'DELETE')
                                         OR (t <> 'economy.iap_transactions'
                                             AND has_table_privilege('ka_api', to_regclass(t), 'UPDATE'))),
                            'guarded; triggers present') END
  FROM unnest(ARRAY['economy.iap_purchase_intents', 'economy.iap_transactions',
                    'economy.iap_transaction_events']) AS t
  UNION ALL
  -- 0058: the sandbox tester list cannot be deleted from (revoke only) and the notification inbox is append-only
  SELECT 'iap.operations_guarded',
         to_regclass('economy.iap_store_notifications') IS NULL
         OR (NOT has_table_privilege('ka_api', to_regclass('economy.iap_sandbox_testers'), 'DELETE')
             AND NOT has_table_privilege('ka_api', to_regclass('economy.iap_store_notifications'), 'DELETE')
             AND NOT has_table_privilege('ka_api', to_regclass('economy.iap_store_notifications'), 'UPDATE')
             AND (SELECT count(*) FROM pg_trigger
                  WHERE NOT tgisinternal AND tgfoid = 'ops.forbid_mutation()'::regprocedure
                    AND tgrelid = to_regclass('economy.iap_store_notifications')) = 1
             AND (SELECT count(*) FROM pg_trigger
                  WHERE NOT tgisinternal AND tgrelid = to_regclass('economy.iap_sandbox_testers')
                    AND tgfoid = to_regprocedure('economy.iap_sandbox_testers_guard()')) = 1),
         CASE WHEN to_regclass('economy.iap_store_notifications') IS NULL THEN 'not created yet (0058)'
              ELSE 'tester list revoke-only, notification inbox append-only' END
)
SELECT check_id, passed, detail FROM checks ORDER BY passed, check_id;
