# Category Survival moderation bridge

The Directus hook exposes three authenticated JSON POST routes on the CMS origin:

- `/quizman/moderation/candidates/list`: accepts an optional `status`, `categoryId` and `limit` (1–200, default 50).
  Each result includes its opaque `revision`.
- `/quizman/moderation/candidates/:candidateId/review`: accepts `status` (`APPROVED`, `REJECTED`, `MERGED`,
  `ARCHIVED`), the displayed revision as `expectedRevision`, and optional `reviewReason`,
  `canonicalAnswerId` and `sourceReference`. `MERGED` requires `canonicalAnswerId`.
- `/quizman/moderation/candidates/export`: accepts an optional `categoryId`. Returns APPROVED and MERGED
  candidates with their state against the current bank, for the next private bank version
  ([steps](PRIVATE_CATEGORY_BANKS.md)). It is read-only, Owner-only, audited as `survival.candidate_export`, and
  never returns reviewer identities.

The CMS resolves the authenticated active user's existing staff link. The Game API checks that the linked
staff record is an active Owner, locks the candidate, compares the revision, and writes the decision and its
audit record in one transaction. A stale request returns 409 without applying a second decision. Refresh the
list after a conflict or uncertain acknowledgement; the bridge never automatically repeats a review. The
browser does not receive the signing credential or supply an actor identity.

Moderation does not publish a bank, alter an existing immutable private object, or change room-pinned versions.
The [local Directus App module](../infra/directus/extensions/ka-candidate-review/README.md) uses this bridge.
The isolated smoke test runs real Directus with a synthetic signed upstream; Game Owner authorization,
version conflicts and audit atomicity are independently covered by the real Game PostgreSQL suite.
Before release, verify staged authentication and staff-link policies, publication approval, and two rooms pinned
to different versions against staged private objects. Production extension packaging is unchanged.
