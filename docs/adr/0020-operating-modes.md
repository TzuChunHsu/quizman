# ADR 0020 — Two operating modes: SINGLE_OWNER and MULTI_APPROVER

Status: accepted (Owner, 2026-12-11) · Date: 2026-12-11 · Docs: [SINGLE_OPERATOR_APPROVALS.md](../SINGLE_OPERATOR_APPROVALS.md)

## Context

Every admin action that hands out value or changes a player, and every content release, needed approval from staff
other than the requester. QuizMan has one operator, so nothing could be published and no official mail could be sent.
The Owner chose single-person operation, also after launch, and ruled out faking a second approver.

## Decision

1. `OPERATING_MODE` on the API Worker (`SINGLE_OWNER` | `MULTI_APPROVER`, default `MULTI_APPROVER` when unset, invalid
   values fail startup) is the only switch. The CMS asks `GET /internal/admin/mode`. Switching is a reviewed deploy.
2. In `SINGLE_OWNER` an OWNER may carry out their own request alone through a **self-confirmation**
   (`ops.owner_confirmations`, migration 0025), never stored or counted as an approval. Every self-confirmation has a
   server-built preview, a typed phrase, a 24-hour window, a duplicate guard and append-only audit rows.
   Value-handing actions are PROTECTED: a 30-minute cooldown, TOTP re-authentication checked by the CMS against the
   Owner's own Directus 2FA secret (reported to the API, which requires it to be ≤ 5 minutes old) and a rolling
   24-hour budget. Over the budget a request stays an ordinary one that needs another approver.
3. Content releases: the CMS stamps a review hash, preview and phrase when a release goes to review. The creator, if
   OWNER and in `SINGLE_OWNER`, may confirm with the phrase; changed high-risk config groups add the cooldown and TOTP.
   Publishing recomputes the hash and refuses changed content. The approval rule for everyone else is unchanged.
4. Rollback (`ka_release_rollbacks`) is an Owner-only form in both modes that re-activates an earlier VERIFIED release
   through the existing compare-and-set endpoint.
5. `MULTI_APPROVER` keeps every original rule and permission.

## Consequences

- The Owner can operate alone; protections replace the second person rather than a fake second account.
- The CMS is trusted to verify TOTP (the API only sees "TOTP at <time>" over the signed internal channel). A stolen
  CMS signing secret could forge that; the same secret can already publish releases, so the trust boundary is unchanged.
- Operations above the limits have no single-owner path; proposals for them wait for the Owner (see the doc).
