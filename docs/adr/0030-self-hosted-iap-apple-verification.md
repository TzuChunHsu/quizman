# ADR 0030: Self-hosted in-app purchases, step 1: Apple verification in the API Worker

Status: accepted (2026-12-17). The Owner approved IAP-01 on 2026-12-17 (see "Approved and pending") and PR #58
merged it the same day. Money, entitlement and sign-in changes in later steps need their own Owner
sign-off.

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
5. **Three independent controls.** The Owner asked on 2026-12-17 for a store top-up switch that is separate from the
   shop and from the provider:

   | Key                 | Meaning                                                                      | Default      |
   | ------------------- | ---------------------------------------------------------------------------- | ------------ |
   | `flags.purchases`   | Master shop switch. Off closes every purchase: 造型館 and store top-ups.     | (unchanged)  |
   | `shop.iap.enabled`  | Real-money store top-ups (汪鑽 packs) only. Off leaves 造型館 open.          | `true`       |
   | `shop.iap.provider` | Who verifies store purchases: `revenuecat` or `native`. No `disabled` value. | `revenuecat` |

   | `flags.purchases` | `shop.iap.enabled` | `shop.iap.provider` | 造型館 purchases | Store top-ups |
   | ----------------- | ------------------ | ------------------- | ---------------- | ------------- |
   | on                | on                 | revenuecat          | open             | open          |
   | on                | off                | revenuecat          | open             | closed        |
   | off               | on                 | revenuecat          | closed           | closed        |
   | off               | off                | revenuecat          | closed           | closed        |
   | on                | on                 | native              | open             | closed        |

   The decision is made in one place, `services/api/src/services/iap-provider.ts` (`cosmeticPurchasesOpen`,
   `topUpsOpen`), and fails closed: a missing, malformed or unknown value closes store top-ups. Stored releases
   without the keys read `enabled: true, provider: "revenuecat"`, which is today's behaviour. Release validation
   refuses `native` (until `NATIVE_IAP_AVAILABLE` is true), an unknown provider, a non-boolean `enabled` and extra
   keys. The `shop` group is two-person/Owner-only in the CMS, as `flags` already was, and the CMS shows a zh-TW
   explanation for each of the three keys. No shadow mode: there are no paying players to compare against.

6. **What the switches never stop.** The switches only gate new purchases. Settlement of a purchase already made, the
   store webhook, `/v1/shop/delivery` (pending recovery), refunds and reversals into debt, early refunds, Club Pass
   expiry and refunds, inventory and reconciliation keep working whatever the switches say, with the same locks,
   transactions and idempotency keys. `economy.store_transactions` is keyed by
   `(platform, store_transaction_id, environment)`, so a transaction is granted at most once, including after a
   switch is turned back on or the provider is changed. Economy policy and Owner decision 2026Q4-D2 are unchanged.
   `services/api/test/iap-switches.db.test.ts` covers this against a real database.

7. **Not editable in the CMS.** Apple's root certificate, its pinned fingerprint, the bundle id, signature and chain
   checks, the self-test's limits and the online/offline mode are code, not settings. A test in `ka-publish` fails if
   a CMS field key mentions Apple, certificates, anchors, private keys, signatures or the self-test.

8. **Deployed self-test.** `GET /internal/iap/apple-selftest` proves in the deployed Worker that the library loads,
   the root is intact, Apple's real chain validates and a foreign root is refused. It reads and writes no player data.
   - Access: CMS-signed requests only (HMAC over method, path and query, 5-minute clock window). Player tokens, the
     service secret, unsigned requests, stale timestamps and a query changed after signing get 401.
   - Input: only `online=true` or `online=false`, once. Any other parameter (a root, URL, date or certificate) gets
     400, so a caller cannot supply trust anchors, URLs or dates.
   - Online mode (`online=true`) calls Apple's OCSP responders. It is limited to 6 runs per 10 minutes (shared
     database rate limiter, 429 after that) and to a 10-second deadline. The result separates `NETWORK`, `TIMEOUT`,
     `CERTIFICATE_EXPIRED` and `CHAIN_OR_REVOCATION`.
   - Failure handling: if the library cannot be imported the route returns 503 and only the error name is logged;
     if it loads but fails to initialise, the report says `RETRYABLE`, never a pass. Other routes are unaffected and a
     later request retries the import.
   - A dedicated "self-test enabled" CMS setting was not added: security controls must not be business settings.
     Signature checks plus the rate limit are the protection; removing the route is a code change.
   - CMS trigger (added after this ADR was accepted): the Owner-only collection `ops_iap_selftests`
     (「Apple 購買驗證自檢」) records one run per item. Creating an item with `online` on or off makes the CMS extension
     send the signed request above and write back the status (`PASSED`, `FAILED`, `RATE_LIMITED`, `ERROR`), the
     report and the wall time seen by the CMS. Other roles are refused. It is a log, not a setting: it cannot change
     any check, limit or root, and the route's signature check and rate limit still apply.

9. **Root certificate provenance.** `roots.ts` embeds Apple Root CA - G3 (SHA-256
   `63343abfb89a6a03ebb57e9b3f5fa7be7c4f5c756f3017b3a8c488c3653e9179`) and refuses to start a verifier if the bytes
   do not match. Apple's page publishes the file but not a fingerprint, so the CI security job runs
   `tools/apple/verify-root-online.mjs`, which downloads `AppleRootCA-G3.cer` from apple.com and fails unless it is
   byte-for-byte the embedded certificate. The development sandbox cannot reach apple.com, so this check runs in CI
   only.

