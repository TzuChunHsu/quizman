-- Announcements V2 (takeover spec §5): typed categories, priority and pinning, urgent notices, audience, platform
-- and app-version targeting, one optional picture and one safe in-app action, plus an emergency withdrawal list.
--
-- Additive only. Every new column has a default that reproduces the V1 behaviour, so releases published before
-- this migration read exactly as before. Notices stay part of the signed, immutable release snapshot
-- (content.release_announcements); rolling back the active release brings back that release's notices.
-- A withdrawal is the one thing that acts across releases: like content.revoked_questions it is an emergency
-- denylist kept outside the snapshots, so a withdrawn notice stays hidden even after a rollback, until an approved
-- restore takes it off the list.

ALTER TABLE content.release_announcements
  ADD COLUMN category text NOT NULL DEFAULT 'NOTICE'
    CHECK (category IN ('NOTICE', 'EVENT', 'MAINTENANCE', 'UPDATE')),
  ADD COLUMN priority smallint NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 100),
  ADD COLUMN pinned boolean NOT NULL DEFAULT false,
  -- urgent notices open as a dialog once per player; they must end, so a forgotten one cannot nag forever
  ADD COLUMN urgent boolean NOT NULL DEFAULT false,
  ADD COLUMN audience text NOT NULL DEFAULT 'ALL' CHECK (audience IN ('ALL', 'REGISTERED', 'GUESTS')),
  -- null = every platform; otherwise a non-empty subset of the two native apps
  ADD COLUMN platforms text[] CHECK (
    platforms IS NULL OR (cardinality(platforms) BETWEEN 1 AND 2 AND platforms <@ ARRAY['android', 'ios']::text[])
  ),
  -- inclusive app-version window, plain x.y.z (compared numerically as int[])
  ADD COLUMN min_app_version text CHECK (min_app_version IS NULL OR min_app_version ~ '^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$'),
  ADD COLUMN max_app_version text CHECK (max_app_version IS NULL OR max_app_version ~ '^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$'),
  -- a fixed allowlist of in-app screens; never a free-form deep link
  ADD COLUMN action_screen text CHECK (
    action_screen IS NULL OR action_screen IN ('SHOP', 'TOPICS', 'BATTLE', 'RANKED', 'CLASSIC', 'MAIL', 'LEADERBOARD', 'ACHIEVEMENTS')
  ),
  ADD COLUMN media_version_id uuid REFERENCES content.media_versions,
  ADD CONSTRAINT release_announcements_version_window CHECK (
    min_app_version IS NULL OR max_app_version IS NULL
    OR string_to_array(min_app_version, '.')::int[] <= string_to_array(max_app_version, '.')::int[]
  ),
  ADD CONSTRAINT release_announcements_urgent_ends CHECK (NOT urgent OR ends_at IS NOT NULL),
  -- NOT VALID: rows published before this migration are not re-checked; new releases are
  ADD CONSTRAINT release_announcements_window CHECK (starts_at IS NULL OR ends_at IS NULL OR starts_at < ends_at) NOT VALID,
  ADD CONSTRAINT release_announcements_one_action CHECK (link_url IS NULL OR action_screen IS NULL);

-- Emergency withdrawal (admin action announcement_withdraw, no approval; announcement_restore needs one).
CREATE TABLE content.announcement_withdrawals (
  announcement_id uuid PRIMARY KEY,
  reason       text NOT NULL CHECK (length(reason) BETWEEN 5 AND 500),
  withdrawn_by text NOT NULL,
  withdrawn_at timestamptz NOT NULL DEFAULT now(),
  -- restoring keeps the row (and its history in ops.audit_log); a second withdrawal reopens it
  restored_by  text,
  restored_at  timestamptz,
  CHECK ((restored_by IS NULL) = (restored_at IS NULL))
);
CREATE INDEX announcement_withdrawals_active ON content.announcement_withdrawals (announcement_id)
  WHERE restored_at IS NULL;
ALTER TABLE content.announcement_withdrawals ENABLE ROW LEVEL SECURITY;
ALTER TABLE content.announcement_withdrawals FORCE ROW LEVEL SECURITY;
REVOKE ALL ON content.announcement_withdrawals FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON content.announcement_withdrawals TO ka_api;
CREATE POLICY announcement_withdrawals_api ON content.announcement_withdrawals TO ka_api USING (true) WITH CHECK (true);
