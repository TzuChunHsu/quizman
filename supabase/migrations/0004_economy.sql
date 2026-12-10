-- Wallets, ledger, play credits, shop, IAP (plan §04, §04.3, §08, §08.1).
-- PostgreSQL is the only balance source of truth. Integer amounts. Ledger is append-only.

CREATE TABLE economy.wallets (
  user_id    uuid NOT NULL,
  currency   text NOT NULL CHECK (currency IN ('coins', 'gems')),
  balance    bigint NOT NULL DEFAULT 0 CHECK (balance >= 0),
  debt       bigint NOT NULL DEFAULT 0 CHECK (debt >= 0),   -- refund debt; blocks paid consumption
  revision   bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, currency)
);

CREATE TABLE economy.ledger (
  id                bigserial PRIMARY KEY,
  user_id           uuid NOT NULL,
  currency          text NOT NULL CHECK (currency IN ('coins', 'gems')),
  delta             bigint NOT NULL CHECK (delta <> 0),
  balance_after     bigint NOT NULL CHECK (balance_after >= 0),
  debt_after        bigint NOT NULL DEFAULT 0,
  source_type       text NOT NULL,
  source_id         text NOT NULL,
  component_id      text NOT NULL DEFAULT '',
  transaction_group uuid NOT NULL,
  day_key           text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_type, source_id, user_id, currency, component_id)
);
CREATE INDEX ledger_user ON economy.ledger (user_id, id DESC);
CREATE TRIGGER ledger_append_only BEFORE UPDATE OR DELETE ON economy.ledger FOR EACH ROW EXECUTE FUNCTION ops.forbid_mutation();

-- 愛的小手
CREATE TABLE economy.play_credit_state (
  user_id               uuid PRIMARY KEY,
  free_balance          int NOT NULL CHECK (free_balance >= 0),
  reserve_balance       int NOT NULL CHECK (reserve_balance >= 0),
  regen_anchor_at       timestamptz NOT NULL,
  regen_policy_version  text NOT NULL,
  regen_policy          jsonb NOT NULL,          -- parameters in force for the stored anchor (for exact migration)
  revision              bigint NOT NULL DEFAULT 0,
  initial_granted_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE economy.play_credit_lots (
  lot_id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               uuid NOT NULL,
  source                text NOT NULL CHECK (source IN ('STICKER_EXCHANGE', 'GEM_EXCHANGE', 'FREE_GRANT', 'REFUND', 'COMPENSATION', 'THREE_STAR_REFILL')),
  origin_transaction_id text NOT NULL,
  original              int NOT NULL CHECK (original > 0),
  remaining             int NOT NULL CHECK (remaining >= 0),
  created_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source, origin_transaction_id)
);
CREATE INDEX lots_fifo ON economy.play_credit_lots (user_id, created_at) WHERE remaining > 0;

CREATE TABLE economy.play_credit_ledger (
  id                bigserial PRIMARY KEY,
  user_id           uuid NOT NULL,
  source_type       text NOT NULL,
  source_id         text NOT NULL,
  component_id      text NOT NULL DEFAULT '',
  free_delta        int NOT NULL,
  reserve_delta     int NOT NULL,
  free_after        int NOT NULL CHECK (free_after >= 0),
  reserve_after     int NOT NULL CHECK (reserve_after >= 0),
  config_version    text NOT NULL,
  transaction_group uuid NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_type, source_id, user_id, component_id),
  CHECK (free_delta <> 0 OR reserve_delta <> 0)
);
CREATE TRIGGER pcl_append_only BEFORE UPDATE OR DELETE ON economy.play_credit_ledger FOR EACH ROW EXECUTE FUNCTION ops.forbid_mutation();

