-- 逛三園 answer banks published from the CMS (ADR 0042, Owner 2026-12-23). One row per category version; a published
-- version is never rewritten, because a running room names the version it started with. `current` marks the version new
-- rooms use; taking a category down clears it. Additive: until rows exist the mode has no categories, as before.
CREATE TABLE content.category_banks (
  category_id  text NOT NULL CHECK (category_id ~ '^[a-z0-9][a-z0-9-]{0,47}$'),
  version      int NOT NULL CHECK (version >= 1),
  -- sha256 of the content as the CMS sent it: the same version with other content is refused
  sha256       text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  -- the bank without its answers, for the category picker
  head         jsonb NOT NULL,
  answers      int NOT NULL CHECK (answers > 0),
  bank         jsonb NOT NULL,
  current      boolean NOT NULL DEFAULT false,
  published_by uuid NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (category_id, version)
);
CREATE UNIQUE INDEX category_banks_current ON content.category_banks (category_id) WHERE current;
ALTER TABLE content.category_banks ENABLE ROW LEVEL SECURITY;
ALTER TABLE content.category_banks FORCE ROW LEVEL SECURITY;
REVOKE ALL ON content.category_banks FROM PUBLIC;
CREATE POLICY api_all ON content.category_banks TO ka_api USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON content.category_banks TO ka_api;
GRANT UPDATE (current) ON content.category_banks TO ka_api;
