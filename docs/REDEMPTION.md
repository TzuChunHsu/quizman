# Custom redemption codes — implemented, activation gated

**Status (checked 2027-01-01):** `flags.customRedeem` is on in the published release; there is no campaign yet, so nothing
can be redeemed. Codes are typed in the Android app or on the website, never in the iPhone app
([ADR 0052](adr/0052-website-redemption-and-flood-limits.md)). The website is closed until the steps below are done.
Decision records: [ADR 0027](adr/0027-isolated-promotion-redemption.md) and ADR 0052.

## Opening the website page (Owner)

1. **Turnstile**: Cloudflare → Turnstile → Add widget, host name `quizman.codegi.org`, mode Managed. It is free and gives
   a site key and a secret key.
2. **Secret key**: Workers & Pages → `quizman-api` → Settings → Variables and Secrets → Add → type Secret, name
   `TURNSTILE_SECRET`. Check that `REDEMPTION_HMAC_KEYS` is there too.
3. **Supabase** (`quizman-staging`) → Authentication → URL Configuration → Redirect URLs: add
   `https://quizman.codegi.org/redeem/` and `https://quizman.codegi.org/en/redeem/`. Apple sign-in on a web page also needs
   a Services ID with the Supabase callback address in the Apple provider; without it the Apple button fails. Email
   sign-in uses the 6-digit code of ADR 0051 and needs nothing more; it also reaches a player who linked a Google account
   with the same address. The page tells players to link by email too, so turn on "Email 登入" in the CMS first.
4. **Migration `0076`** is applied to the hosted database.
5. **Site key**: `redeem.turnstileSiteKey` in `site.config.mjs` of `quizmanWeb`. The page and its links appear with it.

## What exists

| Part             | Where                                                                                                                                                       |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tables           | `supabase/migrations/0048_custom_redemption.sql` (additive only)                                                                                            |
| Server logic     | `services/api/src/services/redemption.ts`, `redemption-code.ts`                                                                                             |
| Player API       | `POST /v1/me/redeem`, `GET /v1/me/redeem/history` (Android); `GET /v1/web/player`, `POST /v1/web/redeem` (website)                                          |
| CMS API (signed) | `/internal/redeem/drafts`, `/campaigns/:id/codes`, `/batches/:id/disable`, `/campaigns/:id`                                                                 |
| Admin actions    | `redeem_activate`, `redeem_pause`, `redeem_resume`, `redeem_cancel` (`services/admin.ts`)                                                                   |
| CMS              | `ka_redeem_campaigns` collection, `/quizman/redeem/campaigns/*` routes, access `0005`                                                                       |
| App              | `apps/mobile/src/components/redeem-page.android.tsx`, `src/lib/redeem.logic.ts`, Settings entry (Android only)                                              |
| Tests            | `services/api/test/redemption.db.test.ts` and `web-redemption.db.test.ts` (real PostgreSQL), `redemption.test.js`, `access.test.js`, `redeem.logic.test.ts` |

## Code types and campaign purposes

- **PUBLIC**: one reusable code, optional total limit, per-player limit 1–10.
- **GENERATED**: single-use codes made in batches of up to 10,000 (100,000 per campaign), one per player. 16 random
  symbols (80 bits from Web Crypto) plus a typo-check symbol.
- Purposes: `EVENT`, `NEW_PLAYER` (needs an account-age window), `COMMUNITY`, `PARTNER`, `COMPENSATION`.
- Rewards: 柯基幣 0–5,000, 靈感 0–20 and, from migration 0053, 汪鑽 within the campaign's gem budget, per redemption.
  **Never paid items or store products.** 靈感 over the cap go to the pending reserve like any other grant. A campaign
  above 50,000 柯基幣, 500 靈感 or 5,000 汪鑽 of budget needs two approvals.

## Lifecycle

1. **Draft** (CMS, GameOps or Owner): saving the item sends it to the API before Directus writes the row; a refused
   draft is not saved. A public code is typed into the non-stored `public_code` field, removed from the payload in the
   hook and stored by the API as a keyed digest only.
2. **Code batches** (GENERATED, OPS/OWNER, while DRAFT): the CMS route returns the batch as a CSV download with
   `Cache-Control: private, no-store`. That download is the only copy; nothing is written to Directus files, items,
   logs or activity. A batch whose download was lost appears in the campaign stats by batch id and can be disabled.
