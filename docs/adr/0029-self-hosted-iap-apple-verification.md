# ADR 0029: Self-hosted in-app purchases, step 1: Apple verification in the API Worker

Status: proposed (2026-12-17). The Owner approved starting this work on 2026-12-17; this ADR records the technical
decisions for review. Money, entitlement and sign-in changes in later steps need their own Owner sign-off.

## Context

Store purchases go through RevenueCat today: `react-native-purchases` in the app and `/webhooks/revenuecat` on the
API, which grants from the existing economy code (transaction dedup, advisory locks, refunds into debt, early
refunds, Club Pass, bundle extras). The Owner wants to replace RevenueCat with a self-hosted path before launch,
while there are still no paying players. Every product is a one-time purchase (Club Pass is a non-renewing 30-day
product), so no auto-renewal handling is needed.

The open technical question was whether Apple's official verification library runs in the existing Cloudflare
Worker, or whether a separate Node.js runtime is needed. Measured on 2026-12-17:

- A static `import` of `@apple/app-store-server-library` stops the Worker from starting: its `jsrsasign` dependency
  generates random values while loading, which workerd forbids in global scope.
- A dynamic `import()` inside a request works. In workerd the library validates Apple's real certificate chain
  (Apple Root CA - G3 → WWDR G6 → receipt signing), rejects tampered data, other bundle ids, the wrong environment, a
  wrong signing key and a foreign root, and reports an unreachable OCSP responder as retryable.
- API bundle: 1,883 KiB raw / 395 KiB gzip before, 2,884 KiB / 561 KiB after. The Workers limits are 3 MiB
  (Free) and 10 MiB (Paid) compressed.

## Decision

1. **Library.** Use Apple's `@apple/app-store-server-library`, pinned exactly (3.1.0), in the API Worker. No VPS,
   Lambda or container.
2. **Lazy loading.** Import it only inside a request (`services/api/src/services/apple/verifier.ts`). A failed
   import is not cached; only IAP code paths are affected. The runtime smoke runs the real deploy bundle in workerd,
   so a regression to a static import fails CI.
3. **Trust.** Production code trusts Apple Root CA - G3 only, embedded in `services/api/src/services/apple/roots.ts`
   and checked against its pinned SHA-256 fingerprint before use. Test certificates are generated at test time and
   live in `services/api/test` only; a test fails if anything in `src/` other than the verifier builds a verifier
   with other roots.
4. **Outcomes.** `REJECTED` never grants. `RETRYABLE` (OCSP or network failure, unexpected error) keeps the
   transaction for a retry, because the player may have paid. Unknown errors are treated as retryable, never as a
   grant and never as a permanent rejection.
5. **Provider switch.** New config key `shop.iap.provider`: `revenuecat` (default; stored releases without the key
   read `revenuecat`) or `native`. The existing `flags.purchases=false` is the stop switch ("disabled"): it closes
   every purchase (store top-ups and 造型館), but store webhooks keep processing late grants, refunds and reversals.
   The provider only affects store top-ups; 造型館 purchases with 柯基幣 or 汪鑽 do not depend on it. A separate `disabled` provider
   value was not added because it would duplicate that flag. `native` is refused at release validation and keeps
   store top-ups closed until the native path ships (`NATIVE_IAP_AVAILABLE` in `services/api/src/services/iap-provider.ts`).
   No shadow mode: there are no paying players to compare against.
6. **No double grants across providers.** `/webhooks/revenuecat` stays mounted after a switch, and
   `economy.store_transactions` is keyed by `(platform, store_transaction_id, environment)`, so a store transaction
   is granted at most once whichever path reports it first.
7. **Deployed self-test.** `GET /internal/iap/apple-selftest` (CMS-signed, reads and writes nothing) proves in the
   deployed Worker that the library loads, the root is intact, Apple's real chain validates and a foreign root is
   refused. `?online=true` also runs Apple's OCSP checks. Its CPU time is visible in Workers Logs.

## Not decided here

- **Sandbox isolation.** Current proposal: internal Sandbox allow-list of dedicated test accounts that never become
  normal players, excluded from leaderboards and revenue, wallet keys unchanged. App Review access is still open:
  QuizMan has no production password sign-in (guest, Google, Facebook, Apple only), and a reviewer who buys with
  their own account would not be on the allow-list. Candidates: an email sign-in for Owner-created review accounts
  with sign-up disabled, or a signed `AppTransaction` environment check. Each needs its own Owner sign-off.
- `expo-iap` in the app, Apple Server API and Notifications V2, retries and reconciliation, the Directus IAP views and
  removing RevenueCat. Each is a later step, behind flags that default to off.

## Risks

- `jsrsasign` 11.1.5 (used by Apple's library for OCSP) is marked "no longer maintained" on npm. Mitigations: exact
  pins, OSV-Scanner in CI, and the verifier wrapper isolates the library. If an unfixable advisory appears, replace
  verification with `jose` plus Web Crypto (chain and OID checks by hand) or fork the OCSP code.
- The self-test chain uses Apple's receipt-signing certificate, valid until 2027-10-13. The offline check uses a
  fixed date and does not expire; `?online=true` fails after that date until the certificate is refreshed from a
  newer library release.
- Not yet proven: OCSP against Apple's real responders from a deployed Worker, a real Sandbox transaction, and
  deployed CPU time on the Owner's Workers plan (Free: 10 ms CPU per request). The self-test route is how to check
  the first and the third after deploy.

## Consequences

- No player-visible change: the default stays `revenuecat`, the RevenueCat path is untouched, no migration.
- CI gains a workerd vector suite (`pnpm --filter @ka/api run test:workerd`), a runtime-smoke check of the self-test
  route in the deploy bundle, and a 2 MiB gzip budget for every Worker bundle.
