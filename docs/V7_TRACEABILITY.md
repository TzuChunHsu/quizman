# V7 traceability matrix

Owner V7 specification (2026-12-17). This file maps each section to code, tests and its honest state. "Done" means
implemented and covered by tests in this repository; it does not mean hosted, device or store acceptance. Nothing here
claims Production Ready (§29).

| §   | Requirement                                    | State                                  | Where                                                                                                                                                              |
| --- | ---------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2   | Directus covers every operable setting         | Done for V7 keys                       | `packages/shared/src/config/schema.ts` (`experience`, `shop.rotation`, `rewards.supplyPopup`, `user.nickname*`, V7 flags), `config-fields.json`, `ka_config` group |
| 3   | Single-owner administration                    | Done                                   | `services/api/src/services/owner-mode.ts` (SINGLE_OWNER default, OVER_BUDGET path), ADR 0028, `owner-mode.db.test.ts`                                              |
| 4   | Unified atomic, idempotent reward grant        | Done for items through mail and codes  | `services/api/src/services/reward-grant.ts`; duplicates reported, never replaced; same transaction as the claim                                                    |
| 5   | Redemption covers every reward type            | Coins, credits, items. Gems not yet    | `services/api/src/services/redemption.ts`; iOS still denied server-side; `flags.customRedeem` stays off                                                            |
| 6   | Category Survival V3                           | Done                                   | migration 0052 evidence columns, `category-survival.db.test.ts`; nothing auto-published                                                                            |
| 7   | Daily supply popup, seven-day stamp card       | Done                                   | `SupplyPopup` in `apps/mobile/src/components/liveops.tsx`; server day (Asia/Taipei), once per day per account, defers to announcements, never for guests           |
| 8   | Rotating shop without rerolls or fake scarcity | Done                                   | `shopRotation` in `services/api/src/services/experience.ts`; deterministic by period and seed, owned items left out, real period end times                         |
| 9   | Direct paid rename, no tickets                 | Done, flag `paidRename` off by default | `services/api/src/services/nickname.ts`, `RenameSheet.tsx`; pencil opens the prompt; first change free, later ones show the price and a buy button                 |
| 10  | Wardrobe from avatar taps                      | Done                                   | `apps/mobile/app/wardrobe.tsx`, `GET/POST /v1/me/wardrobe*`; avatar on home, profile and settings opens it                                                         |
| 11  | Shared try-on for shop and wardrobe            | Done                                   | shop price buttons ask Buy or Preview first; preview never changes equipment; Equip offered after purchase                                                         |
| 12  | Collection progress and presets                | Done                                   | `collectionProgress`, `game.appearance_presets` (re-validated on apply, never grants)                                                                              |
| 13  | HUD resource feedback                          | Done                                   | `apps/mobile/src/state/feedback.ts`; keyed by server transaction id, no replay on refetch, resume or account switch, reduced motion honoured                       |
| 14  | Near-completion achievements                   | Done                                   | `nearCompletion` (max 3, never hidden, never at zero progress), `app/achievements.tsx`                                                                             |
| 15  | Ranked tier progress and settlement highlights | Done, display only                     | `rankedProgress` server-side, history and match result; rating formula and 5-point / 600 ms fairness threshold unchanged                                           |
| 16  | Share card with public fields only             | Done (text share)                      | `shareText`, profile menu; image card reuses the existing on-device `ShareScore`; nothing stored in R2                                                             |
| 17  | Audio audit                                    | Done                                   | see below                                                                                                                                                          |
| 18  | Mail and announcements                         | Done                                   | item attachments, one dialog at a time (supply popup waits for announcements)                                                                                      |
| 19  | Directus modules and four dashboards           | Partly                                 | three existing dashboards; plan for the four below. Building panels needs the hosted CMS                                                                           |
| 20  | Security review                                | Done                                   | see below                                                                                                                                                          |
| 21  | Account deletion                               | Done for V7 tables                     | `services/api/src/jobs/tasks.ts` deletes `appearance_presets` and `nickname_changes`                                                                               |
| 22  | DB and transmission (DB-01..12)                | See below                              |                                                                                                                                                                    |
| 26  | Exclusions                                     | Respected                              | no tickets, second wallet, auto-publish, rerolls, paid refresh or multi-approval in SINGLE_OWNER                                                                   |
| 28  | Merge gates                                    | See the PR                             | exact SHA checks, migration floor 0052 not applied to the hosted DB                                                                                                |

