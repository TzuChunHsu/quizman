# ADR 0031: Self-hosted in-app purchases, step 2: provider-neutral purchase transactions

Status: proposed (2026-12-17). The Owner approved starting IAP-02 on 2026-12-17; this ADR is accepted when the IAP-02
PR merges with the Owner's sign-off. Native payments stay unavailable (`NATIVE_IAP_AVAILABLE = false`), RevenueCat
stays the default provider, and migration 0057 is applied locally and in CI only until the Owner authorizes the hosted
migration.

## Context

ADR 0030 added Apple's official verifier to the API Worker. The grant logic still lived inside the RevenueCat webhook
handler (`services/api/src/services/iap.ts`), so a second provider would have copied the most sensitive code in the
economy: SKU lookup, guest refusal, one grant per store transaction, refunds into debt, early refunds, product extras
and the purchase limit. The native path also needs records RevenueCat never needed: which account started a purchase,
what Apple's signed data said, and what happened each time it was submitted.

## Decision

1. **One settlement service.** `services/api/src/services/store-settlement.ts` is the only code that grants or
   reverses a store purchase (`settlePurchase`, `settleRefund`). Adapters parse and verify their own input and call it
   inside a database transaction. The RevenueCat webhook is now an adapter over it, with no behaviour change: the
   existing IAP, switch, live-ops and economy database tests pass unchanged.
2. **Grant key unchanged.** `economy.store_transactions` stays the grant record, keyed by
   `(platform, store_transaction_id, environment)`, so a transaction reported by RevenueCat and by Apple is granted
   once. Both adapters take the same per-transaction advisory lock (re-entrant, so an adapter may take it first).
3. **Purchase intents.** `POST /v1/iap/intents` (linked account, Idempotency-Key) checks that the product is on sale in
   the active release and records `economy.iap_purchase_intents`. The intent id is the StoreKit `appAccountToken`, so
   Apple's signed transaction proves which account started the purchase. The client never sends a price, gem amount
   or user id. Intents expire after 24 hours for starting a purchase; settlement never refuses a paid transaction
   because its intent expired.
4. **Apple adapter.** `POST /v1/iap/transactions` verifies the signed transaction with the ADR 0030 verifier outside
   the database transaction, then settles it (`services/api/src/services/iap-apple.ts`). The account that receives
   the purchase is, in order: the account on an earlier verdict for the transaction; the intent owner named by
   `appAccountToken` (also when another account submits it; that caller is told `OTHER_ACCOUNT`); the signed-in caller
   for a transaction without `appAccountToken`. An unknown or mismatching intent, or a notification without any
   binding, is recorded as `VERIFIED` and held for support. Family-shared purchases are `REJECTED`. A revoked
   transaction is settled as a refund. Data the verifier rejects is never recorded (`SIGNATURE_INVALID`); a
   verification that could not finish answers `TEMPORARY_UNAVAILABLE` so the app keeps the StoreKit transaction
   unfinished.
5. **Ledger and evidence.** Migration 0057 adds `economy.iap_transactions` (current verdict per store transaction:
   `VERIFIED`, `GRANTED`, `REFUNDED`, `REJECTED`) and the append-only `economy.iap_transaction_events` (one row per
   submission). No receipt or signed payload is stored, only its SHA-256 digest. A trigger keeps identity columns
   immutable and lets a verdict move forward only (`VERIFIED` to any other, `GRANTED` to `REFUNDED`); the API has no
   DELETE on any of the three tables, and `supabase/checks/security_validation.sql` checks this (`iap.ledger_guarded`).
6. **Closed until separately authorized.** Both routes answer `FEATURE_UNAVAILABLE` unless `shop.iap.provider` is
   `native`, which release validation refuses while `NATIVE_IAP_AVAILABLE` is `false`, and the transaction route also
   needs `Deps.appleVerifier`, which no deployed environment wires yet. On a database without 0057 the native path
   answers `FEATURE_UNAVAILABLE` (`iapLedgerAvailable` in `schema-caps.ts`) and RevenueCat is unaffected.
7. **Not configurable.** Verification, the grant key, the ownership rules and the ledger guards are code. Nothing in
   this ADR adds a config key or a CMS field.

## Consequences

- A future Google Play adapter reuses the settlement service and the ledger (`provider = 'google'`).
- The app part (StoreKit through expo-iap, finishing only after a definite answer, the pending-receipt list) is IAP-05;
  App Store Server Notifications V2 reuse `recordAppleTransaction` with `source = 'notification'` in IAP-04; read-only
  CMS views are IAP-07. Each needs the Owner's sign-off where it touches money or adds a dependency.
- Open Owner questions, with the proposed answers implemented: a transaction bound to another account is granted to
  that account; redacted evidence is kept like the store event inbox; Google Play joins later.
