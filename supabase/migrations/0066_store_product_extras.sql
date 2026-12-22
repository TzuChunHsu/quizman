-- Store products can also carry bonus 汪鑽 and 柯基幣 (Owner 2026-12-22: first-purchase pack, first purchase of each gem
-- pack doubled, limited packs). The amounts are kept per transaction, so a refund takes back exactly what was given.
ALTER TABLE economy.store_grants ADD COLUMN gems bigint NOT NULL DEFAULT 0 CHECK (gems >= 0);
ALTER TABLE economy.store_grants ADD COLUMN coins bigint NOT NULL DEFAULT 0 CHECK (coins >= 0);
ALTER TABLE economy.store_grants DROP CONSTRAINT store_grants_kind_check;
ALTER TABLE economy.store_grants ADD CONSTRAINT store_grants_kind_check
  CHECK (kind IN ('STARTER', 'CLUB_PASS', 'GEM_PACK', 'BUNDLE'));
