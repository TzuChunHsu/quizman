# Redemption codes — implementation approved; activation gated

**Not reachable.** Server-only format and digest helpers do not implement redemption. There is no route, screen,
table or job for custom codes. `flags.customRedeem`
defaults to `false`. The owner approved isolated implementation in [ADR 0027](adr/0027-isolated-promotion-redemption.md); store activation still requires the policy gate below and separate approval (plan T00-11, T02B-07).

## Policy gate (must be answered first)

- Apple App Review 3.1.1: content unlocked by a code must not bypass in-app purchase for digital goods. Prefer
  **platform offer codes** (App Store offer codes, Google Play promo codes) for anything a player would otherwise buy;
  they arrive through RevenueCat like a purchase. `officialOffers` in a release already lists such campaigns.
- Self-issued free codes (e.g. event gifts of coins or cosmetics) only if the gate matrix by platform, region, age and
  tax says yes, and only disclosed to the reviewers. When in doubt, keep the feature off.

## Design (T02B-07)

- Tables: `economy.redeem_campaigns` (budget, per-user limit, total limit, starts/ends, status), `redeem_codes`
  (HMAC-SHA256 of the normalised code, never the plain code), `redeem_counters`, `redemptions` (unique
  redemption issuance identity and separate single-use consumption constraints; the unique `(campaign, user)` belongs on the counter).
- Codes: the server helper generates 16 unambiguous symbols (80 random bits from Web Crypto) plus a typo check
  symbol. The check detects single-symbol changes and adjacent swaps; it is not authorization. The future protected
  issuance flow must show the raw code once and store only its keyed digest and key version.
- Redeem = one transaction: lock campaign row → check status, window, budget, counters → insert redemption (unique) →
  ledger credit with `source_type=REDEEM, source_id=redemption id` → audit. Idempotency key required.
- Abuse: per-user and per-IP rate limits, guests excluded, lockout after repeated invalid attempts, pause switch that
  wins every race (status re-checked under the lock).
- Tests required before launch: 100/1,000 concurrent redemptions of one code and one campaign, budget exhaustion,
  pause race, response loss and retry; zero over-issuance.
