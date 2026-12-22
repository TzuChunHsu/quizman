# Ads and in-app purchase readiness

| Area                       | Status                                  | Evidence and next gate                                                                                                                                                                                                                                                                                                      |
| -------------------------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AdMob account and 10 units | Owner confirmed                         | Android and iOS registrations exist. Payment verification, storefront linkage and app readiness are pending.                                                                                                                                                                                                                |
| Optional rewarded ads      | Implemented                             | Five placements only. Native consent and non-personalized requests are used at playback. Ad units default off in store builds.                                                                                                                                                                                              |
| SSV callback               | Implemented, provider verification open | ECDSA signature, raw signed fields, key rotation, unit/placement binding, timestamp and one-transaction-per-session checks. A signed setup event performs no game database operations. No Google dashboard verification or real completed ad has been observed.                                                             |
| Reward recovery            | Implemented                             | Signed-in players retry the same account- and context-scoped session after a delayed callback or app restart. The claim reuses its session ID as its idempotency key. The client does not grant rewards.                                                                                                                    |
| Ads database               | Staged rollout pending                  | The test database requires migration 0033 and the associated store and retention migrations for full LiveOps coverage. Setup verification does not need that schema.                                                                                                                                                        |
| RevenueCat                 | Sandbox verification pending            | Mobile serializes SDK account switching with native checkout and preserves a returned receipt for the initiating account. Nine products (`ka_store_products`) must exist under the same id in both stores and RevenueCat. Check purchase, restore, account switching, refund, out-of-order delivery and duplicate delivery. |
| Starter frame              | Owner action                            | `frame-geo-neon-corgi` is starter-pack-only and stays off the standalone shelf. Verify rights and bundle configuration before making it available to purchasers.                                                                                                                                                            |

## Turning ads on for launch (Owner)

Everything in the code is ready: five placements, both app IDs, ten units, signed callback, consent form, retry after a
restart. What is left needs the Owner's accounts, in this order.

1. AdMob: clear the payment warning, then set the callback URL on all ten units (next section) and press verify.
2. `https://codegi.org/app-ads.txt` with one line: `google.com, pub-6804581388477781, DIRECT, f08c47fec0942fa0`.
   The store pages must name `codegi.org` as the developer website.
3. AdMob → Privacy and messaging: publish the GDPR and the US state messages.
4. CMS → 設定: `shop.ads.provider` = `admob`, then publish a release.
5. Store build with `QUIZMAN_ADMOB_MODE=live` (EAS environment `production`). Until the store listing is approved AdMob
   may answer "no fill"; the app then says the ad is not available and pays nothing.

## Configure the ten AdMob units

The versioned mapping of public app IDs and both sets of rewarded unit IDs is in [admob-public.json](../apps/mobile/admob-public.json). The API unit suffixes are in `services/api/wrangler.toml`. `ADMOB_IOS_APP_ID`, `ADMOB_ANDROID_APP_ID`, `EXPO_PUBLIC_ADMOB_IOS_UNITS` and `EXPO_PUBLIC_ADMOB_ANDROID_UNITS` can override the defaults for an isolated environment. Public ad IDs are build configuration. Store service credentials, private signing keys and RevenueCat webhook authorization belong in the relevant secret stores.

1. In AdMob, open each app, then **Ad units → the rewarded unit → Advanced settings → Server-side verification → Set up and verify callback URL**. Repeat on both platforms for `shopFreeCoins`, `shopDailyGems`, `resultCoinsDouble`, `sparksRecharge` and `reviveClassic`.
2. Set the callback URL to `https://quizman-api.xuzijun0201.workers.dev/webhooks/admob-ssv`. In the dashboard verification form, leave User ID blank and set the test-only Custom data field to `quizman-ssv-setup`. Verify, use the verified URL and save the unit. Do not add the test value to the URL. The callback reports `SETUP_VERIFIED` only for a Google-signed request with that marker and either a configured unit suffix or the dashboard fixture (unit `1234567890`, transaction `123456789`). A successful dashboard probe does not verify the real placement mapping or grant rewards. The mobile SDK uses its own opaque session ID for real reward requests.
3. Use the analogous `quizman-api-test` URL only after the isolated Worker, its database, buckets, and its ad unit allowlist are configured and verified. The repository test Worker still has placeholder bindings. Check reachability first and use the environment's own matching unit allowlist.
4. Configure UMP messages, privacy options and any applicable disclosure and policy settings in the dashboard. Disable high-engagement ads initially. Use the verified developer website with `app-ads.txt`. Resolve the AdMob payment warning and store app readiness before requesting live ads.

## Internal device test

- Register the physical devices in AdMob and set `ADMOB_TEST_DEVICE_IDS` in EAS preview to their comma-separated SDK test device hashes. The closed-test profile selects `registered-test` mode. Without configured identifiers, its registered units remain disabled. Check the test-ad indicator on both platforms. Google's demo units can show an ad format without hitting this publisher's reward pipeline. A dashboard setup probe and a demo ad do not provide proof of an actual completed-ad SSV callback.
- Run migration and restore checks in an isolated database first. With that environment's matching unit allowlist, set its test release to `shop.ads.provider = admob`. The mobile app holds rewards until a signed callback verifies the session. Check cancel/no-fill, modal close, app restart before callback, repeat claim, expiry, wrong unit, owned-session checks and account switching. Use test ads and do not generate live impressions.
- To enable live ads later, use an approved store build with `QUIZMAN_ADMOB_MODE=live` and a verified release with the configured provider. Keep the approved amounts, cooldowns, daily caps, linked-account restrictions and club tickets.
- For IAP use sandbox purchases with the correct public SDK keys and server webhook credentials. Confirm the server delivery receipt and wallet/entitlement balances through one purchase, its replay and its refund.

Official references: [AdMob dashboard SSV setup](https://support.google.com/admob/answer/9603226), [SSV signature format](https://developers.google.com/admob/android/ssv), [Android test ads](https://developers.google.com/admob/android/test-ads), [iOS test ads](https://developers.google.com/admob/ios/test-ads), [iOS UMP](https://developers.google.com/admob/ios/privacy), and [app-ads.txt verification](https://support.google.com/admob/answer/14538460).
