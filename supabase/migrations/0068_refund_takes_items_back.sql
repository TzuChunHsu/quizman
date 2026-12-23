-- A refunded store purchase takes back the looks it added (Owner 2026-12-23; store-settlement.ts reverseProductExtras).
-- The API could add to the wardrobe but never remove from it. Equipment rows already had DELETE (0046).
GRANT DELETE ON economy.inventory TO ka_api;
