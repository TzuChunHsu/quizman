# ADR 0040: both stores are verified by our own API, and RevenueCat is removed

Status: accepted (Owner 2026-12-22: "我沒有要使用RevenueCat"). Completes ADR 0030 to 0032.

## Context

The App Store path was built behind a switch, Google Play was a plan, and RevenueCat was the selling path. The Owner will not
use RevenueCat, so Android had no way to sell and iPhone had one that nobody would set up.

## Decision

1. One purchase flow on both platforms, through `expo-iap`: ask the API for a purchase intent, pass its id to the store
   (StoreKit `appAccountToken`, Play `obfuscatedAccountId`), send the store's evidence to `POST /v1/iap/transactions`, and
   finish the store transaction only after a definite answer.
2. Android evidence is only a purchase token. The API asks Google (`purchases.productsv2`) what it stands for; that answer
   names the product, order, state and intent. `services/api/src/services/iap-ledger.ts` settles both stores with one set of
   rules, and a transaction is granted once.
3. A granted Google purchase is acknowledged by the API; one held for support is not, so Google returns the money after three
   days if nobody resolves it. Nothing keeps a purchase token, only its SHA-256.
4. Refunds arrive as notifications (`/webhooks/apple`, `/webhooks/google`), and an hourly job reads Apple's notification
   history and Google's voided purchases, so a missed notification still settles.
5. Top-ups open per store: `flags.purchases`, `shop.iap.enabled`, **and** this deployment holds that store's keys. Without
   the keys a payment could be taken but not confirmed, so the store page stays closed on that platform. The setting
   `shop.iap.provider` is gone.
6. The switches apply only where a purchase starts. What was paid is delivered and refunded whatever they say.
7. The app delivers unfinished purchases when it opens or returns to the foreground, not only on the store page.
8. RevenueCat's SDK, webhook, secret and keys are removed. `economy.store_event_inbox` is no longer written; dropping the
   table is a separate, Owner-approved migration.

## What the Owner sets up

[STORE_PURCHASE_SETUP.md](../STORE_PURCHASE_SETUP.md).

## Tests

`services/api/test/iap-google.db.test.ts` (routes, notifications, refund sweep), `google-play.test.ts` (API client, Pub/Sub token),
`iap-native.db.test.ts`, `iap-operations.db.test.ts`, `iap-switches.db.test.ts`, `apps/mobile/src/lib/native-iap.test.ts`. Real store
purchases need the Owner's accounts and phones.
