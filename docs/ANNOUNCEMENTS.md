# In-game announcements

The home preview and the announcement center share the existing signed release announcement rows. There is no second publishing system. The first read writes only a private, release-scoped receipt.

- New mobile clients request `GET /v1/home?preview=1` for the existing lobby banner, at most one active notice. Older clients continue to receive up to 20 notices from `GET /v1/home`.
- `GET /v1/announcements` requires a valid player session. It returns at most 20 active items (default 12) in descending start time, null start times last, with UUID as a stable tie-breaker. Pages use the previous result's `releaseId` and `after`, not offsets. A release change returns 409; restart from the newest page. A notice that expires between page reads is not returned, but its cursor remains usable. Each page uses one announcement SQL query after release resolution.
- Before migration 0049 the center returns only ID, title, and plain-text body. With 0049 it also returns the V2 fields below. It never renders HTML. It is opened from the lobby and does not interrupt games; only an urgent notice opens a dialog, on the lobby, once.
- The authenticated mobile cache is scoped to the signed-in account and page. The APIs validate private ETags over the current representation; starting or expiring notices can invalidate a tag without a new release. The center does not poll.
- Migration 0047 provides private read receipts keyed by player and notice release. Repeated opens do not rewrite
  a receipt. A newly published release starts unread, while rolling back to a previous release preserves that
  version's state. Retiring a notice deletes its receipts. The same transaction that tombstones a player
  removes their receipts; direct browser roles cannot query the table. Deploy-code-first environments without
  0047 continue to show announcements, but do not show or record read status. An isolated alternate-release test checks ordering, authentication, filtering, restart, empty pages, and conditional requests. The compact lobby response in the test is less than half the bytes of its 20-notice response; this is not a production traffic measurement.

## Announcements V2 (migration 0049, takeover spec §5)

Notices are still rows of the signed, immutable release (`content.release_announcements`); V2 adds columns with
defaults that reproduce V1, and V1 manifests keep their hash because the new manifest fields are optional.

- **Category**: `NOTICE`, `EVENT`, `MAINTENANCE`, `UPDATE` (shown as a tag).
- **Ordering**: the lobby preview takes urgent first, then pinned, then `priority` (0–100), then newest. The center
  keeps the chronological keyset stream and adds a `pinned` shelf (up to 5, first page only); pinned notices are left
  out of the stream so a notice is never listed twice.
- **Urgent**: must have an end time (database CHECK). The lobby opens one dialog for an unread urgent notice per app
  session; closing it records the read receipt.
- **Targeting**: `audience` (`ALL`, `REGISTERED`, `GUESTS`), `platforms` (subset of android/ios, null = all) and an
  inclusive `min_app_version`/`max_app_version` window. The app sends `X-Client-Platform` and `X-Client-Version`; a
  client that sends neither, or a malformed version, sees only notices that are not targeted. The SQL rule
  (`services/api/src/services/announcements.ts`) and the shared code rule (`announcementVisibleTo` in `@ka/shared`)
  are tested against the same cases. Read receipts obey the same rule: a notice the caller cannot see cannot be marked.
  Targeting is presentation, not security: notice text is public content and must never hold secrets or answers.
- **Picture and action**: one optional approved `ka_media` picture (320–2048 px wide, served through the existing
  signed, 6-hour-bucketed media links) and one destination: either an https link opened by the system browser or one
  in-app screen from a fixed list (`SHOP`, `TOPICS`, `BATTLE`, `RANKED`, `CLASSIC`, `MAIL`, `LEADERBOARD`,
  `ACHIEVEMENTS`). No free-form deep link, purchase sheet or sign-in page can be opened from a notice.
- **Emergency withdrawal**: admin action `announcement_withdraw` (Support, Content, Ops, Owner; no approval) writes
  `content.announcement_withdrawals`, which hides the notice at once in every release, including after a rollback.
  `announcement_restore` needs a second person (single-owner mode: a confirmed solo step). Both are audited.
- **Versions and rollback**: each release is a version. Activating an earlier release brings back that release's
  notices; withdrawals still apply.
- **Publishing guard**: a release that uses any V2 field is refused with `FEATURE_UNAVAILABLE` until 0049 is applied;
  the API serves V1 notices on a database without it.

CMS (Directus `ka_announcements`): new fields for every V2 property, a read-only `audience_summary` preview line
written on save, and a save filter that refuses what the release would refuse, in zh-TW. Approval stays the release
approval: only `approved` rows enter a release, and the release itself needs its existing approvals before it is
published. Existing CMS instances get the new fields from `setup.js`; the two new admin action choices must be added
to `ops_admin_requests.action` by hand, as for redemption (setup.js never alters existing fields).

Evidence: `services/api/test/announcements-v2.db.test.ts` (ordering, unread count, targeting incl. read receipts,
pinned shelf, schedule and expiry, withdrawal without approval, rollback, restore with a second person, audit,
refused inconsistent notices), `infra/directus/extensions/ka-publish/src/announcements.test.js`,
`apps/mobile/src/lib/announcements.test.ts`.

Still open: physical-device acceptance of the dialog, picture and actions on Android and iOS; a real Directus
end-to-end run; migration 0049 on a hosted database (Owner authorization). No live notice has been published for
validation.
