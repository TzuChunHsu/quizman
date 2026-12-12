# Integration progress (integration/quizman-final-2026q4)

Persistent progress log for the 2026Q4 final integration task. A later session continues from here: read this file,
then `git log --oneline main..HEAD`.

Branch: `integration/quizman-final-2026q4`, cut from PR #12 head `2535dc5` (which already contains PR #11 `791995f`,
PR #10 `9db4f70` and `main` `066c648`). Nothing is merged to `main`: merging `main` triggers the production deploy
(Workers Builds). PRs #10, #11 and #12 are superseded by this branch's PR.

## Hard limits (Owner, 2026-12-12)

No merge to `main` or production deploy; no change to the production database; no change to any Songla service; no
new paid service or plan; no real payment; no store submission; no change to confirmed game rules, business model or
architecture. Owner-only steps go to `docs/OWNER_FINAL_CHECKLIST.md`.

## Status by spec section

| §       | Item                             | Status        | Notes                                                                             |
| ------- | -------------------------------- | ------------- | --------------------------------------------------------------------------------- |
| 1       | Full scan, single execution list | DONE          | #12 ⊇ #11 ⊇ #10 ⊇ main; baseline gates green on 2535dc5 (DB tests 36 files / 271) |
| 2       | Integrate #10/#11/#12            | DONE (branch) | 0032 kept, LiveOps is 0033 (done in #12); PR not opened yet                       |
| 5       | DB query optimization            | DONE (local)  | see below; real-cloud latency not measured (needs Owner-approved test account)    |
| 4, 6–19 |                                  | NOT STARTED   |                                                                                   |

## §5 DB query optimization

Write-up with before/after tables: `docs/PERFORMANCE_BENCHMARK.md` §9 (raw output in `docs/benchmarks/`).

| Measure (BENCH_RTT_MS=2, same seed)      | Before (2535dc5)  | After                          |
| ---------------------------------------- | ----------------- | ------------------------------ |
| Per question MC, average incl. slow path | 20.3 RT, 8.02 KB  | 5.8 RT, 2.32 KB                |
| Per question, common case                | about 20 RT, 8 KB | 4 RT, 1.43 KB (MC) / 1.30 (TE) |
| createRun CLASSIC cold / average         | 278 / 190.7 KB    | 134 / 93.9 KB                  |

Owner targets: common case meets 3–5 RT and < 2 KB; the all-paths average is slightly above (5.5–5.8 RT, 2.2–2.3
KB) because of level planning, checkpoint chests and settlement. Remaining: wallet/靈感/XP writes in checkpoint and
settlement, createRun 22 RT (see §9.4 of the benchmark doc).

## Not verified in real environments (from earlier tasks)

R2 and Supabase backups, Windows scheduling, support mailbox receipt, production support-ticket check, the 0031 check
before removing `rating_history`.
