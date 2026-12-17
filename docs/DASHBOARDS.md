# Operator dashboards (V8 §4)

Four Directus Insights dashboards give the single operator a read-only view of the game. Every figure is computed by
the API from the game database when the CMS syncs; nothing is sampled, mocked or typed in by hand.

| Dashboard (zh-TW) | Board key  | What it shows                                                                                                                                              |
| ----------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 玩家與留存        | `players`  | Registered players, guests, new players (today, 7 days, 30 days), D1/D7/D30 retention, daily active players chart                                          |
| 玩法與內容        | `gameplay` | Classic and topic runs with completion rate, ranked and friend-room matches, 逛三園, candidate-answer and report backlog, active content release           |
| 經濟與營運活動    | `economy`  | Coins, 汪鑽 and play credits credited and debited per Taipei day and ledger source; shop, mail, redemption, compensation and IAP totals over 30 days       |
| 系統健康          | `health`   | Failing scheduled jobs, pending account deletions, realtime deletion outbox, open admin requests and support tickets, operating mode, every job's last run |

## Data flow

```
game DB ──► API GET /internal/analytics/dashboards (signed, aggregates only)
             │  services/api/src/services/dashboards.ts
             ▼
ka-publish hook, every 30 minutes (9,39 * * * *) and 35 s after start
             │  infra/directus/extensions/ka-publish/src/dashboards.js
             ▼
ana_kpi, ana_economy_daily (read-only collections) ──► dashboards.json panels
```

- `ana_kpi` holds one row per figure: board, label, value, unit, a display string, a status and a note.
- `ana_economy_daily` holds one row per Taipei day, currency and ledger source, with credited, debited, net and count.
- Both collections are replaced on every sync (rows the API stops sending are deleted), are in the `READ_ONLY` list of
  `access.js`, and are readable by the Owner and 遊戲營運 policies only (`schema/access/0010_dashboards.json`).
- The route returns no player id; `dashboards.db.test.ts` checks this.

## Status of a figure

| API status    | Shown as     | Meaning                                                                                                                                |
| ------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `EXACT`       | 精確         | Computed directly from the source tables for the stated window.                                                                        |
| `LOWER_BOUND` | 估計（下限） | Part of the window predates tracking; the true value can only be higher.                                                               |
| `NO_DATA`     | 無資料       | The source does not exist yet (for example before a migration) or the cohort is empty. The note says why. The value is empty, never 0. |

The CMS mapper refuses an unknown board, status or currency rather than show it under a wrong label.

## Economy fold (migration 0054)

`analytics.economy_daily` is filled by the scheduled step `economyFold` (every 5 minutes with the other analytics
steps). It reads `economy.ledger` and `economy.play_credit_ledger` by primary key from a cursor kept in
`analytics.job_state` (`economy_daily`), adds each row into its day, currency and source, and moves the cursor in the
same transaction, so a row is never counted twice and a failed step changes nothing.

- **Settle window.** Ledger ids are assigned when a row is inserted, not when its transaction commits. The fold stops at
  the first row younger than 10 minutes; the runtime role ends statements after 15 s and idle transactions after 20 s
  (migration 0022), so no transaction older than the window can still add a lower id. Figures therefore lag by up to
  10 minutes plus the sync interval.
- **Bounded work.** At most 10 batches of 5,000 rows per ledger per tick; a backlog is worked off over later ticks.
- **History.** The cursor starts at id 0, so the first runs fold the whole existing ledger. Aggregates are kept 730
  days.
- **Before 0054.** The API answers the route without the economy part (`economy.unavailable`, `NO_DATA`), and the
  scheduled step does nothing. `upgrade-paths.db.test.ts` proves this on the declared hosted floor (0040).

## Retention definition

D*N* retention is the share of players who signed up on one of the 7 newest Taipei days whose day _N_ has fully ended
and who started a solo run or played a match on their day _N_ (`analytics.player_activity_days`, migration 0051).
Cohorts whose day _N_ predates activity tracking are `NO_DATA`. Deleted accounts are excluded.

## Evidence

- `services/api/test/dashboards.db.test.ts`: fold exactness per day and source, the settle cut, re-runs, a backlog larger
  than one batch matched against the ledger, every figure against seeded data, retention, the signed route and the
  absence of player ids.
- `services/api/test/upgrade-paths.db.test.ts`: the route on a 0040 database answers 200 with `NO_DATA` where sources are
  missing; the fresh-versus-upgraded schema comparison includes 0054.
- `infra/directus/extensions/ka-publish/src/dashboards.test.js`: the row mapping, refusal of unknown labels, every panel
  reads a collection and fields that exist, and every pinned figure is one the API sends.
