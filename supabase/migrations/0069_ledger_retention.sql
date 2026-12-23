-- How long the two currency ledgers keep a row (Owner 2026-12-23, ADR 0044, docs/DATA_RETENTION_POLICY.md):
--   * 汪鑽, and every row of a real-money purchase or its refund: 120 days
--   * 柯基幣 and 靈感: 14 days, only as the short-term proof that a reward was already paid
-- Balances live in economy.wallets and economy.play_credit_state and never depend on old rows. A claimed reward is
-- also recorded where it belongs (mission, mail, level, season, achievement, store grant), so an old claim cannot be
-- repeated once its ledger row is gone. Daily totals by source stay in analytics.economy_daily for 730 days.
--
-- The game API still cannot change or delete a ledger row. It can only call one function owned by ka_cleanup (the 0032
-- role); row policies hold the age floors, and a row the daily fold has not counted yet,
-- or of a player under an open hold, is never deleted.
-- No row is touched by this file itself.

-- the append-only rule stays for everybody but the cleanup role, which can only delete
CREATE FUNCTION economy.ledger_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_user = 'ka_cleanup' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'append-only table %: % forbidden', TG_TABLE_NAME, TG_OP;
END $$;
DROP TRIGGER ledger_append_only ON economy.ledger;
CREATE TRIGGER ledger_append_only BEFORE UPDATE OR DELETE ON economy.ledger
  FOR EACH ROW EXECUTE FUNCTION economy.ledger_guard();
DROP TRIGGER pcl_append_only ON economy.play_credit_ledger;
CREATE TRIGGER pcl_append_only BEFORE UPDATE OR DELETE ON economy.play_credit_ledger
  FOR EACH ROW EXECUTE FUNCTION economy.ledger_guard();

GRANT SELECT, DELETE ON economy.ledger, economy.play_credit_ledger TO ka_cleanup;
CREATE POLICY cleanup_read ON economy.ledger FOR SELECT TO ka_cleanup USING (true);
CREATE POLICY cleanup_delete ON economy.ledger FOR DELETE TO ka_cleanup USING (true);
CREATE POLICY cleanup_floor ON economy.ledger AS RESTRICTIVE FOR DELETE TO ka_cleanup
  USING (created_at < now() - CASE
    WHEN currency = 'gems' OR left(source_type, 3) = 'IAP' OR left(source_type, 5) = 'PASS_' THEN interval '120 days'
    ELSE interval '14 days' END);
CREATE POLICY cleanup_read ON economy.play_credit_ledger FOR SELECT TO ka_cleanup USING (true);
CREATE POLICY cleanup_delete ON economy.play_credit_ledger FOR DELETE TO ka_cleanup USING (true);
CREATE POLICY cleanup_floor ON economy.play_credit_ledger AS RESTRICTIVE FOR DELETE TO ka_cleanup
  USING (created_at < now() - CASE WHEN left(source_type, 3) = 'IAP' THEN interval '120 days' ELSE interval '14 days' END);

-- the short-lived rows by age, so a run never walks over the rows that stay for 120 days
CREATE INDEX ledger_short_lived ON economy.ledger (id)
  WHERE currency <> 'gems' AND left(source_type, 3) <> 'IAP' AND left(source_type, 5) <> 'PASS_';
CREATE INDEX pcl_short_lived ON economy.play_credit_ledger (id) WHERE left(source_type, 3) <> 'IAP';

-- Deletes up to p_limit expired rows of each kind, oldest first, and returns how many went.
CREATE FUNCTION cleanup.purge_ledgers(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_ledger bigint; v_credit bigint;
  v_coins integer; v_gems integer; v_credits integer; v_paid integer;
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 50000 THEN RAISE EXCEPTION 'limit must be 1 to 50000'; END IF;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('ka.lifecycle.purge', 0)) THEN
    RETURN jsonb_build_object('coins', 0, 'gems', 0, 'credits', 0);
  END IF;
  SELECT (last_result->>'ledgerId')::bigint, (last_result->>'creditId')::bigint INTO v_ledger, v_credit
    FROM analytics.job_state WHERE name = 'economy_daily';

  DELETE FROM economy.ledger WHERE id IN (
    SELECT id FROM (SELECT id, user_id, created_at FROM economy.ledger
      WHERE currency <> 'gems' AND left(source_type, 3) <> 'IAP' AND left(source_type, 5) <> 'PASS_'
        AND id <= coalesce(v_ledger, 0)
      ORDER BY id LIMIT p_limit) o WHERE o.created_at < now() - interval '14 days'
      AND NOT EXISTS (SELECT 1 FROM ops.data_holds h WHERE h.released_at IS NULL
                        AND h.subject_type = 'USER' AND h.subject_id = o.user_id));
  GET DIAGNOSTICS v_coins = ROW_COUNT;
  DELETE FROM economy.ledger WHERE id IN (
    SELECT id FROM (SELECT id, user_id, created_at FROM economy.ledger
      WHERE id <= coalesce(v_ledger, 0) ORDER BY id LIMIT p_limit) o WHERE o.created_at < now() - interval '120 days'
      AND NOT EXISTS (SELECT 1 FROM ops.data_holds h WHERE h.released_at IS NULL
                        AND h.subject_type = 'USER' AND h.subject_id = o.user_id));
  GET DIAGNOSTICS v_gems = ROW_COUNT;
  DELETE FROM economy.play_credit_ledger WHERE id IN (
    SELECT id FROM (SELECT id, user_id, created_at FROM economy.play_credit_ledger
      WHERE left(source_type, 3) <> 'IAP' AND id <= coalesce(v_credit, 0)
      ORDER BY id LIMIT p_limit) o WHERE o.created_at < now() - interval '14 days'
      AND NOT EXISTS (SELECT 1 FROM ops.data_holds h WHERE h.released_at IS NULL
                        AND h.subject_type = 'USER' AND h.subject_id = o.user_id));
  GET DIAGNOSTICS v_credits = ROW_COUNT;
  DELETE FROM economy.play_credit_ledger WHERE id IN (
    SELECT id FROM (SELECT id, user_id, created_at FROM economy.play_credit_ledger
      WHERE id <= coalesce(v_credit, 0) ORDER BY id LIMIT p_limit) o WHERE o.created_at < now() - interval '120 days'
      AND NOT EXISTS (SELECT 1 FROM ops.data_holds h WHERE h.released_at IS NULL
                        AND h.subject_type = 'USER' AND h.subject_id = o.user_id));
  GET DIAGNOSTICS v_paid = ROW_COUNT;
  RETURN jsonb_build_object('coins', v_coins, 'gems', v_gems, 'credits', v_credits + v_paid);
END $$;

REVOKE ALL ON FUNCTION cleanup.purge_ledgers(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cleanup.purge_ledgers(integer) TO ka_api;

-- Hand the function to ka_cleanup, as 0032 does: membership only for these statements, CREATE only meanwhile.
GRANT CREATE ON SCHEMA cleanup TO ka_cleanup;
GRANT ka_cleanup TO CURRENT_USER;
ALTER FUNCTION cleanup.purge_ledgers(integer) OWNER TO ka_cleanup;
REVOKE ka_cleanup FROM CURRENT_USER;
REVOKE CREATE ON SCHEMA cleanup FROM ka_cleanup;
