# ADR 0032: Self-hosted in-app purchases, step 3: Sandbox testers, notifications, reconciliation and the app

Status: accepted (Owner 2026-12-18: "start all of it, finish it yourself and merge"). Native payments stay unavailable
(`NATIVE_IAP_AVAILABLE = false`), RevenueCat stays the selected provider, and migration 0058 is applied locally and in
CI only until the Owner authorizes the hosted migration. Covers IAP-03 to IAP-07; IAP-08 (Sandbox and TestFlight
acceptance) and IAP-09 (removing RevenueCat) are not part of it.

## Context

ADR 0030 verifies Apple's signed data in the API Worker and ADR 0031 settles a verified transaction once. Before native
payments can be turned on, four gaps remain: purchases made with Sandbox money must never become real gems for normal
players; Apple must be able to tell us about refunds and missed purchases; a purchase the server could not settle at
once must be retried without a person; and the app needs a StoreKit path that finishes a transaction only after the
server answered. The Owner works alone, so each piece has to run unattended and be visible in the CMS.

## Decision

1. **Sandbox testers (IAP-03).** Migration 0058 adds `economy.iap_sandbox_testers`. Under a PRODUCTION deployment a
   Sandbox transaction settles only for an account on the list; for anyone else it is recorded as `VERIFIED` with the
   detail `sandbox purchase by a non-tester` and held (never granted). Under a SANDBOX deployment (the current closed
   test) every Sandbox transaction settles as before. The Owner adds an account with the admin action
   `iap_tester_add` (Owner only, one approval, which Single Operator Mode gives with its confirm phrase) and removes
   it with `iap_tester_remove` (immediate). Rows are revoked, never deleted. Guests cannot be testers.
2. **Environment routing.** A PRODUCTION deployment builds a Production verifier (needs the numeric App Apple ID) and a
   Sandbox verifier; a SANDBOX deployment builds only a Sandbox verifier. The verifier is chosen from the payload's
   claimed environment and the official library then checks it; an environment the deployment does not accept is
   refused. Nothing is created at module scope, and a failed creation is retried by the next request.
3. **AppTransaction check (IAP-03).** `POST /v1/iap/app-transaction` verifies StoreKit's signed `AppTransaction` and
   returns the environment and whether the caller is a tester. It records and grants nothing; it exists so the app and
   App Review diagnostics can see which store environment a build runs in.
4. **App Store Server API (IAP-04, IAP-06).** `services/api/src/services/apple/server-api.ts` calls
   `GET /inApps/v1/transactions/{id}` and `POST /inApps/v1/notifications/history`. Authentication is an ES256 JWT
   signed with Web Crypto from the App Store Connect In-App Purchase key; that is request signing only. Every signed
   payload the API returns is verified with the official library before use. No new dependency.
5. **Server Notifications V2 (IAP-04).** `POST /webhooks/apple` (one URL for both environments) verifies the signed
   payload, refuses forged data with 401 and answers 503 when verification could not finish, so Apple retries.
   `economy.iap_store_notifications` records each notification once (advisory lock on its UUID, digest only).
   `ONE_TIME_CHARGE`, `REFUND` and `REVOKE` settle through ADR 0031 with source `notification`; `REFUND_REVERSED`,
   `REFUND_DECLINED` and `CONSUMPTION_REQUEST` are recorded as `REVIEW` for the Owner; `TEST` and other types are
   recorded as `IGNORED`.
6. **Reconciliation (IAP-06).** A transaction first answered `VERIFIED` gets `next_reconcile_at` five minutes later.
   Every five minutes the scheduler takes up to 20 due transactions, asks the Server API for the current signed
   transaction and settles it with source `reconcile`; a transaction still held backs off (5 minutes doubling to 24
   hours) and stops after 12 attempts. Every hour it reads the last 26 hours of notification history, so a webhook
   that never arrived is settled within about an hour. Counts of held, stopped and review items are logged; no
   personal data is logged. Without Server API settings both steps report `unconfigured` and do nothing. The settlement
   outbox needs no extra retry: projection events are written in the same transaction as the grant (ADR 0031).
7. **CMS overview (IAP-07).** A signed `GET /internal/iap/overview` feeds three read-only CMS collections, visible only
   to the Owner (access migration 0013). They show statuses, product ids and times only: no signed data, evidence
   digests or key material. Changes go through the admin
   actions above, never through these collections.
8. **App (IAP-05).** The app adds `expo-iap` 6.7.3, excluded from autolinking in `apps/mobile/package.json`, so no
   build links a second StoreKit client beside RevenueCat (expo-iap registers a StoreKit observer at launch when
   linked). Only the EAS profile `native-iap` on iOS removes the exclusion (`eas-build-pre-install`), adds the config
   plugin and builds a TestFlight binary for IAP-08; any other profile asking for it fails the build. `/v1/shop`
   returns `storeProvider`, and the store page uses StoreKit only when the server selects `native` and the build links
   the module. The flow: purchase intent, `requestPurchase` with the intent as `appAccountToken`, send the signed
   transaction, finish it only on `GRANTED`, `REFUNDED`, `REJECTED` or `OTHER_ACCOUNT`; a held answer stays unfinished
   so StoreKit replays it, and unfinished transactions are settled when the store page opens.
9. **Not configurable.** The tester rule, routing, verification, retry limits and the overview's field list are code.
   No config key or CMS-editable field is added. The Apple settings are Worker variables and one secret.

## Consequences

- The deployed API behaves exactly as before until the Owner sets the Apple variables and later selects `native`;
  `/webhooks/apple` answers "not available" without them.
- Turning native on still needs: hosted migrations 0056 to 0058, the Apple variables and key, the notification URL in
  App Store Connect, an App Review decision (below), a `native-iap` TestFlight build compiled and tested on a device
  (IAP-08), then changing `NATIVE_IAP_AVAILABLE` in a reviewed PR.
- The `native-iap` native build is not compiled in CI (no paid macOS job was added). The default iOS and Android builds
  that CI does compile do not contain expo-iap; `apps/mobile/scripts/native-iap-linking.test.mjs` and the Expo
  autolinking resolution check that.

## Open for the Owner

- **App Review.** A reviewer buys with Sandbox money in the production app. Options: (a) give App Review a linked demo
  account and add it with `iap_tester_add` before submitting, then remove it; (b) accept that review purchases stay
  held (`VERIFIED`, visible in the CMS) and are not granted; (c) a later change that trusts a verified Sandbox
  `AppTransaction` for a reviewer. Option (a) needs no code. The code implements the safe default (b) for anyone not
  on the list.
- Whether a held Sandbox purchase by a non-tester should ever be granted by hand (no action exists for that today).
