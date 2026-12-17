# Custom redemption codes — implemented, activation gated

**Status (2026-12-17):** implemented and tested on the integration branch (PR #52); **not active anywhere.**
`flags.customRedeem` is `false` in every release, migration `0048` is not applied to any hosted database, and no
`REDEMPTION_HMAC_KEYS` secret exists in any environment. Production activation needs separate Owner authorization
(see "Activation gate" below). Decision record: [ADR 0027](adr/0027-isolated-promotion-redemption.md).

## What exists

| Part             | Where                                                                                                                       |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Tables           | `supabase/migrations/0048_custom_redemption.sql` (additive only)                                                            |
| Server logic     | `services/api/src/services/redemption.ts`, `redemption-code.ts`                                                             |
| Player API       | `POST /v1/me/redeem`, `GET /v1/me/redeem/history` (`routes/player.ts`)                                                      |
| CMS API (signed) | `/internal/redeem/drafts`, `/campaigns/:id/codes`, `/batches/:id/disable`, `/campaigns/:id`                                 |
| Admin actions    | `redeem_activate`, `redeem_pause`, `redeem_resume`, `redeem_cancel` (`services/admin.ts`)                                   |
| CMS              | `ka_redeem_campaigns` collection, `/quizman/redeem/campaigns/*` routes, access `0005`                                       |
| App              | `apps/mobile/app/redeem.tsx`, `src/lib/redeem.logic.ts`, Settings entry (Android only)                                      |
| Tests            | `services/api/test/redemption.db.test.ts` (real PostgreSQL), `redemption.test.js`, `access.test.js`, `redeem.logic.test.ts` |

## Code types and campaign purposes

- **PUBLIC**: one reusable code, optional total limit, per-player limit 1–10.
- **GENERATED**: single-use codes made in batches of up to 10,000 (100,000 per campaign), one per player. 16 random
  symbols (80 bits from Web Crypto) plus a typo-check symbol.
- Purposes: `EVENT`, `NEW_PLAYER` (needs an account-age window), `COMMUNITY`, `PARTNER`, `COMPENSATION`.
- Rewards: 柯基幣 0–5,000 and 靈感 0–20 per redemption. **Never 汪鑽 (gems), never paid items.** 靈感 over the cap go
  to the pending reserve like any other grant.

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

Gates, in order: `flags.customRedeem` (kill switch is disable-only), keys configured, `X-Client-Platform: android`,
signed-in non-guest, 5-failure lockout (15 minutes), 20 attempts/hour per account and 60 per network address,
`Idempotency-Key` (payload stored as `{digest}` only).

Then: lock the profile (deleted accounts refused) → lock the campaign (`FOR UPDATE`: a pause or cancel that commits
first wins every waiting redemption) → status, window, eligibility → lock the single-use code → lock the per-player
counter → total limit and budget → bump counters → `wallet.credit` / `grantCredits` with `source_type=REDEEM,
source_id=redemption id` → append-only `economy.redemptions` row. Database CHECKs refuse over-issuance and budget
overrun even if the code had a bug.

Refusal reasons returned to the app: `INVALID`, `NOT_STARTED`, `ENDED` (also for a cancelled campaign), `PAUSED`,
`EXHAUSTED`, `ALREADY_REDEEMED`, `NOT_ELIGIBLE`; each one counts toward the lockout.

## Secrets and data handling

- `REDEMPTION_HMAC_KEYS = "1:<64 hex>,2:<64 hex>"`: dedicated keys, never a signing or payment secret. The highest
  version is active; older versions still match so codes survive rotation.
- Raw codes are never stored in the database, audit log, idempotency records, admin requests, analytics or exports.
  `redemption.db.test.ts` scans those tables for the raw code after each flow.
- The client never sends a reward, balance, price, actor id or role; the server takes all of them from its own rows.

## Store policy (checked 2026-12-17 against the official pages)

- **Apple** App Review Guideline 3.1.1: "If you want to unlock features or functionality within your app, (by way of
  example: subscriptions, in-game currencies, …), you must use in-app purchase. Apps may not use their own mechanisms
  to unlock content or functionality, such as license keys, …". Free promotional in-game currency by custom code is
  not clearly allowed, so **iOS is denied** on the server (`REDEEM_PLATFORMS = ['android']`) and the iOS app shows no
  entry. Use App Store offer codes (through RevenueCat) for anything on iOS.
- **Google Play** Payments policy: Play Billing is required for purchased digital items such as in-game currency. The
  policy does not address free, unpurchased promotional rewards, so Android is allowed for **free 柯基幣 and 靈感
  only**. No code sells, discounts or substitutes for a paid product, and no code grants 汪鑽.
- Store-issued offer codes stay separate (`officialOffers`, provider verification); custom codes never touch them.

## Activation gate (Owner action required)

Before `flags.customRedeem` may be turned on in production, all of these are needed:

1. Owner authorization to apply migration `0048` to the hosted Game database (after a backup and restore check).
2. Generate and set `REDEMPTION_HMAC_KEYS` as a Workers secret (`openssl rand -hex 32` per version). Never reuse
   another secret.
3. Owner decision on the platform authority. The platform gate reads the `X-Client-Platform` header, which a modified
   client can change. ADR 0027 says an asserted platform is not sufficient authority on its own. Either the Owner
   accepts that free coin/credit codes are within policy on both stores (so the platform no longer matters), or a
   server-verifiable signal such as Play Integrity is added first (new integration, needs its own ADR).
4. Region and age matrix: the app targets Taiwan; any other region must be confirmed before a campaign is aimed at it.
5. Separate Owner authorization to publish a release with `flags.customRedeem: true`.

## Known limits

- The CMS setup never changes existing fields, so on a CMS that already exists the four `redeem_*` choices in
  `ops_admin_requests.action` need to be added once by an administrator (new installs get them automatically).
- Real Directus end-to-end (CMS form → API → database) has not been run in CI; the hook and routes are covered by
  `node --test` with mocked services.
