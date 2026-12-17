# ADR 0027: Isolated implementation of custom promotions

## Decision

The owner approved implementation and isolated testing for T02B-07 on 2026-12-16.
This approval supersedes the implementation deferral, not the separate store-policy or launch gates.
Use draft PR #52. Do not merge to main, deploy, issue real rewards, or activate hosted settings.

Custom promotional codes are not App Store or Google Play offer codes. Store-issued offers keep their
existing provider verification. The store builds must deny unresolved custom-redemption cases on the
server; a client flag, asserted platform or asserted region is not sufficient authority. In particular,
do not use a custom code to bypass store billing, grant premium gems, or assume a free code is
permitted simply because it has no purchase price.

Policy inputs: [Apple App Review Guidelines §3.1.1](https://developer.apple.com/app-store/review/guidelines/#in-app-purchase),
[Google Play Payments policy](https://support.google.com/googleplay/android-developer/answer/9858738)
and [Google Play Promotions](https://support.google.com/googleplay/android-developer/answer/6321495).
Missing, unverified, or unresolved policy classifications are denied. Test only with synthetic inputs.

## Storage and authorization

Keep the existing protected-action, approval, budget, confirmation and audit paths. Directus never
writes game balances. Budget checks, per-account usage, single-use consumption and the wallet or
entitlement grant are one database transaction. Campaign activation and pause use the same lock
ordering as claims. A unique campaign/account pair belongs on a **counter** row, not on all redemption
events: configurable per-account limits can exceed one. Single-use claims have separate uniqueness.

Use normalized ASCII code identifiers and server-keyed HMAC; never include raw input in stored generic
idempotency request data, audit, telemetry or ordinary exports. Keep redemption evidence independent of
generic request-cache expiry. Additional store activation requires a verified platform/region/reward matrix
and separate approval, regardless of isolated test results.

## Implementation record (2026-12-17)

Implemented on PR #52 under the Owner's takeover instruction of 2026-12-17 ("Option A"): migration `0048`, the
player and CMS routes, the admin actions, the Directus collection and the Android-only app screen. Details and the
remaining activation gate are in [REDEMPTION.md](../REDEMPTION.md).

- iOS is denied on the server (Guideline 3.1.1 does not clearly allow free in-game currency by custom code).
- Android is allowed for free 柯基幣 and 靈感 only (Google Play Payments policy covers purchased items).
- The platform gate reads a client header. Per this ADR that is not sufficient authority by itself, so activation
  waits for the Owner's decision on platform authority (REDEMPTION.md, Activation gate item 3).
- No new dependency or paid service was added.
