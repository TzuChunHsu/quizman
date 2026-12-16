# Category Survival moderation bridge

The Directus hook exposes two authenticated JSON POST routes on the CMS origin:

- `/quizman/moderation/candidates/list`: accepts an optional `status`, `categoryId` and `limit` (1–200, default 50).
  Each result includes its opaque `revision`.
- `/quizman/moderation/candidates/:candidateId/review`: accepts `status` (`APPROVED`, `REJECTED`, `MERGED`,
  `ARCHIVED`), the displayed revision as `expectedRevision`, and optional `reviewReason`,
  `canonicalAnswerId` and `sourceReference`. `MERGED` requires `canonicalAnswerId`.

The CMS resolves the authenticated active user's existing staff link. The Game API checks that the linked
staff record is an active Owner, locks the candidate, compares the revision, and writes the decision and its
audit record in one transaction. A stale request returns 409 without applying a second decision. Refresh the
list after a conflict or uncertain acknowledgement; the bridge never automatically repeats a review. The
browser does not receive the signing credential or supply an actor identity.

Moderation does not publish a bank, alter an existing immutable private object, or change room-pinned versions.
This bridge is an API, not a Directus App moderation screen. Before release, verify the deployed authentication
and staff-link policies, the review UI and publish approval, and two rooms pinned to different bank versions
against staged private objects. No Cloudflare settings are required for local tests.
