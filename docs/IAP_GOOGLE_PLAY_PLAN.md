# Google Play native billing: plan (not implemented)

Status: **deferred, by decision of the December 18 review.** Android purchases keep going through RevenueCat
(`shop.iap.provider = 'revenuecat'`), which already sells and settles on both stores. The App Store native path
(IAP-01 to IAP-07) is merged behind `NATIVE_IAP_AVAILABLE = false` and has not yet passed its own Sandbox and
TestFlight acceptance (IAP-08). RevenueCat is removed only after both native paths pass acceptance (ADR 0032).

## Why it is not built in this pass

| Reason                          | Detail                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nothing to verify against       | There is no Play Console app, product list, service account or license tester. Server verification (`purchases.products.get`, `orders`), acknowledgement and Real-time Developer Notifications cannot be exercised, so the code could only be tested against fakes we write ourselves.                                                                                                                          |
| New client dependency           | Google Play Billing on React Native needs a billing library (for example `expo-iap` or `react-native-iap`). AGENTS.md requires an ADR and a dependency review, and the Android build must be re-verified on the native CI job.                                                                                                                                                                                  |
| Security-sensitive cryptography | RTDN arrives as a Pub/Sub push with a Google-signed OIDC token. Verifying it correctly means fetching and rotating Google's keys and checking issuer, audience and expiry. The IAP-01 rule for Apple (use the official verifier, no homemade certificate validation) applies here in spirit: the verifier must be a reviewed library or Google's own guidance, implemented once and tested against real tokens. |
| No player benefit yet           | RevenueCat already settles Android purchases and refunds with the same once-only grant (`economy.store_transactions`). Building a second Android path now adds risk without changing what players can buy.                                                                                                                                                                                                      |

## Plan when the Owner wants it (IAP-G1 to IAP-G6)

1. **IAP-G1 Accounts (Owner).** Play Console app, the same product ids as the CMS store SKUs (one-time products),
   license testers, a Google Cloud service account with the Android Publisher role, a Pub/Sub topic and push
   subscription to `https://<API host>/webhooks/google`.
2. **IAP-G2 ADR and dependency review.** Choose the client billing library; record it in `docs/adr/` and
   `docs/DEPENDENCY_REVIEW.md`.
3. **IAP-G3 Server verification.** `POST /v1/iap/transactions` accepts `{ platform: 'android', purchaseToken,
productId }`, calls the Android Publisher API with a short-lived service-account token, checks the package name,
   product id, purchase state and `obfuscatedExternalAccountId` (the intent id, like Apple's `appAccountToken`), then
   settles through the existing once-only grant and acknowledges the purchase. Same states as Apple: `GRANTED`,
   `VERIFIED` (held, retried), `REFUNDED`, `REJECTED`, `OTHER_ACCOUNT`.
4. **IAP-G4 RTDN and reconciliation.** `/webhooks/google` verifies the Pub/Sub OIDC token, stores the event in the
   existing inbox, and settles refunds and voided purchases (Voided Purchases API read hourly, like Apple's history
   read). Reuses `jobs/iap-reconcile.ts`.
5. **IAP-G5 App.** Android branch in `native-iap.ts`, gated by the same `NATIVE_IAP_AVAILABLE` constant and
   `shop.iap.provider = 'native'`; finish (consume or acknowledge) only for final states.
6. **IAP-G6 Acceptance (Owner devices).** License-tester purchase, refund, pending purchase, account mismatch and
   offline recovery on a real Android device. Only after IAP-08 and IAP-G6 pass does the RevenueCat removal plan start.

No secret, key or service-account file is ever stored in the repository, database or CMS. Nothing here starts a real
purchase.
