-- Achievement showcase (handoff D, NEW-PROF-06).
-- Up to three unlocked achievement ids the player picked to show on their profile, in their order.
-- PUT /v1/me/showcase checks that each id is a defined achievement the player has unlocked; reads drop any id that
-- is no longer defined or unlocked. Account deletion clears it. game.profiles already has forced RLS (0006).
ALTER TABLE game.profiles
  ADD COLUMN showcase text[] NOT NULL DEFAULT '{}' CHECK (cardinality(showcase) <= 3);
