-- Room invite links get their own expiry (room.inviteTtlMs, KI-CFG-04).
-- The link token stops working at invite_expires_at; joining by room code alone still follows expires_at.
-- Rooms created before this migration keep links valid for the whole lobby (their old behaviour).
ALTER TABLE game.rooms ADD COLUMN invite_expires_at timestamptz;
UPDATE game.rooms SET invite_expires_at = expires_at WHERE invite_expires_at IS NULL;
ALTER TABLE game.rooms ALTER COLUMN invite_expires_at SET NOT NULL;
ALTER TABLE game.rooms ADD CONSTRAINT rooms_invite_within_lobby CHECK (invite_expires_at <= expires_at);
