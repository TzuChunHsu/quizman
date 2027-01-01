# Economy (implemented defaults)

Numbers are the defaults in `packages/shared/src/config/schema.ts`; every key is listed in
[CONFIG_REGISTRY.md](CONFIG_REGISTRY.md). Code: `services/api/src/services/{wallet,credits,rewards,shop,iap}.ts`.
**Status: implemented and tested; the economy still needs Owner sign-off and a budget/inflation review (T00-05).**

## Currencies and balances

| Balance      | Earned from                                                                     | Spent on                                    | Notes                                                                                                                                                                                                                                                                                                   |
| ------------ | ------------------------------------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Coins        | play rewards, chests, milestones                                                | shop items, play-credit exchange            | not purchasable                                                                                                                                                                                                                                                                                         |
| Gems         | in-app purchase (store consumables)                                             | revive, premium items, play-credit exchange | refund debt applies                                                                                                                                                                                                                                                                                     |
| Play credits | 20 at start, regen 1 / 30 min up to 10, +3 per level up, rewards, exchange, ads | entry to Classic/Topic/Daily (1 each)       | Ranked and Tutorial cost 0; friend rooms cost 0 unless `flags.roomSharedEntry` is on, when one player covers one Topic entry for the whole room (see "Friend-room shared entry"); earned/exchanged credits go to a separate reserve (max 50); `credit-v2` since 2026Q4 (v1 was 5 free, 1/h, reserve 20) |

All amounts are integers. Every change is one `economy.ledger` row (append-only, unique
`(user, currency, source_type, source_id, component_id)`), written in the same transaction as the wallet row update
under `SELECT … FOR UPDATE`. Invariant: Σ ledger delta = balance − debt.

Play-credit regeneration is lazy: it is worked out when the player next reads or spends. When a release changes the
credit policy (`credits.version`) while the player is away, each policy governs the time it was actually active, taken
from the release activation history; at each change, whole credits earned so far are kept and the unfinished interval
is dropped, and balances are never lowered (KI-REV-08). The credits regenerated across the change go into the
play-credit ledger as one `REGEN` row.

## Rewards and daily caps (Asia/Taipei day key)

| Source                                    | Amount                                                                                                      | Daily cap                                          |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Classic checkpoint chest (every 3 levels) | 60 + 30 no-damage + 30 combo + 30 fast                                                                      | 3 chests / 300 coins                               |
| Right answers (finished topics)           | 2 coins each                                                                                                | none, a game costs 1 靈感                          |
| 經典十題                                  | 3 per right answer, +2 when fast (first 40% of the time), and once 5/10/20 for 60/80/100% right; at most 70 | none, a game costs 1 靈感                          |
| Topic first clear / first 3-star          | 10/15/25 and 30/45/75 coins                                                                                 | once per topic × difficulty                        |
| First 3-star play credit                  | +1 credit                                                                                                   | 2 / day                                            |
| Ranked win / draw / loss                  | 60 / 40 / 20 coins                                                                                          | 600 coins; ≤ 2 rewarded games vs the same opponent |
| Friend room (valid match)                 | 10 coins                                                                                                    | 50 coins                                           |
| XP                                        | classic level 10, topic 20 (+10 first 3-star), ranked 30/20/15, room 10                                     | 500 XP                                             |
| Level milestone (every 5 levels)          | 100 coins                                                                                                   | once per level                                     |

Official mail ([OFFICIAL_MAIL.md](OFFICIAL_MAIL.md)) can carry 柯基幣 (≤ 5000) and 靈感 (≤ 20) per player, never
汪鑽. It is published only through the `mail_publish` admin action (1–2 approvals by amount and audience) and
claimed once per player (`source_type = MAIL_REWARD`, `source_id = <campaign>:<player>`); credits over the caps wait
as pending entitlements.

A chest's contents are locked when it is awarded (`economy.chest_awards`) and credited automatically; skipping the
animation never loses it. Rewards already granted are never taken back when config changes.

## Play-credit exchange

`credit-coins-100`: 100 coins → 1 credit, 5/day. `credit-gems-5`: 5 gems → 1 credit, 30/day. A quote takes a `quantity`, so several are bought at once. Quote (60 s) then
execute; 100 concurrent exchanges respect the daily cap and never overdraw (tested).

## Shop

Server-side price per item and `price_version`. Flow: quote (60 s TTL) → purchase with the quote id. A changed price
returns `PRICE_CHANGED`; an expired quote `QUOTE_EXPIRED`; owned items `ALREADY_OWNED`. Purchase = ledger debit +
inventory row in one transaction; equip validates ownership. Guests cannot buy.

## In-app purchases (ADR 0040)

