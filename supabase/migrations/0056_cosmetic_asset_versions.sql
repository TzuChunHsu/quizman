-- Cosmetic asset versions (ADR 0029, docs/COSMETIC_ASSETS.md, task ASSET-04).
--
-- 1. content.cosmetic_asset_versions: one immutable, content-addressed version of a shop item's art, written by the
--    release publish step (INSERT ... ON CONFLICT DO NOTHING). Rows are never updated or deleted.
-- 2. content.cosmetic_revocations: append-only REVOKE / UNREVOKE log for rights complaints. The latest row per
--    version decides; content.cosmetic_revoked_now lists the versions whose latest action is REVOKE.
-- 3. content.release_shop_items.asset_version_id: which version a release shows for an item.
--
-- The API inserts into both tables (publish writes versions, the Owner's revoke action writes revocations); it can
-- never update or delete them (no grant, and an immutability trigger). Forward-only and additive. Code deployed before
-- this migration publishes and serves the shop without art (services/api/src/services/schema-caps.ts
-- cosmeticAssetsAvailable).

CREATE TABLE content.cosmetic_asset_versions (
  asset_version_id uuid PRIMARY KEY,
  asset_id         text NOT NULL CHECK (asset_id ~ '^[a-z_]+-[a-z0-9_-]{1,60}$'),
  version          int  NOT NULL CHECK (version > 0),
  item_type        text NOT NULL CHECK (item_type IN ('avatar', 'frame', 'nameplate', 'title', 'emote_pack',
                                                      'profile_background', 'battle_background', 'vs_banner',
                                                      'answer_effect', 'victory_animation', 'bundle')),
  files            jsonb NOT NULL CHECK (jsonb_typeof(files) = 'object' AND files <> '{}'::jsonb),
  render           jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(render) = 'object'),
  min_app_version  text NOT NULL CHECK (min_app_version ~ '^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$'),
  rights_ref       text NOT NULL CHECK (length(rights_ref) BETWEEN 1 AND 200),
  first_release_id text NOT NULL REFERENCES content.releases,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (asset_id, version),
  CHECK (starts_with(asset_id, item_type || '-'))
);

CREATE TABLE content.cosmetic_revocations (
  id               bigserial PRIMARY KEY,
  asset_version_id uuid NOT NULL REFERENCES content.cosmetic_asset_versions,
  action           text NOT NULL CHECK (action IN ('REVOKE', 'UNREVOKE')),
  reason           text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
  actor            text NOT NULL CHECK (length(actor) BETWEEN 1 AND 64),
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cosmetic_revocations_by_version ON content.cosmetic_revocations (asset_version_id, id DESC);

CREATE TRIGGER cosmetic_asset_versions_immutable BEFORE UPDATE OR DELETE ON content.cosmetic_asset_versions
  FOR EACH ROW EXECUTE FUNCTION content.forbid_content_mutation();
CREATE TRIGGER cosmetic_revocations_immutable BEFORE UPDATE OR DELETE ON content.cosmetic_revocations
  FOR EACH ROW EXECUTE FUNCTION content.forbid_content_mutation();

-- security_invoker: readers see the view through their own grants and row policies
CREATE VIEW content.cosmetic_revoked_now WITH (security_invoker = true) AS
  SELECT asset_version_id, created_at AS revoked_at
  FROM (
    SELECT DISTINCT ON (asset_version_id) asset_version_id, action, created_at
    FROM content.cosmetic_revocations
    ORDER BY asset_version_id, id DESC
  ) latest
  WHERE action = 'REVOKE';

ALTER TABLE content.release_shop_items
  ADD COLUMN asset_version_id uuid REFERENCES content.cosmetic_asset_versions;
CREATE INDEX release_shop_items_by_asset_version ON content.release_shop_items (release_id, asset_version_id);
CREATE INDEX release_shop_items_asset_version ON content.release_shop_items (asset_version_id)
  WHERE asset_version_id IS NOT NULL;

ALTER TABLE content.cosmetic_asset_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE content.cosmetic_asset_versions FORCE ROW LEVEL SECURITY;
ALTER TABLE content.cosmetic_revocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE content.cosmetic_revocations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON content.cosmetic_asset_versions, content.cosmetic_revocations, content.cosmetic_revoked_now
  FROM PUBLIC;
CREATE POLICY api_all ON content.cosmetic_asset_versions TO ka_api USING (true) WITH CHECK (true);
CREATE POLICY api_all ON content.cosmetic_revocations TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON content.cosmetic_asset_versions, content.cosmetic_revocations TO ka_api;
GRANT SELECT ON content.cosmetic_revoked_now TO ka_api;
GRANT USAGE ON SEQUENCE content.cosmetic_revocations_id_seq TO ka_api;
