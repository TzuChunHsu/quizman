# ADR 0044: The currency ledgers expire

Status: accepted (Owner, 2026-12-23: purchases, passes and refunds for good; other 汪鑽 records for 120 days). Replaces the rule that both ledgers are
kept forever.

## Decision

| Rows                                                    | Kept     | Why                                                      |
| ------------------------------------------------------- | -------- | -------------------------------------------------------- |
| Other 汪鑽 rows                                         | 120 days | the records the Owner wants                              |
| Any currency from a store purchase, club pass or refund | forever  | the Owner's sales record; a refund reads them            |
| 柯基幣 and 靈感 from play                               | 14 days  | short-term proof that a reward was paid, then not needed |

- Store receipts, purchase grants, shop orders and the audit log are not ledgers and stay as before.
- Balances live in `economy.wallets` and `economy.play_credit_state`; no balance is ever summed from the ledger.
- Every reward that can be claimed later than 14 days has its own permanent record (mission progress, mail state, level
  claims, season rewards, achievement claims, one-time counters, redemptions, store grants). The ledger's unique source
  key stays the second guard while its row exists.
- Daily totals by source stay in `analytics.economy_daily` for 730 days, so the economy dashboard keeps working.
- The API role still has no `DELETE`. `cleanup.purge_ledgers` (owned by `ka_cleanup`) deletes in batches after the daily
  fold; row policies hold the ages, and rows of a player under an open hold stay.

## Consequences

- At 100,000 daily players the two ledgers level off near 11 GB instead of growing by 173 GB a year.
- Support cannot look up a 柯基幣 or 靈感 movement older than 14 days, or claw back such a grant.
- A refund older than 14 days may take back up to the full 靈感 of its pack, because later spending is no longer listed.
