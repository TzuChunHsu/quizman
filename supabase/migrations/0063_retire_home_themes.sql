-- Owner decision 2026-12-21: home themes are removed before launch. Delete owned and equipped themes, the release rows
-- that listed them and the manifest table. No player had bought one (the flag never shipped on).
DELETE FROM economy.equipment WHERE slot = 'home_theme';
DELETE FROM economy.inventory v USING content.release_shop_items i
  WHERE i.item_id = v.item_id AND i.item_type = 'home_theme';
DELETE FROM content.release_shop_items WHERE item_type = 'home_theme';
ALTER TABLE content.release_shop_items DROP CONSTRAINT release_shop_items_item_type_check;
ALTER TABLE content.release_shop_items ADD CONSTRAINT release_shop_items_item_type_check CHECK (item_type IN (
  'avatar', 'frame', 'nameplate', 'profile_background', 'battle_background', 'vs_banner', 'answer_effect',
  'victory_animation', 'emote_pack', 'title', 'bundle'));
DROP TABLE economy.home_theme_manifests;
