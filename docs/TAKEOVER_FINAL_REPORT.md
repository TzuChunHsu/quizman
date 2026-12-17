# Takeover final evidence report (Owner spec of 2026-12-17, Option A)

This report closes the engineering part of the 2026-12-17 takeover on `feat/database-architecture-v6` (PR #52). The
row-level evidence is in [TAKEOVER_TRACEABILITY](TAKEOVER_TRACEABILITY.md); this page summarises it and lists what
stands between this branch and `main`. It does not contain its own commit SHA: the exact head and the GitHub runs that
verified it are recorded in the PR #52 description, because any later commit, including a documentation change, needs
its own run.

**Status: not Production Ready.** Engineering acceptance and Owner acceptance are separate. Several Owner gates below
are open, so this branch is not ready to merge to `main`, deploy, or submit to the stores.

## 1. What was done in this takeover

Baseline at takeover: `8f9dd5a` (PR #51 `19e2c9a` and V5 are ancestors; PRs #23–#49 are preserved through them).
Nothing was reset, force-pushed or rewritten; every increment was pushed to PR #52 after local verification.

| Area                     | Engineering result                                                                                                                                                                                                                |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| §4 Redemption codes      | Versioned HMAC digests, request → independent approval → activation, budgets and limits enforced by the database, 100 and 1,000 concurrent real-flow redemptions with zero over-issuance, usage and abuse line and dashboard. Off |
| §5 Announcements         | Typed categories, targeting, emergency withdrawal across releases and rollback (0049); Directus save checks on a real runtime                                                                                                     |
| §6 Reward mailbox        | Targeting, budgets and spend counter (0050), concurrency and replay tests, clawback; Directus draft flow on a real runtime                                                                                                        |
| §7 Directus LiveOps      | Exact DAU/MAU (0051), typed config editor (299 fields), Core licence guard, least privilege, extension packaging rehearsal from the embedded files; Directus has no Game database credentials                                     |
| §8–§9 Category Survival  | Candidate export → next private bank version → pinned rooms, closed on real PostgreSQL; anti-repetition audit. No auto-publish                                                                                                    |
| §10 Database DB-01..12   | Schema, privilege and plan contracts on real PostgreSQL; exposure benchmark reproduced (synthetic). See DATABASE_ARCHITECTURE_V6                                                                                                  |
| §11 Deletion and DR      | Production backup job, Owner restore tool and a signed deletion journal: a restore does not revive a deleted account; rewards, ledger and wallets restore row for row                                                             |
| §12 Ranked fairness      | 600 ms gate pinned with the 5.00 pp threshold unchanged; legacy ranked fails it (5.39 / 5.20), the `fairness-v1` candidate passes (4.66 / 4.03) and stays off                                                                     |
| §13 AdMob and RevenueCat | Server-side SSV, webhook, refund and debt paths verified on real PostgreSQL. No live ads or purchases                                                                                                                             |
| §14 CI                   | PostgreSQL on the runner loopback so the restore guard can run in CI unchanged; iOS compile check builds arm64 only (job 33 min 21 s on `8f9dd5a` → 21 min 34 s on `a7a07ac`)                                                     |
| §15 Migrations           | Game drafts 0041–0044 and 0046–0051 verified on isolated PostgreSQL from the 0040 floor; 0045 stays synthetic; CMS access 0004/0005 upgrade from 0003 tested                                                                      |

## 2. Classification summary

Counted from the traceability matrix rows, excluding the class legend. The §10 summary counts one row per class
(the per-item table is in DATABASE_ARCHITECTURE_V6); §17 is one exclusion entry. A row can cover several items.

| Class                                                                 | Rows |
| --------------------------------------------------------------------- | ---- |
| IMPLEMENTED AND VERIFIED (including local runtime, logic, simulation) | 48   |
| IMPLEMENTED BUT NOT VERIFIED                                          | 5    |
| PARTIALLY IMPLEMENTED                                                 | 2    |
| NOT IMPLEMENTED                                                       | 2    |
| FAILED                                                                | 2    |
| OWNER ACTION REQUIRED                                                 | 14   |
| EXPLICITLY OUT OF SCOPE                                               | 1    |

What remains open and why:

- **IMPLEMENTED BUT NOT VERIFIED:** app screens for announcements and reward history, and themes through a cold
  start, need physical devices; DB-04 and DB-11 need hosted confirmation.
- **PARTIALLY IMPLEMENTED:** DB-01, DB-05, DB-06 and DB-12 (hosted migration, replay horizon, Supabase Auth revocation).
- **NOT IMPLEMENTED by decision:** DB-02 and DB-09; the current exact paths stay until equivalent evidence exists.
- **FAILED:** legacy ranked at 600 ms (MC 5.39, text 5.20 against 5.00). The fix exists as `fairness-v1`, which is off
  until the Owner approves a ranked version switch. The threshold was not weakened.

## 3. Owner actions before any merge to main

Details are in [OWNER_ACTION_REQUIRED](OWNER_ACTION_REQUIRED.md). None of these were performed by engineering.

1. Approve the merge itself. Merging to `main` auto-deploys the API and Realtime Workers (§20, ADR on deployment).
2. Apply game migrations 0041–0044 and 0046–0051 and CMS access 0004–0008 to the hosted databases, after a verified
   backup and restore of both databases (Issue #15). Never 0045.
3. Confirm Worker bindings, secrets and rollback versions for API, Realtime and CMS; keep every activation gate off.
4. Decide the deletion journal key custody, export cadence and storage; approve a project-scoped credential for
   Supabase Auth user deletion and session revocation.
5. Run the hosted restore drill on an isolated non-production target.
6. Upload approved private category banks to the hosted private R2 and switch digests by hand.
7. Physical device runs on Android and iOS: announcements, reward history, redemption entry, themes through a cold
   start, ranked at Taiwan network latency.
8. AdMob dashboard SSV verification and RevenueCat sandbox purchase, restore and refund on registered test devices.
9. Decide whether to switch ranked to `fairness-v1` at a season boundary.
10. Optionally create a Docker Hub access token secret for authenticated CI pulls.
11. Store submission and its review (§16): not claimed by engineering.

## 4. Merge gates (§20)

| Gate                                                    | State                                         |
| ------------------------------------------------------- | --------------------------------------------- |
| All five CI jobs on the exact final SHA                 | Recorded in the PR #52 description            |
| Native Android and iOS builds                           | Part of the five jobs above                   |
| Hosted schema at the expected floor                     | OWNER ACTION (read-only check, then migrate)  |
| Migration and rollback rehearsal on hosted copies       | OWNER ACTION                                  |
| Cloudflare auto-deploy behaviour and rollback versions  | OWNER ACTION                                  |
| Owner authorization for the merge                       | Not given                                     |
| Activation gates off (flags, redemption, retention, R2) | Off by default; verified in tests             |
| Songla unaffected                                       | No Songla files, bindings or settings touched |

Engineering did not merge to `main`, deploy, apply hosted migrations, change Cloudflare settings, create paid
services, start real purchases or advertisements, or issue real rewards.
