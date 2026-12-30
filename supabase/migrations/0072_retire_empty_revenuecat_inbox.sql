-- ADR 0040. Native purchase evidence lives in the iap_* tables.
-- Refuse to discard any historical receipts, even if a policy hides them from this role.
DO $retire$
BEGIN
  LOCK TABLE economy.store_event_inbox IN ACCESS EXCLUSIVE MODE;
  IF row_security_active('economy.store_event_inbox'::regclass) THEN
    RAISE EXCEPTION 'Cannot verify the complete legacy receipt inbox under RLS';
  END IF;
  IF EXISTS (SELECT 1 FROM economy.store_event_inbox) THEN
    RAISE EXCEPTION 'Legacy receipt inbox is not empty. Preserve all receipts and review before proceeding.';
  END IF;
  DROP TABLE economy.store_event_inbox RESTRICT;
END $retire$;
