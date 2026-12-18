# Sign-in and rewarded-ad verification (operations-ready §9)

This page records what was actually checked and what was not. Nothing here was rewritten for the operations-ready
work; it verifies the existing code. "Not run" always comes with the reason. Device-only checks are listed for the
Owner at the end.

Last updated: 2026-12-18.

## How sign-in works

| Path              | Code                                                                                             | Notes                                                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Guest             | `apps/mobile/src/lib/supabase.ts` `signInAsGuest` → Supabase `signInAnonymously`                 | Guests play without logging in and get an ID. Guests cannot buy with 汪鑽, receive 汪鑽, play ranked or redeem codes. |
| Google, Facebook  | `signInWithProvider` / `linkProvider` → Supabase OAuth in `WebBrowser.openAuthSessionAsync`      | Binding keeps the same user ID (`linkIdentity`), so guest progress is kept.                                           |
| Apple             | Same OAuth flow; offered on iOS only (`linkProviders`)                                           | Apple is listed first on iOS.                                                                                         |
| Identity conflict | `account-link.logic.ts` (`identity_already_exists`)                                              | Nothing is merged or deleted; the player chooses to stay or switch, and the guest session is kept on the phone.       |
| API               | `services/api/src/env.ts` → JWKS verifier, issuer `…/auth/v1`; HS256 refused outside development | Every player route reads the user from the verified token, never from the request body.                               |

## Checks

| Check                                               | Result    | Evidence                                                                                                                                                                                                          |
| --------------------------------------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hosted auth project has completed any sign-in       | No        | Read-only query on quizman-staging, 2026-12-18: `auth.identities` has no rows for any provider and `auth.users` has no anonymous users. No guest, Google, Facebook or Apple sign-in has reached this project yet. |
| Hosted provider settings (`/auth/v1/settings`)      | Not run   | This container's network does not allow the project's auth host (proxy refused the connection). The Owner can check Authentication → Providers in the Supabase dashboard.                                         |
| ES256 token verification, issuer and audience       | See below | `services/api/test/auth-jwks.test.ts`                                                                                                                                                                             |
| Guest restrictions on the server                    | See below | `services/api/test/guest-policy.db.test.ts`, the achievement and mission claim tests (guests get no 汪鑽)                                                                                                         |
| Link reminder and identity-conflict flow in the app | See below | `apps/mobile/src/lib/link-reminder.test.ts`, `account-link.test.ts`                                                                                                                                               |
| Google, Facebook, Apple sign-in on a phone          | Not run   | Needs a physical device or simulator, the provider apps configured in Supabase, and the store bundle IDs. Owner checklist below.                                                                                  |

The automated results for the rows marked "See below" are in the operations-ready pull request description, from the
same commit as this page.

## Rewarded ads

The integration status is in [ADS_AND_IAP_INTEGRATION_STATUS.md](ADS_AND_IAP_INTEGRATION_STATUS.md). Facts checked
in code for this page:

- Rewarded only. `AD_PLACEMENTS` has exactly five placements: `reviveClassic`, `sparksRecharge`,
  `resultCoinsDouble`, `shopDailyGems`, `shopFreeCoins`. There is no banner, interstitial or app-open placement, and
  the config schema cannot express one.
- Caps are server-side per Taipei day (`shop.ads.placements.*.perDay`, plus a cooldown for free coins).
- Server-side verification: `services/api/test/admob-ssv.test.ts` and `ssv.test.ts` cover the ECDSA signature, key
  rotation, unit and placement binding, timestamps and one grant per session.
- 俱樂部月卡 players get `shop.clubPass.adFreeTicketsPerDay` tickets that complete a placement without an ad
  (`services/api/src/services/ads.ts`).
- No real completed ad and no Google dashboard verification has been observed. Live ads stay off.

## Owner device checklist

1. Open a fresh install as a guest and play one Classic run.
2. Bind Google, then Facebook (separate installs), and on iPhone bind Apple. Check that coins and level are kept.
3. Try to bind an account that already has progress and check the stay or switch choice.
4. With registered test devices, watch each of the five rewarded placements once with test ads and check the reward
   arrives once.
5. With a 俱樂部月卡 sandbox purchase, use one ad-free ticket.
