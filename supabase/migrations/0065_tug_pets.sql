-- Tug-of-war animals (Owner 2026-12-22): a new cosmetic type a player equips and brings to a 1v1 battle.
ALTER TABLE content.release_shop_items DROP CONSTRAINT release_shop_items_item_type_check;
ALTER TABLE content.release_shop_items ADD CONSTRAINT release_shop_items_item_type_check CHECK (item_type IN (
  'avatar', 'frame', 'nameplate', 'profile_background', 'battle_background', 'vs_banner', 'answer_effect',
  'victory_animation', 'emote_pack', 'title', 'tug_pet', 'bundle'));
ALTER TABLE content.cosmetic_asset_versions DROP CONSTRAINT cosmetic_asset_versions_item_type_check;
ALTER TABLE content.cosmetic_asset_versions ADD CONSTRAINT cosmetic_asset_versions_item_type_check CHECK (item_type IN (
  'avatar', 'frame', 'nameplate', 'title', 'emote_pack', 'profile_background', 'battle_background', 'vs_banner',
  'answer_effect', 'victory_animation', 'tug_pet', 'bundle'));
