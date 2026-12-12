-- QuizMan: open support tickets before the old ticket table is retired (Owner decision 2026-12-12,
-- docs/OWNER_DECISIONS.md #17). Read-only: one SELECT in a read-only transaction, safe to run any time.
--
-- Where:  Supabase Dashboard → SQL Editor (the game database). Nothing is changed or deleted.
-- Result: one row per ticket that is not RESOLVED, CLOSED or REJECTED, the ones needing care first. The message text
--         and the player's e-mail are not shown; open one ticket with
--           SELECT message FROM ops.support_requests WHERE ticket_id = '<id>';
--         and reply from hello@codegi.org.
-- Flags (any flag = handle the case before the table or its CMS view goes):
--   payment_case       the ticket is about a payment
--   deletion_request   the player asked for account deletion
--   unrefunded_entry   a linked run was cancelled and its entry was never refunded
--   store_refund       the player has a store purchase marked REFUNDED (check the gems were taken back correctly)
--   open_report        a player report on a linked run or match, or by or about this player, is still open
--   on_hold            a data hold names the player or a linked run or match (security case, dispute, legal request)
BEGIN READ ONLY;

WITH open_tickets AS (
  SELECT t.ticket_id, t.user_id, t.category, t.status, t.created_at, t.context_ids
  FROM ops.support_requests t
  WHERE t.status NOT IN ('RESOLVED', 'CLOSED', 'REJECTED')
),
linked AS (
  SELECT o.ticket_id, c.id
  FROM open_tickets o
  CROSS JOIN LATERAL unnest(o.context_ids) AS c(id)
  WHERE c.id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
),
flags AS (
  SELECT o.ticket_id,
    o.category = 'PAYMENT' AS payment_case,
    o.category = 'DELETION' AS deletion_request,
    EXISTS (SELECT 1 FROM linked l JOIN game.solo_runs r ON r.run_id = l.id::uuid
              JOIN economy.entry_spends s ON s.run_id = r.run_id
            WHERE l.ticket_id = o.ticket_id AND r.state = 'CANCELLED' AND s.refunded_at IS NULL
              AND s.free_spent + s.reserve_spent > 0) AS unrefunded_entry,
    EXISTS (SELECT 1 FROM economy.store_transactions st
            WHERE st.user_id = o.user_id AND st.status = 'REFUNDED') AS store_refund,
    EXISTS (SELECT 1 FROM game.reports g
            WHERE g.status IN ('OPEN', 'TRIAGED')
              AND (g.reporter_id = o.user_id OR g.target_id = o.user_id::text
                   OR g.context_id IN (SELECT l.id::uuid FROM linked l WHERE l.ticket_id = o.ticket_id))) AS open_report,
    EXISTS (SELECT 1 FROM ops.data_holds h
            WHERE h.released_at IS NULL
              AND ((h.subject_type = 'USER' AND h.subject_id = o.user_id)
                   OR h.subject_id IN (SELECT l.id::uuid FROM linked l WHERE l.ticket_id = o.ticket_id))) AS on_hold
  FROM open_tickets o
)
SELECT o.ticket_id, o.category, o.status, (o.created_at AT TIME ZONE 'America/New_York')::date AS opened_ny,
  (now()::date - o.created_at::date) AS age_days, p.is_guest AS guest, p.deleted_at IS NOT NULL AS account_deleted,
  f.payment_case, f.deletion_request, f.unrefunded_entry, f.store_refund, f.open_report, f.on_hold,
  (f.payment_case OR f.deletion_request OR f.unrefunded_entry OR f.store_refund OR f.open_report OR f.on_hold)
    AS needs_care,
  cardinality(o.context_ids) AS linked_ids
FROM open_tickets o
JOIN flags f USING (ticket_id)
LEFT JOIN game.profiles p ON p.user_id = o.user_id
ORDER BY needs_care DESC, f.unrefunded_entry DESC, f.payment_case DESC, f.on_hold DESC, o.created_at;

ROLLBACK;