## Certificate dates

- The self-test's "real chain" is Apple's own receipt-signing certificate from the library's test fixtures. It is
  valid until **2027-10-13 17:47:23 UTC** (reported as `leafValidUntil` and `leafExpired`).
- Offline mode checks the chain at a fixed date inside the certificate's validity, so it keeps passing after that
  date. It proves the library, the root pin and the chain logic, not that the certificate is current.
- Online mode checks at the current time and then asks OCSP. After 2027-10-13 it reports `CERTIFICATE_EXPIRED`
  (a date failure, before OCSP), which is different from `CHAIN_OR_REVOCATION` (OCSP said revoked or the chain is
  wrong) and from `NETWORK`/`TIMEOUT` (OCSP unreachable). Date checks are never skipped.
- Replacement before 2027-10-13: take a newer signed test transaction from a newer release of Apple's library (or a
  Sandbox purchase), update the fixture and its expected expiry, keep the root pin unless Apple changes the root,
  and run the unit, workerd and runtime-smoke suites. Real player transactions are not affected by this date; they
  carry their own current certificates.

## Approved and pending

Approved for IAP-01 (Owner, 2026-12-17): Apple's library in the API Worker with a lazy import; the root pin; the
three switches and their defaults; the self-test route; no change to RevenueCat, economy policy or the database.

Pending, each needing its own Owner sign-off before production use: turning on `native`, App Review access, removing
RevenueCat, and any change to prices, grants or refunds. Built since, behind the same switch: provider-neutral
settlement (ADR 0031), and the Sandbox allow-list, `expo-iap` in the app, Apple Server API, Notifications V2, retries
and reconciliation (ADR 0032).

## Not decided here

- **Sandbox isolation.** Current proposal: internal Sandbox allow-list of dedicated test accounts that never become
  normal players, excluded from leaderboards and revenue, wallet keys unchanged. App Review access is still open:
  QuizMan has no production password sign-in (guest, Google, Facebook, Apple only), and a reviewer who buys with
  their own account would not be on the allow-list. Candidates: an email sign-in for Owner-created review accounts
  with sign-up disabled, or a signed `AppTransaction` environment check. Each needs its own Owner sign-off.
- `expo-iap` in the app, Apple Server API and Notifications V2, retries and reconciliation, the Directus IAP views and
  removing RevenueCat. Each is a later step, behind flags that default to off.

## Risks

### jsrsasign

- Version and path: `jsrsasign` 11.1.5, exact, reached only through `@apple/app-store-server-library` 3.1.0
  (which asks for `^11.0.0`). 11.1.5 is the newest release (2026-08-14); npm marks the package "no longer
  maintained".
- What Apple's library uses it for: reading Apple's custom certificate extensions (OIDs `1.2.840.113635.100.6.11.1`
  and `1.2.840.113635.100.6.2.1`) and building and parsing OCSP requests and responses. Signature and chain checks
  use Node's `crypto.X509Certificate`, provided by workerd's Node compatibility.
- Impact if it fails: the online/OCSP part of verification. A parsing bug could wrongly accept or reject an OCSP
  response; the chain and signature checks above it still run.
- Findings on 2026-12-17: `pnpm audit --prod` reports no known vulnerabilities. OSV-Scanner runs on the lockfile in
  CI on every PR. The GitHub advisory database and Dependabot alerts were not reachable from this session.
- Strategy: keep the exact pins and OSV-Scanner; do not upgrade blindly. If an advisory appears that Apple's library
  does not fix, choose between waiting for Apple, a patched fork of the OCSP code, or verification with `jose` plus
  Web Crypto. That choice is a separate ADR; this PR deliberately keeps Apple's official verifier.
- Condition for production: `native` stays unavailable until IAP-02 to IAP-06 are done, the deployed online self-test
  has passed, and this risk has been reviewed again.

### Other

- Not yet proven: OCSP against Apple's real responders from a deployed Worker, a real Sandbox transaction, and
  deployed CPU and wall time on the Owner's Workers plan. The self-test route is how to check the first and the
  third after deploy.
- Bundle size (wrangler bundle, gzip -9, maps excluded, measured 2026-12-17):

  | Worker   | main raw / gzip     | branch raw / gzip   | gzip change |
  | -------- | ------------------- | ------------------- | ----------- |
  | api      | 1,937.6 / 404.8 KiB | 2,941.8 / 572.3 KiB | +41.4 %     |
  | realtime | 1,024.7 / 181.2 KiB | 1,024.9 / 181.3 KiB | 0 %         |
  | cms      | 1,044.5 / 161.4 KiB | 1,046.8 / 162.0 KiB | +0.4 %      |
  | backup   | 54.4 / 21.2 KiB     | 54.4 / 21.2 KiB     | 0 %         |

  The library stays inside a lazy wrapper in the bundle: module start does not evaluate it, and the first self-test
  or verification call does. Local workerd start times were within noise of `main`; deployed numbers are still to
  be measured.

## Consequences

- No player-visible change: the default stays `revenuecat`, the RevenueCat path is untouched, no migration.
- Operators can close store top-ups (`shop.iap.enabled=false`) while 造型館 stays open; all three keys are Owner-only
  in the CMS. No migration: the CMS field description column is added by the existing ka-publish setup.
- CI gains a workerd vector suite (`pnpm --filter @ka/api run test:workerd`), a runtime-smoke check of the self-test
  route in the deploy bundle, an online check of the pinned Apple root, and a 2 MiB gzip budget for every Worker
  bundle.
