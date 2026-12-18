# ADR 0035: Native Sign in with Apple, account center and Apple token revocation

Status: accepted (Owner login-system request, 2026-12-18). Ships dark: `flags.accountCenter` defaults to off; the
Apple token routes stay `FEATURE_UNAVAILABLE` until the Worker secrets are set and migration 0061 is applied with the
Owner's authorization. The deep-link scheme `knowledgearena://auth-callback` is unchanged.

## Context

On iOS, Apple sign-in used the same web OAuth sheet as Google and Facebook. App Review expects the native Sign in with
Apple sheet when an app offers Apple, and Guideline 5.1.1(v) requires that deleting an account also revokes the
user's Apple tokens. Players could link a provider but could not see or remove linked sign-in methods. The Owner
supplied an implementation plan; this ADR records what was adopted after checking it against the code.

## Decision

1. **Native Apple on iOS.** `expo-apple-authentication` (MIT, `~58.0.3`, the version bundled with Expo SDK 58) opens
   the system sheet. The app generates a 32-byte random nonce (`expo-crypto`), sends its SHA-256 to Apple and the raw
   nonce to Supabase with the identity token: `signInWithIdToken` for a new sign-in, `linkIdentity({ provider:
'apple', token, nonce })` for a guest who binds. Supabase checks the nonce, so a replayed token is refused. Android
   never shows Apple. Google and Facebook keep the PKCE web flow.
2. **Separate flows.** Sign in, link and switch are separate functions. One process-wide lock stops two flows from
   running together; cancelling the Apple sheet keeps the current session. An identity that already belongs to
   another account is reported, never merged (Owner rule, 2026-12-11).
3. **Account center** (`flags.accountCenter`, off by default). Settings lists the linked sign-in methods with masked
   e-mail addresses, adds a method through the link flow, and removes one only while at least two remain, so a player
   can never lock themselves out. The user id never changes.
4. **Display settings in the existing config store.** The `auth` group in `ka_config` toggles which sign-in buttons
   are shown and how often the bind reminder repeats. It is display only: hiding a button is not a security boundary,
   at least one button must stay visible, and the defaults keep today's behaviour (every button, reminder on every
   launch). Guest permissions stay server invariants and are not configurable.
5. **Apple token revocation is not a setting.** After a native Apple sign-in the app posts the one-time authorization
   code to `POST /v1/auth/apple/authorization-code` (Idempotency-Key, Apple accounts only). The API exchanges it at
   Apple with an ES256 client secret signed by Web Crypto, keeps only the refresh token sealed with AES-GCM under the
   Worker secret `APPLE_SIGNIN_TOKEN_KEY` (`ops.apple_signin_tokens`, migration 0061), and the scheduled deletion
   step revokes it at Apple after `POST /v1/me/delete`, with bounded retries. The `.p8` key never leaves the Worker
   secrets and is never a CMS field. The feature turns on when the secrets and the table exist, never by a business
   flag.

## Not adopted

- Writing the store bundle id and Android package into `app.json`: per-environment EAS values and the store-build
  check stay authoritative; the Android package is not confirmed.
- `expo.owner`: the Expo organisation slug is not known.
- CAPTCHA on sign-in: needs a new dependency and a Supabase dashboard change; the existing rate limits apply.
- Revoking Supabase sessions on deletion: needs an auth admin credential, which the API does not hold (existing
  boundary). Deleted accounts are already refused by the Game API.
- Revoking the Apple token when only Apple is unlinked: the player keeps the account, so only deletion revokes.

## Consequences

- The iOS binary gains the Sign in with Apple entitlement (`ios.usesAppleSignIn`); the App ID needs the capability.
- Supabase must have the Apple provider enabled with the bundle id as a client id, and manual identity linking on.
- Without migration 0061 or the secrets, the code route answers `FEATURE_UNAVAILABLE`, the app ignores the error and
  sign-in still works; only revocation is missing, which blocks store submission, not development.