- One-time products only; gems are our own balance. Guests cannot buy (Owner decision 2026-12-11): the app asks a guest to
  link Google, Facebook or Apple first, and the API refuses a guest account.
- The API verifies every purchase with Apple or Google and accepts test purchases only where `STORE_ENVIRONMENT` allows it.
- Grant: gems from `content.store_sku_history` plus the product's extras, unique per store transaction id.
- Refund: `reverseWithDebt` takes what is left and records the rest as debt. Incoming gems first repay debt; **any
  outstanding debt blocks paid spending**. The ledger is never rewritten; `economy.refund_adjustments` keeps the link.

## Redemption codes

Custom codes are implemented and **off** (`flags.customRedeem=false`); they grant free 柯基幣, 靈感 and (V8, within a gem budget) 汪鑽, never paid items, through one transaction with `source_type=REDEEM`; typed in the Android app or on the website, whose rewards wait in the mailbox (ADR 0052). Activation gate and details: [REDEMPTION.md](REDEMPTION.md).

## Simulation

`pnpm simulate` (fixed seed, `reports/simulation.md`): the "expert grinder" archetype (classic + ranked, no revives, no IAP)
ends at ≈ 551–553 coins/day over 30/90 days; "regular" ≈ 177–202. The model is not player data. Budget, inflation and SKU pricing need the Owner (T00-05, T07-01).

## 2026Q4 rework (Owner 2026-12-12)

Full rules: [ECONOMY_REWORK_2026Q4.md](ECONOMY_REWORK_2026Q4.md) and [MONETIZATION_PLAN.md](MONETIZATION_PLAN.md).

- **Names** (player-facing only): coins = 柯基幣, gems = 汪鑽, play credits = 靈感, shop = 造型館. Keys, ledger
  `source_type` values and API fields are unchanged.
- **Revive**: 30 gems (+2 lives) then 60 gems (full lives), streak kept; or one rewarded ad per day at the first death
  (+1 life, streak reset). Any revive makes the run non-PURE.
- **Rewarded ads** (`economy.ad_sessions`, migration 0033): five placements with daily caps; the reward is paid when a
  provider-verified session is claimed, under ledger source `AD_REWARD` / `<sessionId>` (the result ×2 placement uses `AD_DOUBLE`, once per result). Provider defaults to `none`.
- **Club pass** (`economy.club_passes`): 30 days, non-renewing; 100 SKU gems and 200 bonus gems on purchase, 30 gems and 100 coins per Taipei day
  (`PASS_DAILY`), natural credit cap +5 (policy variant `credit-v2+club5`), and the club badge.
- **Starter pack**: 150 gems + 10 credits + frame, limit 1; extras recorded in `economy.store_grants` so a refund
  reverses exactly what was granted (`PASS_REFUND`).
- **Weekly supply** (`WEEKLY_SUPPLY`), **daily plays** 1/3/5 (`DAILY_PLAYS`), **level-up credits** (`LEVEL_UP`),
  **streak breaker** +20 coins (`STREAK_BREAKER`).
- **Deploy safety**: without migration 0033 these routes answer `FEATURE_UNAVAILABLE`; every flag can be turned off in
  Directus.

## Friend-room shared entry (Owner policy P3, flag `roomSharedEntry`, default off)

- One eligible player in the lobby covers one entry for the whole room. Price and resource are the Topic Challenge
  entry (`credits.entryCost.TOPIC`, play credits); there is no new currency. The host is never charged
  automatically: a player asks for a quote (`POST /v1/rooms/:roomId/entry-quotes`) and then sends `ENTRY_CLAIM`
  with `consent: true`.
- The credit is taken when the room reserves it, not when the match starts: the room's Durable Object generates a
  reservation id, and the API writes `economy.entry_spends` keyed by it (`run_id` = reservation id) and marks the
  quote used in the same transaction. A repeated reservation id is a replay, so nothing is charged twice.
- The charge stays once the match has started (the plan loaded). Before that, a release refunds it to the original
  lots exactly once (`refundEntry`, ledger `ENTRY_REFUND`, reason `ROOM_CANCELLED`, `ROOM_PAYER_LEFT`,
  `ROOM_START_FAILED` or `ROOM_EXPIRED`). Leaving a started match never refunds.
- A room plays one match, so a rematch is a new room and needs a new payer.
- Guests follow `GUEST_POLICY` exactly as for a Topic Challenge entry. Ranked is unchanged.
- No new table or migration: it reuses `economy.entry_quotes` (mode `FRIEND_ROOM`) and `economy.entry_spends`, so
  it runs on the production schema. Solo runs refuse a `FRIEND_ROOM` quote.
- Rewards for room games are not changed by this; any new room reward stays a draft for the Owner.
