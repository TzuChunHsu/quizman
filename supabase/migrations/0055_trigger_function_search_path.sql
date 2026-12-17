-- Pin the search_path of the six invoker-rights trigger functions that still resolved names through the caller's
-- search_path (Supabase security advisor 0011, function_search_path_mutable). Every body references only pg_catalog
-- built-ins, trigger variables or schema-qualified tables, so an empty search_path changes no behaviour. None of them
-- is SECURITY DEFINER and no client role can use the game schemas, so this is hardening, not a fix of an exposure.
--
-- Forward-only. Function configuration only: no table, row, grant or policy changes.
ALTER FUNCTION ops.touch_updated_at() SET search_path = '';
ALTER FUNCTION ops.forbid_mutation() SET search_path = '';
ALTER FUNCTION ops.lifecycle_dispute_lock() SET search_path = '';
ALTER FUNCTION content.forbid_content_mutation() SET search_path = '';
ALTER FUNCTION game.activity_lock_events_guard() SET search_path = '';
ALTER FUNCTION game.mail_campaign_freeze() SET search_path = '';