## Rollout notes

- Migration 0052 is additive and forward-only. Code reads older schemas through `schema-caps.ts`
  (`v7LiveOpsAvailable`), so API deploys before the migration keep V6 behaviour.
- Hosted releases published before V7 have no V7 flags stored; they read as off until a new release is published.
- `paidRename` and `customRedeem` stay off until the Owner sets prices and approves activation.

## §17 Audio audit

All 48 files in `apps/mobile/assets/audio` are mapped in `src/lib/feedback.ts`, and every mapped cue is played
somewhere in the app. V7 adds no new sound: the wardrobe plays `equip` only after the server confirms the outfit,
purchases play `purchase_success`, and the supply popup reuses `gift_open`. The HUD "+N" is silent by design; the
`experience.feedback.sound` setting is reserved for a later cue.

## §19 Dashboards plan

Existing: 主題營運分析, 活躍玩家, 獎勵活動 (`infra/directus/schema/dashboards.json`). Each metric is labelled.

| Dashboard          | Metrics                                                           | Label                                                                          |
| ------------------ | ----------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Players, retention | registered, new, DAU/WAU/MAU                                      | exact (activity projection, Asia/Taipei day)                                   |
|                    | D1/D7/D30                                                         | delayed (needs a full cohort window)                                           |
| Gameplay, content  | mode participation, completion, topic popularity, question flags  | exact (topic facts); ranked summaries delayed                                  |
| Economy, LiveOps   | grants and spend by source, shop purchases, mail claims, code use | exact (ledger); verified IAP and ad events unavailable until providers go live |
| Operational health | failed jobs, deletion backlog, candidate backlog, last backup     | exact from ops tables; last backup delayed (backup Worker report)              |

## §20 Security review (V7 surface)

- Every V7 endpoint takes the user from the token; the client never sends price, balance, actor or user id.
- Paid rename checks the shown price and its expiry, runs under the Idempotency-Key and debits through `wallet.ts` in
  the same transaction as the change. Guests cannot pay.
- Wardrobe and presets check ownership on every equip and apply; a preset never grants an item.
- Item rewards are validated against the published catalog, at most 5 per campaign, granted with
  `ON CONFLICT DO NOTHING` inside the claim transaction, so a retry never grants twice.
- New tables have forced row-level security and only the grants the API needs. No new CMS credentials, and the CMS
  still talks to the game only through the signed `/internal` API.
- Nickname history stores no nickname text.

## §22 DB-01..12

| Item  | State in this release                                                                                           |
| ----- | --------------------------------------------------------------------------------------------------------------- |
| DB-01 | Ordinal work kept as is; no new numeric redesign                                                                |
| DB-02 | Incremental release restructuring deferred (no benchmark shows a gain)                                          |
| DB-03 | Exposure lifecycle covered by existing tests (`exposure-load`, `minimization-v2`); hosted rollout not validated |
| DB-04 | Retention behaviour covered by `liveops-retention`, `lifecycle-prune`; activation still needs Owner approval    |
| DB-05 | Candidate and replay evidence kept exact; V7 only adds counts                                                   |
| DB-06 | Candidate storage redesign deferred                                                                             |
| DB-07 | Activity analytics as in `activity.db.test.ts`                                                                  |
| DB-08 | Quotes kept; rename quotes are not stored                                                                       |
| DB-09 | Settlement replay protection unchanged                                                                          |
| DB-10 | Archive and R2 reconciliation not run here (needs hosted R2)                                                    |
| DB-11 | CMS retention covered by `cms-retention-report`; hosted check not run                                           |
| DB-12 | Deletion covers V7 tables; DR replay covered by `dr-deletion-replay`                                            |

V7 writes no realtime answers, votes or animations to PostgreSQL. Wardrobe and rotation reads are one query each.
