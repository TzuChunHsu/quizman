-- A refund that arrives before its purchase (KI-REV-05, T07-04, handoff B02).
--
-- Store webhooks are not ordered. A refund for a transaction the API has not seen used to be ignored, and the late
-- purchase event then granted gems that had already been refunded. The refund is now kept here; when the purchase
-- arrives it is recorded as REFUNDED and grants nothing. Purchase and refund for one store transaction are
-- serialised with a transaction-scoped advisory lock in services/api/src/services/iap.ts.

CREATE TABLE economy.early_refunds (
  platform             text NOT NULL,
  store_transaction_id text NOT NULL,
  environment          text NOT NULL,
  user_id              uuid NOT NULL,
  product_id           text NOT NULL,
  event_id             text NOT NULL,
  received_at          timestamptz NOT NULL DEFAULT now(),
  -- set when the purchase event arrived and was recorded as refunded
  matched_at           timestamptz,
  PRIMARY KEY (platform, store_transaction_id, environment)
);
REVOKE ALL ON economy.early_refunds FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON economy.early_refunds TO ka_api;
