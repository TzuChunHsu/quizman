# Sign-in and rewarded-ad verification (operations-ready §9)

This page records what was actually checked and what was not. Nothing here was rewritten for the operations-ready
work; it verifies the existing code. "Not run" always comes with the reason. Device-only checks are listed for the
Owner at the end.

Last updated: 2026-12-31 (email code, ADR 0049).

## How sign-in works

| Path              | Code                                                                                                                                                                                                                          | Notes                                                                                                                                                                 |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Guest             | `apps/mobile/src/lib/supabase.ts` `signInAsGuest` → Supabase `signInAnonymously`                                                                                                                                              | Guests play without logging in and get an ID. Guests cannot buy with 汪鑽, receive 汪鑽, play ranked or redeem codes.                                                 |
| Google, Facebook  | `signInWithProvider` / `linkProvider` → Supabase OAuth in `WebBrowser.openAuthSessionAsync`                                                                                                                                   | Binding keeps the same user ID (`linkIdentity`), so guest progress is kept.                                                                                           |
| Apple             | iOS: native sheet (`apple-auth.ts`, `expo-apple-authentication`) with a SHA-256 nonce → `signInWithIdToken` or `linkIdentity` with the ID token; the web OAuth flow remains the fallback when the native sheet is unavailable | Never offered on Android. After a native sign-in the app sends Apple's one-time code to the API so the token can be revoked on deletion.                              |
| Email             | `email-auth.ts`, `EmailCodeForm.tsx`, `requestEmailCode` / `confirmEmailCode`; button `auth.providers.email` (off by default)                                                                                                 | 6-digit code, no password (ADR 0049). Binding keeps the same user ID; a new player's address is stored only after the code.                                           |
| Identity conflict | `account-link.logic.ts` (`identity_already_exists`)                                                                                                                                                                           | Nothing is merged or deleted; the player chooses to stay or switch, and the guest session is kept on the phone.                                                       |
| Account center    | `AccountCenter.tsx` in Settings, `flags.accountCenter` (off by default)                                                                                                                                                       | Lists linked methods, links another, removes one only while two or more remain; the user ID never changes.                                                            |
| Return to the app | `app/+native-intent.ts`, `incoming-link.logic.ts`                                                                                                                                                                             | Android also gives the OAuth redirect to the router. The router ignores it and stays on the page; after a cold start it opens the home page and finishes the sign-in. |
| Flow lock         | `auth-flow.logic.ts` `createExclusive`                                                                                                                                                                                        | Only one sign-in, link, unlink or switch runs at a time; cancelling the Apple sheet keeps the session.                                                                |
| API               | `services/api/src/env.ts` → JWKS verifier, issuer `…/auth/v1`; HS256 refused outside development                                                                                                                              | Every player route reads the user from the verified token, never from the request body.                                                                               |

## Checks

| Check                                                       | Result         | Evidence                                                                                                                                                                                                          |
| ----------------------------------------------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hosted auth project has completed any sign-in               | No             | Read-only query on quizman-staging, 2026-12-18: `auth.identities` has no rows for any provider and `auth.users` has no anonymous users. No guest, Google, Facebook or Apple sign-in has reached this project yet. |
| Hosted provider settings (`/auth/v1/settings`)              | Not run        | This container's network does not allow the project's auth host (proxy refused the connection). The Owner can check Authentication → Providers in the Supabase dashboard.                                         |
| ES256 token verification, issuer and audience               | See below      | `services/api/test/auth-jwks.test.ts`                                                                                                                                                                             |
| Guest restrictions on the server                            | See below      | `services/api/test/guest-policy.db.test.ts`, the achievement and mission claim tests (guests get no 汪鑽)                                                                                                         |
| Link reminder and identity-conflict flow in the app         | See below      | `apps/mobile/src/lib/link-reminder.test.ts`, `account-link.test.ts`                                                                                                                                               |
| Google, Facebook, Apple sign-in on a phone                  | Not run        | Needs a physical device or simulator, the provider apps configured in Supabase, and the store bundle IDs. Owner checklist below.                                                                                  |
| Sign in with Apple code exchange and revocation             | See below      | `services/api/test/apple-signin.db.test.ts` (fake Apple endpoints, real PostgreSQL): signed client secret, sealed storage, idempotent replay, Apple-only access, revocation after deletion, retry limit           |
| Native Apple nonce, flow lock, unlink rule, button settings | See below      | `apps/mobile/src/lib/auth-flow.test.ts`, `link-reminder.test.ts`, `remote-config.test.ts`                                                                                                                         |
| Email code flow against Supabase Auth v2.201.0              | Passed locally | 2026-12-31, local server, database and SMTP sink; details in ADR 0049. The hosted project, Cloudflare delivery and a phone: not run.                                                                              |
| Native Apple sheet on a device                              | Not run        | Needs an iOS build with the Sign in with Apple capability and the Apple provider configured in Supabase.                                                                                                          |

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
- Club daily rewards use the pass endpoint. Members follow the same ad verification rules as everyone else.
- No real completed ad and no Google dashboard verification has been observed. Live ads stay off.

## Owner device checklist

1. Open a fresh install as a guest and play one Classic run.
2. Bind Google, then Facebook (separate installs), and on iPhone bind Apple with the native sheet. Check that coins
   and level are kept, and that cancelling the Apple sheet keeps you signed in.
3. Try to bind an account that already has progress and check the stay or switch choice.
4. With `flags.accountCenter` on, open Settings → 帳號與登入, add a second method, remove one, and check that the last
   one cannot be removed.
5. After the steps in ADR 0049: sign in by email code as a new player, bind an address as a guest, sign in with it on the
   second phone, and check that the mail arrives in Gmail, Yahoo, Outlook and iCloud.
6. Delete a test account that signed in with Apple and check in Apple ID settings → Sign in with Apple that QuizMan is
   no longer listed (after the next scheduled run).
7. With registered test devices, watch each of the five rewarded placements once with test ads and check the reward
   arrives once.
8. With a 俱樂部月卡 sandbox purchase, claim the daily gems and coins twice and verify a single credit for each.