3. **Activate**: admin request `redeem_activate`. The API reads the campaign facts itself (revision, rewards, limits,
   budgets, code count); editing the draft after the request makes execution fail. Approver ≠ requester. Budgets up to
   50,000 柯基幣 / 500 靈感 need one approval, larger budgets two. Single-owner mode cannot activate.
4. **Pause** (`redeem_pause`, Support/Ops/Owner, immediate), **resume** (`redeem_resume`, one approval), **cancel**
   (`redeem_cancel`, immediate, final). Once out of DRAFT the database refuses any change except status and counters,
   and counters only go up.

## Redemption (one transaction)

Gates, in order: `flags.customRedeem` (kill switch is disable-only), keys configured, `X-Client-Platform: android` in the app or
a Turnstile token on the website, signed-in non-guest, 5-failure lockout (15 minutes), 20 attempts/hour per account and 60 per network address,
`Idempotency-Key` (payload stored as `{digest}` only).

Then: lock the profile (deleted accounts refused) → lock the campaign (`FOR UPDATE`: a pause or cancel that commits
first wins every waiting redemption) → status, window, eligibility → lock the single-use code → lock the per-player
counter → total limit and budget → bump counters → `wallet.credit` / `grantCredits` with `source_type=REDEEM,
source_id=redemption id` → append-only `economy.redemptions` row. Database CHECKs refuse over-issuance and budget
overrun even if the code had a bug.

On the website the last two steps differ: the redemption is recorded, one `game.redemption_mail` row is written, and the
wallet and credit steps run when the player claims the mail (`payRedemption`, same ledger key).

Refusal reasons returned to the app: `INVALID`, `NOT_STARTED`, `ENDED` (also for a cancelled campaign), `PAUSED`,
`EXHAUSTED`, `ALREADY_REDEEMED`, `NOT_ELIGIBLE`; each one counts toward the lockout.

## Secrets and data handling

- `REDEMPTION_HMAC_KEYS = "1:<64 hex>,2:<64 hex>"`: dedicated keys, never a signing or payment secret. The highest
  version is active; older versions still match so codes survive rotation.
- Raw codes are never stored in the database, audit log, idempotency records, admin requests, analytics or exports.
  `redemption.db.test.ts` scans those tables for the raw code after each flow.
- The client never sends a reward, balance, price, actor id or role; the server takes all of them from its own rows.

## Store policy (checked 2026-12-17 against the official pages; Owner decision 2026-12-18)

- **Apple** App Review Guideline 3.1.1: "If you want to unlock features or functionality within your app, (by way of
  example: subscriptions, in-game currencies, …), you must use in-app purchase. Apps may not use their own mechanisms
  to unlock content or functionality, such as license keys, …". Free promotional value by custom code is not clearly
  covered either way, and App Review has been inconsistent: many live games have in-app code entry, some apps were
  rejected. **Owner decision 2027-01-01** (replaces 2026-12-18): the iPhone app has no code entry. iPhone players redeem
  on the website and claim the reward from the in-game mailbox. Codes are never sold.
- **Google Play** Payments policy: Play Billing is required for purchased digital items such as in-game currency. The
  policy does not address free, unpurchased promotional rewards. No code sells, discounts or substitutes for a paid
  product.
- Store-issued offer codes stay separate (`officialOffers`, provider verification); custom codes never touch them.

## Activation gate (Owner action required)

Before `flags.customRedeem` may be turned on in production, all of these are needed:

1. Done: migration `0048` (and `0053` for gems) is applied to the hosted Game database.
2. Generate and set `REDEMPTION_HMAC_KEYS` as a Workers secret (`openssl rand -hex 32` per version). Never reuse
   another secret.
3. Done 2026-12-18: the Owner accepts free codes on both stores, so the asserted platform no longer gates access
   (Store policy above).
4. Region and age matrix: the app targets Taiwan; any other region must be confirmed before a campaign is aimed at it.
5. Separate Owner authorization to publish a release with `flags.customRedeem: true`.

## Known limits

- The CMS setup never changes existing fields, so on a CMS that already exists the four `redeem_*` choices in
  `ops_admin_requests.action` need to be added once by an administrator (new installs get them automatically).
- Real Directus end-to-end (CMS form → API → database) has not been run in CI; the hook and routes are covered by
  `node --test` with mocked services.
