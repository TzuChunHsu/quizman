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
| 5       | DB query optimization            | IN PROGRESS   | solo hot path: see below                                                          |
| 4, 6–19 |                                  | NOT STARTED   |                                                                                   |

## §5 DB query optimization

Bench: `pnpm --filter @ka/api bench:solo` (local PostgreSQL 16 through a wire proxy that counts round trips and bytes
by message type; `BENCH_TRACE=1` logs each statement with its bytes). Same seed, same 1,015,000 exposures, 2,880 release
variants, before and after.

| Measure                                                                         | Before (2535dc5)    | After (v4)                               |
| ------------------------------------------------------------------------------- | ------------------- | ---------------------------------------- |
| Per question, multiple choice, average incl. level changes, revives, settlement | 20.3 RT, 8.02 KB    | 9.6 RT, 3.64 KB                          |
| Per question, common case (open + answer)                                       | 20 RT, about 8 KB   | 4 RT, 1.45 KB                            |
| openNext common case                                                            | 7.8 RT              | 2 RT, 0.72 KB                            |
| submitAnswer common case                                                        | 12.5 RT             | 2 RT, 0.73 KB                            |
| createRun CLASSIC, cold isolate                                                 | 26 RT, 190.7 KB avg | unchanged so far (pool read 270 KB cold) |

Done:

- `services/solo-hot.ts`: open and answer in one packed read plus one revision-guarded write statement; everything
  else falls back to the locked path in `services/solo.ts`, unchanged.
- Auth middleware skips the profile read on the two hot routes; the hot read checks ban/deletion itself.
- Active pointer and kill switches read inside the open's single read; maintenance still blocks opening.
- Answer rate limit counted inside the answer's read (same table, key, window and limit).
- Per-isolate run snapshot: the run row is not sent back when this isolate holds it at the same revision.

Next:

1. Level clear on answer (15 RT: XP once-counter, daily cap counter, profile) and new-level planning on open (15 RT).
2. createRun CLASSIC cold pool read (270 KB): compact encoding.
3. Revive offer (27 RT) and settlement (57 RT).
4. Hot-path equivalence DB tests (concurrency fallback, rate limit, ban, maintenance, timeout fallback).
5. Before/After write-up in `docs/PERFORMANCE_BENCHMARK.md`.

## Not verified in real environments (from earlier tasks)

R2 and Supabase backups, Windows scheduling, support mailbox receipt, production support-ticket check, the 0031 check
before removing `rating_history`.
