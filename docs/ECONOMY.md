# Economy (implemented defaults)

Numbers are the defaults in `packages/shared/src/config/schema.ts`; every key is listed in
[CONFIG_REGISTRY.md](CONFIG_REGISTRY.md). Code: `services/api/src/services/{wallet,credits,rewards,shop,iap}.ts`.
**Status: implemented and tested; the economy still needs Owner sign-off and a budget/inflation review (T00-05).**

## Currencies and balances

| Balance      | Earned from                                   | Spent on                                    | Notes                                                                                      |
| ------------ | --------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Coins        | play rewards, chests, milestones              | shop items, play-credit exchange            | not purchasable                                                                            |
| Gems         | in-app purchase (RevenueCat consumables)      | revive, premium items, play-credit exchange | refund debt applies                                                                        |
| Play credits | 5 free (regen 1/h up to 5), rewards, exchange | entry to Classic/Topic/Daily (1 each)       | Rooms, Ranked, Tutorial cost 0; earned/exchanged credits go to a separate reserve (max 20) |

All amounts are integers. Every change is one `economy.ledger` row (append-only, unique
`(user, currency, source_type, source_id, component_id)`), written in the same transaction as the wallet row update
under `SELECT … FOR UPDATE`. Invariant: Σ ledger delta = balance − debt.

Play-credit regeneration is lazy: it is worked out when the player next reads or spends. When a release changes the
credit policy (`credits.version`) while the player is away, each policy governs the time it was actually active, taken
from the release activation history; at each change, whole credits earned so far are kept and the unfinished interval
is dropped, and balances are never lowered (KI-REV-08). The credits regenerated across the change go into the
play-credit ledger as one `REGEN` row.

## Rewards and daily caps (Asia/Taipei day key)

| Source                                    | Amount                                                                  | Daily cap                                          |
| ----------------------------------------- | ----------------------------------------------------------------------- | -------------------------------------------------- |
| Classic checkpoint chest (every 3 levels) | 60 + 30 no-damage + 30 combo + 30 fast                                  | 3 chests / 300 coins                               |
| Topic first clear / first 3-star          | 10/15/25 and 30/45/75 coins                                             | once per topic × difficulty                        |
| First 3-star play credit                  | +1 credit                                                               | 2 / day                                            |
| Ranked win / draw / loss                  | 60 / 40 / 20 coins                                                      | 600 coins; ≤ 2 rewarded games vs the same opponent |
| Friend room (valid match)                 | 10 coins                                                                | 50 coins                                           |
| XP                                        | classic level 10, topic 20 (+10 first 3-star), ranked 30/20/15, room 10 | 500 XP                                             |
| Level milestone (every 5 levels)          | 100 coins                                                               | once per level                                     |

Official mail ([OFFICIAL_MAIL.md](OFFICIAL_MAIL.md)) can carry 好寶寶貼紙 (≤ 5000) and 愛的小手 (≤ 20) per player, never
滿分考卷. It is published only through the `mail_publish` admin action (1–2 approvals by amount and audience) and
claimed once per player (`source_type = MAIL_REWARD`, `source_id = <campaign>:<player>`); credits over the caps wait
as pending entitlements.

A chest's contents are locked when it is awarded (`economy.chest_awards`) and credited automatically; skipping the
animation never loses it. Rewards already granted are never taken back when config changes.

## Play-credit exchange

`credit-coins-100`: 100 coins → 1 credit, 5/day. `credit-gems-10`: 10 gems → 1 credit, 10/day. Quote (60 s) then
execute; 100 concurrent exchanges respect the daily cap and never overdraw (tested).

## Shop

Server-side price per item and `price_version`. Flow: quote (60 s TTL) → purchase with the quote id. A changed price
returns `PRICE_CHANGED`; an expired quote `QUOTE_EXPIRED`; owned items `ALREADY_OWNED`. Purchase = ledger debit +
inventory row in one transaction; equip validates ownership. Guests cannot buy.

## In-app purchases (RevenueCat)

- Consumable gem packs only; gems are our own balance (RevenueCat virtual currency is not used). `app_user_id` is the
  game user id; guests cannot purchase (Owner decision 2026-12-11): the app asks a guest to link Google, Facebook or
  Apple first, and the webhook grants nothing to a guest account (`IGNORED`, kept in the inbox for support).
- Webhook auth is compared in constant time; events are stored in `economy.store_event_inbox` before acknowledging.
  Environment must match `STORE_ENVIRONMENT` (sandbox events are ignored in production).
- Grant: `INITIAL_PURCHASE` / `NON_RENEWING_PURCHASE` → gems from `content.store_sku_history`, unique per store
  transaction id (duplicates are no-ops).
- Refund: `CANCELLATION` (customer support / refund) or `REFUND` → `reverseWithDebt`: take what is left, record the rest
  as debt. Incoming gems first repay debt; **any outstanding debt blocks paid spending**. The ledger is never
  rewritten; `economy.refund_adjustments` keeps the link.

## Redemption codes

Custom codes are **P1** and disabled (`flags.customRedeem=false`, no route). Design only: [REDEMPTION.md](REDEMPTION.md).

## Simulation

`pnpm simulate` (fixed seed, `reports/simulation.md`): the "expert grinder" archetype (classic + ranked, no revives, no IAP)
ends at ≈ 551–553 coins/day over 30/90 days; "regular" ≈ 177–202. The model is not player data. Budget, inflation and SKU pricing need the Owner (T00-05, T07-01).
