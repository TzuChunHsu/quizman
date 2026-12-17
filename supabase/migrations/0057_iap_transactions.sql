-- Provider-neutral store purchase records (ADR 0031, docs/IAP_02_PLAN.md, task IAP-02).
--
-- 1. economy.iap_purchase_intents: one row per purchase the app is about to start through a native store. The intent
--    id is the StoreKit appAccountToken, so Apple's signed transaction proves which account started the purchase.
--    Insert-only for the API.
-- 2. economy.iap_transactions: the current verdict per verified store transaction, keyed like
--    economy.store_transactions (platform, store_transaction_id, environment). It stores no receipt or signed payload,
--    only a SHA-256 digest of the verified evidence. economy.store_transactions stays the grant record; the ledger row
--    and the grant are written in the same database transaction by services/api/src/services/store-settlement.ts.
--    Status only moves forward (VERIFIED -> GRANTED | REJECTED, GRANTED -> REFUNDED, VERIFIED -> REFUNDED), guarded by
--    a trigger; identity columns never change.
-- 3. economy.iap_transaction_events: append-only evidence log, one row per verification attempt.
--
-- Forward-only and additive. Code deployed before this migration keeps the native path closed
-- (services/api/src/services/schema-caps.ts iapLedgerAvailable), and RevenueCat settlement never reads these tables.

CREATE TABLE economy.iap_purchase_intents (
  intent_id   uuid PRIMARY KEY,
  user_id     uuid NOT NULL,
  platform    text NOT NULL CHECK (platform IN ('app_store', 'play_store')),
  product_id  text NOT NULL CHECK (length(product_id) BETWEEN 1 AND 128),
  environment text NOT NULL CHECK (environment IN ('SANDBOX', 'PRODUCTION')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  CHECK (expires_at > created_at)
);
CREATE INDEX iap_purchase_intents_by_user ON economy.iap_purchase_intents (user_id, created_at DESC);

CREATE TABLE economy.iap_transactions (
  platform                text NOT NULL CHECK (platform IN ('app_store', 'play_store')),
  store_transaction_id    text NOT NULL CHECK (length(store_transaction_id) BETWEEN 1 AND 128),
  environment             text NOT NULL CHECK (environment IN ('SANDBOX', 'PRODUCTION')),
  provider                text NOT NULL CHECK (provider IN ('apple', 'google')),
  original_transaction_id text CHECK (length(original_transaction_id) BETWEEN 1 AND 128),
  product_id              text NOT NULL CHECK (length(product_id) BETWEEN 1 AND 128),
  user_id                 uuid,
  intent_id               uuid UNIQUE REFERENCES economy.iap_purchase_intents,
  status                  text NOT NULL CHECK (status IN ('VERIFIED', 'GRANTED', 'REFUNDED', 'REJECTED')),
  detail                  text CHECK (length(detail) <= 300),
  evidence_sha256         text NOT NULL CHECK (evidence_sha256 ~ '^[0-9a-f]{64}$'),
  purchased_at            timestamptz,
  revoked_at              timestamptz,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (platform, store_transaction_id, environment),
  CHECK (status NOT IN ('GRANTED', 'REFUNDED') OR user_id IS NOT NULL)
);
CREATE INDEX iap_transactions_by_status ON economy.iap_transactions (environment, status, updated_at);
CREATE INDEX iap_transactions_by_user ON economy.iap_transactions (user_id, created_at DESC) WHERE user_id IS NOT NULL;

CREATE TABLE economy.iap_transaction_events (
  id                   bigserial PRIMARY KEY,
  platform             text NOT NULL,
  store_transaction_id text NOT NULL,
  environment          text NOT NULL,
  source               text NOT NULL CHECK (source IN ('client', 'notification')),
  status               text NOT NULL CHECK (status IN ('VERIFIED', 'GRANTED', 'REFUNDED', 'REJECTED')),
  detail               text CHECK (length(detail) <= 300),
  evidence_sha256      text NOT NULL CHECK (evidence_sha256 ~ '^[0-9a-f]{64}$'),
  created_at           timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (platform, store_transaction_id, environment) REFERENCES economy.iap_transactions
);
CREATE INDEX iap_transaction_events_by_tx
  ON economy.iap_transaction_events (platform, store_transaction_id, environment, id);

CREATE TRIGGER iap_transaction_events_append_only BEFORE UPDATE OR DELETE ON economy.iap_transaction_events
  FOR EACH ROW EXECUTE FUNCTION ops.forbid_mutation();
CREATE TRIGGER iap_purchase_intents_append_only BEFORE UPDATE OR DELETE ON economy.iap_purchase_intents
  FOR EACH ROW EXECUTE FUNCTION ops.forbid_mutation();

-- Identity never changes and a verdict only moves forward, so a finished grant or refund cannot be rewritten.
CREATE OR REPLACE FUNCTION economy.iap_transactions_forward_only() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'economy.iap_transactions: DELETE forbidden';
  END IF;
  IF NEW.platform IS DISTINCT FROM OLD.platform
     OR NEW.store_transaction_id IS DISTINCT FROM OLD.store_transaction_id
     OR NEW.environment IS DISTINCT FROM OLD.environment
     OR NEW.provider IS DISTINCT FROM OLD.provider
     OR NEW.product_id IS DISTINCT FROM OLD.product_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR (OLD.user_id IS NOT NULL AND NEW.user_id IS DISTINCT FROM OLD.user_id)
     OR (OLD.intent_id IS NOT NULL AND NEW.intent_id IS DISTINCT FROM OLD.intent_id) THEN
    RAISE EXCEPTION 'economy.iap_transactions: identity columns are immutable';
  END IF;
  IF NOT (NEW.status = OLD.status
          OR (OLD.status = 'VERIFIED' AND NEW.status IN ('GRANTED', 'REFUNDED', 'REJECTED'))
          OR (OLD.status = 'GRANTED' AND NEW.status = 'REFUNDED')) THEN
    RAISE EXCEPTION 'economy.iap_transactions: status % cannot become %', OLD.status, NEW.status;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER iap_transactions_forward_only BEFORE UPDATE OR DELETE ON economy.iap_transactions
  FOR EACH ROW EXECUTE FUNCTION economy.iap_transactions_forward_only();

ALTER TABLE economy.iap_purchase_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE economy.iap_purchase_intents FORCE ROW LEVEL SECURITY;
ALTER TABLE economy.iap_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE economy.iap_transactions FORCE ROW LEVEL SECURITY;
ALTER TABLE economy.iap_transaction_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE economy.iap_transaction_events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON economy.iap_purchase_intents, economy.iap_transactions, economy.iap_transaction_events FROM PUBLIC;
REVOKE ALL ON FUNCTION economy.iap_transactions_forward_only() FROM PUBLIC;
CREATE POLICY api_all ON economy.iap_purchase_intents TO ka_api USING (true) WITH CHECK (true);
CREATE POLICY api_all ON economy.iap_transactions TO ka_api USING (true) WITH CHECK (true);
CREATE POLICY api_all ON economy.iap_transaction_events TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON economy.iap_purchase_intents, economy.iap_transaction_events TO ka_api;
GRANT SELECT, INSERT, UPDATE ON economy.iap_transactions TO ka_api;
GRANT USAGE ON SEQUENCE economy.iap_transaction_events_id_seq TO ka_api;
