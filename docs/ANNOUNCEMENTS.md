# In-game announcements

The home preview and the announcement center share the existing signed release announcement rows. There is no second publishing system. The first read writes only a private, release-scoped receipt.

- New mobile clients request `GET /v1/home?preview=1` for the existing lobby banner, at most one active notice. Older clients continue to receive up to 20 notices from `GET /v1/home`.
- `GET /v1/announcements` requires a valid player session. It returns at most 20 active items (default 12) in descending start time, null start times last, with UUID as a stable tie-breaker. Pages use the previous result's `releaseId` and `after`, not offsets. A release change returns 409; restart from the newest page. A notice that expires between page reads is not returned, but its cursor remains usable. Each page uses one announcement SQL query after release resolution.
- The center intentionally returns only ID, title, and plain-text body. It does not follow links or render HTML. It is opened manually from the lobby and does not interrupt games.
- The authenticated mobile cache is scoped to the signed-in account and page. The APIs validate private ETags over the current representation; starting or expiring notices can invalidate a tag without a new release. The center does not poll.
- Migration 0047 provides private read receipts keyed by player and notice release. Repeated opens do not rewrite
  a receipt. A newly published release starts unread, while rolling back to a previous release preserves that
  version's state. Retiring a notice deletes its receipts. The same transaction that tombstones a player
  removes their receipts; direct browser roles cannot query the table. Deploy-code-first environments without
  0047 continue to show announcements, but do not show or record read status. An isolated alternate-release test checks ordering, authentication, filtering, restart, empty pages, and conditional requests. The compact lobby response in the test is less than half the bytes of its 20-notice response; this is not a production traffic measurement.

Still open: typed categories and priority/pinning, audience/platform/version targeting, approved action destinations and media, explicit emergency behavior, Directus governance UI and role verification, and physical-device acceptance. No live notice has been published for validation.
