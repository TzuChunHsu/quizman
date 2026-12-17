# IAP-02 implementation plan: provider-neutral purchase transactions

Status: steps 1 to 6 implemented on 2026-12-17 (ADR 0031), in review. The Owner approved starting IAP-02 on 2026-12-17;
merging needs the Owner's sign-off, because IAP-02 changes how money is granted (AGENTS.md). Written after IAP-01
(PR #58) merged at `b280264`.

## 0. What the IAP-02 PR contains

| Step | Delivered                                                                                                                                                                                                 |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | ADR 0031. No new dependency.                                                                                                                                                                              |
| 2    | Migration 0057: `economy.iap_purchase_intents`, `economy.iap_transactions`, `economy.iap_transaction_events`, security check `iap.ledger_guarded`. Local and CI only; not applied to the hosted database. |
| 3    | `services/api/src/services/store-settlement.ts`; the RevenueCat webhook is an adapter over it. Existing IAP tests unchanged.                                                                              |
| 4    | `POST /v1/iap/intents`, `createPurchaseIntent`.                                                                                                                                                           |
| 5    | `POST /v1/iap/transactions`, `services/api/src/services/iap-apple.ts`. Both routes answer `FEATURE_UNAVAILABLE` in every deployed build.                                                                  |
| 6    | Client pending-receipt list (`v2`, one-time move of the `v1` slot). Finish-after-grant needs StoreKit in the app and moves to IAP-05.                                                                     |
| 7    | Moves to IAP-07 (CMS views), because it adds CMS collections and an API read path of its own.                                                                                                             |
| 8    | Owner authorization (hosted migration, Sandbox purchase).                                                                                                                                                 |

Change from 3.4 below: the client sends a fresh Idempotency-Key per attempt instead of the store transaction id. The
grant is already unique per store transaction, and a held (`VERIFIED`) answer must stay retryable.

## 1. Where things stand

- RevenueCat is the only active top-up provider. Its webhook (`services/api/src/services/iap.ts`) writes the event
  inbox `economy.store_event_inbox` and grants gems once per `(platform, store_transaction_id, environment)` in
  `economy.store_transactions`; refunds go to `economy.refund_adjustments`.
- IAP-01 added Apple's official verifier (`services/api/src/services/apple/`), the deployed self-test and the three
  switches (`flags.purchases`, `shop.iap.enabled`, provider choice). `NATIVE_IAP_AVAILABLE` is `false`, so `native`
  can never be selected, and ADR 0030 keeps it that way until IAP-02 to IAP-06 are done.
- The mobile client keeps **one** pending receipt per account (`apps/mobile/src/lib/receipt-recovery.ts`, storage key
  `quizman.pending-receipt.v1.<userId>`). A second unfinished purchase overwrites the first.
- Cosmetic purchases with coins or gems are a separate path (`/v1/shop/purchases`, quote plus Idempotency-Key) and
  are not part of IAP-02.

## 2. Goals

1. One transaction service that grants, deduplicates and refunds the same way whichever provider reports the
   purchase (RevenueCat today, Apple native later, Google later).
2. A purchase that was paid is never lost, and never granted twice, through app crashes, account switches,
   network loss, reinstall or late store notifications.
3. RevenueCat stays the default provider and keeps working unchanged while IAP-02 is built and tested.

Out of scope: turning on native payments, Google Play, web purchases, subscriptions, price or economy changes.

## 3. Design

### 3.1 Purchase intent (server)

- New `POST /v1/iap/intents` (SSO account required, guests refused as today). The server picks the product from the
  published catalog and returns `{ intentId, productId, appAccountToken, expiresAt }`. The client never sends a price,
  gem amount or user id.
- `appAccountToken` is a UUID bound to the account on the server. On iOS it is passed to StoreKit, so Apple's signed
  transaction carries it back and the server can prove which account started the purchase.
- Intents expire (for example after 24 hours) but are only a binding aid: a valid paid transaction is never refused
  because its intent expired; it falls back to the account recorded by the provider.

### 3.2 Transaction ledger (server)

- New table, forward-only migration: `economy.iap_transactions` keyed by
  `(platform, store_transaction_id, environment)`, with `user_id`, `product_id`, `intent_id`, `provider`, `status`
  (`VERIFIED`, `GRANTED`, `REFUNDED`, `REJECTED`), `original_transaction_id`, timestamps and a redacted evidence
  digest. No raw receipts or signed payloads are stored.
- `economy.store_transactions` stays the grant record. The new service writes it through the existing wallet code in
  the same database transaction as the ledger row, so the "granted at most once" key does not change.
- Sandbox and production never mix: `environment` is part of every key, sandbox grants are refused in production
  configuration, and the CMS views filter by environment.

### 3.3 Provider adapters

- `revenuecat` adapter: the current webhook handler becomes an adapter that calls the shared service. Behaviour and
  tests stay the same; `services/api/test/iap-switches.db.test.ts` must pass unchanged.
- `apple` adapter: verifies a JWS signed transaction with the IAP-01 verifier (bundle id, environment, chain, OCSP
  when online) and calls the shared service. Not reachable while `NATIVE_IAP_AVAILABLE` is `false`.
- Every adapter returns the same verdict type, so grant, deduplication and refund logic exist once.

### 3.4 Client verification and store notifications back each other up

- Client path: after StoreKit reports success, the app sends the signed transaction to
  `POST /v1/iap/transactions` (Idempotency-Key = the store transaction id).
- Server path: App Store Server Notifications v2 (and RevenueCat webhooks) reach the same service.
- Whichever arrives first grants; the second finds the existing row and returns its status. Neither path is
  required for the player to receive the gems.

### 3.5 Finishing the transaction

- The app calls StoreKit `finish()` only after the server answers `GRANTED`, `REFUNDED` or a definite `REJECTED`.
  A network error or 5xx leaves the transaction unfinished, so StoreKit redelivers it on the next launch.

### 3.6 Client recovery (replaces the single pending-receipt slot)

- Store pending receipts as a list per account, keyed by store transaction id (storage key `v2`, with a one-time
  read of the `v1` slot).
- On launch, sign-in and foreground return: read StoreKit's unfinished transactions and the stored list, verify each
  with the server, then remove the entries the server answered definitively.
- Account switch: a receipt bound by `appAccountToken` to another account is sent as that account's receipt and is
  never granted to the signed-in one; the app tells the player which account received it.
- Crash between payment and local save: StoreKit's unfinished-transaction queue covers it, because nothing is
  finished before the server answers.

### 3.7 Operations

- Read-only CMS views (Owner): transactions by status and environment, unmatched notifications, intents without a
  transaction after 24 hours. No CMS field can change verification, keys, roots or the provider; that stays code
  (ADR 0030 §7).
- Alerts: a transaction verified but not granted after 5 minutes, and refunds after grant.

## 4. Steps

| Step | Work                                                                                                           | Proves it                                                                         |
| ---- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 1    | ADR for the transaction service and the new table; DEPENDENCY_REVIEW only if a library is added (none planned) | Owner sign-off                                                                    |
| 2    | Migration for `economy.iap_transactions` and intents, applied locally and in CI only                           | `pnpm test:db`                                                                    |
| 3    | Shared transaction service; RevenueCat adapter on top of it with no behaviour change                           | existing IAP and switch DB tests unchanged, new idempotency and concurrency tests |
| 4    | Intent endpoint and `appAccountToken` binding                                                                  | DB tests: guest refused, account binding, expiry fallback                         |
| 5    | Apple adapter and transaction endpoint, still unreachable while `NATIVE_IAP_AVAILABLE` is `false`              | vector tests with Apple's test fixtures, workerd suite                            |
| 6    | Client pending-receipt list, `v1` migration, finish-after-grant                                                | mobile vitest: multiple receipts, account switch, crash and redelivery cases      |
| 7    | CMS read-only views and alerts                                                                                 | ka-publish tests, CMS field-name guard                                            |
| 8    | Hosted migration and Sandbox purchase                                                                          | Owner authorization; Sandbox device test (IAP-05/06)                              |

Steps 1 to 7 can be built and merged with native payments still unavailable. Step 8 and turning native on are
separate Owner decisions.

## 5. Open questions for the Owner

- Should a paid transaction whose intent belongs to another account be granted to the original account (proposed) or
  held for support?
- Retention for redacted evidence (proposed: same as the store event inbox).
- Whether Google Play joins in IAP-02 or a later step (proposed: later; the adapter interface allows it).
