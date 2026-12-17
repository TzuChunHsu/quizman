-- POST /v1/me/equipment clears exactly the authenticated player's selected slot.
-- The private API role can already insert and update equipment; it could not clear a slot.
-- Inventory, grants, and the purchase ledger are not affected.
GRANT DELETE ON economy.equipment TO ka_api;