CREATE TABLE economy.entry_quotes (
  quote_id     uuid PRIMARY KEY,
  user_id      uuid NOT NULL,
  mode         text NOT NULL,
  answer_mode  text NOT NULL,
  topic_id     uuid,
  difficulty   text,
  release_id   text NOT NULL,
  config_hash  text NOT NULL,
  cost         int NOT NULL CHECK (cost >= 0),
  expires_at   timestamptz NOT NULL,
  used_at      timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE economy.entry_spends (
  run_id             uuid PRIMARY KEY,
  quote_id           uuid NOT NULL UNIQUE REFERENCES economy.entry_quotes,
  user_id            uuid NOT NULL,
  free_spent         int NOT NULL,
  reserve_spent      int NOT NULL,
  source_allocations jsonb NOT NULL DEFAULT '[]'::jsonb,
  refunded_at        timestamptz,
  refund_reason      text,
  created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE economy.credit_exchange_quotes (
  quote_id    uuid PRIMARY KEY,
  user_id     uuid NOT NULL,
  offer_id    text NOT NULL,
  currency    text NOT NULL,
  price       bigint NOT NULL CHECK (price > 0),
  credits     int NOT NULL CHECK (credits > 0),
  config_hash text NOT NULL,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE economy.credit_exchanges (
  exchange_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id    uuid NOT NULL UNIQUE REFERENCES economy.credit_exchange_quotes,
  user_id     uuid NOT NULL,
  offer_id    text NOT NULL,
  currency    text NOT NULL,
  price       bigint NOT NULL,
  credits     int NOT NULL,
  day_key     text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Generic atomic daily counters (chests, chest coins, ranked coins, friend coins, xp, exchanges, refills).
CREATE TABLE economy.daily_counters (
  user_id  uuid NOT NULL,
  day_key  text NOT NULL,
  counter  text NOT NULL,
  value    bigint NOT NULL DEFAULT 0 CHECK (value >= 0),
  PRIMARY KEY (user_id, day_key, counter)
);

CREATE TABLE economy.chest_awards (
  run_id           uuid NOT NULL,
  checkpoint_index int NOT NULL,
  user_id          uuid NOT NULL,
  raw              int NOT NULL,
  awarded          int NOT NULL CHECK (awarded >= 0),
  breakdown        jsonb NOT NULL,
  day_key          text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, checkpoint_index)
);

CREATE TABLE economy.pending_entitlements (
  entitlement_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('PLAY_CREDIT')),
  amount         int NOT NULL CHECK (amount > 0),
  source_type    text NOT NULL,
  source_id      text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  claimed_at     timestamptz,
  UNIQUE (source_type, source_id)
);

-- Shop
CREATE TABLE economy.price_quotes (
  quote_id      uuid PRIMARY KEY,
  user_id       uuid NOT NULL,
  item_id       text NOT NULL,
  release_id    text NOT NULL,
  currency      text NOT NULL,
  price         bigint NOT NULL CHECK (price > 0),
  price_version int NOT NULL,
  expires_at    timestamptz NOT NULL,
  used_at       timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE economy.shop_orders (
  order_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id    uuid NOT NULL UNIQUE REFERENCES economy.price_quotes,
  user_id     uuid NOT NULL,
  item_id     text NOT NULL,
  currency    text NOT NULL,
  price       bigint NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE economy.inventory (
  user_id     uuid NOT NULL,
  item_id     text NOT NULL,
  source      text NOT NULL CHECK (source IN ('PURCHASE', 'DEFAULT', 'REWARD', 'COMPENSATION', 'OFFER')),
  order_id    uuid,
  acquired_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, item_id)
);
CREATE TABLE economy.equipment (
  user_id uuid NOT NULL,
  slot    text NOT NULL,
  item_id text NOT NULL,
  PRIMARY KEY (user_id, slot),
  FOREIGN KEY (user_id, item_id) REFERENCES economy.inventory (user_id, item_id)
);

-- IAP (RevenueCat → webhook → inbox → ledger)
CREATE TABLE economy.store_event_inbox (
  provider     text NOT NULL,
  event_id     text NOT NULL,
  environment  text NOT NULL CHECK (environment IN ('SANDBOX', 'PRODUCTION')),
  event_type   text NOT NULL,
  app_user_id  text,
  payload_redacted jsonb NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  status       text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PROCESSED', 'IGNORED', 'FAILED')),
  error        text,
  attempts     int NOT NULL DEFAULT 0,
  PRIMARY KEY (provider, event_id)
);
CREATE TABLE economy.store_transactions (
  platform             text NOT NULL,
  store_transaction_id text NOT NULL,
  environment          text NOT NULL,
  user_id              uuid NOT NULL,
  product_id           text NOT NULL,
  gems                 bigint NOT NULL CHECK (gems > 0),
  status               text NOT NULL CHECK (status IN ('GRANTED', 'REFUNDED')),
  event_id             text NOT NULL,
  purchased_at         timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (platform, store_transaction_id, environment)
);
CREATE TABLE economy.refund_adjustments (
  adjustment_id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform             text NOT NULL,
  store_transaction_id text NOT NULL,
  environment          text NOT NULL,
  user_id              uuid NOT NULL,
  gems_reversed        bigint NOT NULL,
  debt_added           bigint NOT NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (platform, store_transaction_id, environment)
);
