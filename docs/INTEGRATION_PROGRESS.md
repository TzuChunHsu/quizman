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
| 2       | Integrate #10/#11/#12            | DONE (branch) | 0032 kept, LiveOps is 0033 (done in #12); draft PR #13                            |
| 5       | DB query optimization            | DONE (local)  | see below; real-cloud latency not measured (needs Owner-approved test account)    |
| 4, 6–19 | Follow-up scope                  | Partial       | See evidence below. The complete original numbered brief was unavailable.         |

## Integration verification, 2026-12-12

[Draft #13](https://github.com/TzuChunHsu/quizman/pull/13) includes the refund and friend-room decisions through `583f11d`.
See [Owner checklist](OWNER_FINAL_CHECKLIST.md) for release gates. No Owner approval is inferred from a passing test.

- LIVEOPS-03/04. Forward migration 0034 includes a restricted cleanup function. The 30-day signed aggregate and current active pass count feed Directus `ana_liveops`. Access migration 0004 limits reads to Owner and GameOps. No player or transaction IDs are projected.
- LIVEOPS-05/06/07. Native opt-in rewarded ads, consent and privacy options, per-placement units, signed callback validation and owner-scoped status polling. Purchases require the configured store product and price. Delivery checks use a request body and the linked account. See [integration settings](ADS_AND_IAP_INTEGRATION_STATUS.md).
- LIVEOPS-09/10/11. System theme switching without restart, spotlight, countdown, streak and portrait results. Device review pending. The secondary screens listed in [the design guide](UI_REBRAND_GUIDE.md) retain their layout.
- DBL / T02B / T03 / T07. Check the exact cached revision in the guarded answer statement. Retain locked fallback, limit, account, moderation, deadline and settlement checks. [Measured means](benchmarks/2026q4-solo-integrated-rtt2.json) are 4.97 RT / 1.98 KiB for choices and 4.70 RT / 1.89 KiB for typing.
- Backup. Include cleanup schema and compare functions. Filter duplicate public-schema TOC entries. Test SCRAM loopback for the local runner, CRLF handling, absent psql and avoiding replacement of the latest good backup after a failed check.

### Local evidence

| Command or check                                                                                 | Result                                                                            |
| ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| pnpm lint, pnpm typecheck, pnpm test                                                             | Passed. 357 Vitest cases plus 6 CMS boot tests                                    |
| API Vitest with TEST_DATABASE_URL, TEST_BACKUP_TCP=1, PG_BIN on PostgreSQL 17.12, --maxWorkers=3 | 40 files, 297 passed including 38 also in the workspace suite                     |
| node --test infra/directus/extensions/ka-publish/src/\*.test.js                                  | 75 passed                                                                         |
| apps/mobile npx tsc --noEmit and npx vitest run                                                  | 25 files, 129 passed                                                              |
| Expo offline export --platform all                                                               | Android and iOS Hermes bundles and web preview exported. No binary built          |
| Config coverage and DB bundle CLI via node --import tsx                                          | 276 keys, 24 groups, 261 statically read, 15 existing known gaps. Bundle current  |
| Database verifier on temporary PostgreSQL 16                                                     | 35 checks passed                                                                  |
| PostgreSQL 17.12 backup drill, generated fixtures and disposable RSA key                         | 107 tables, counts and digests equal, decrypted dump SHA-256 matched, no warnings |
| pnpm deploy:check, pnpm runtime:smoke                                                            | Dry runs passed. Local invite, CMS, API and realtime smoke passed                 |
| pnpm audit and separate mobile npm audit                                                         | Workspace clean. Mobile 6 moderate, see [dependency review](DEPENDENCY_REVIEW.md) |

An initial restore test used a missing PostgreSQL client path and timed out. The corrected run used the actual PG_BIN. The regression test now requires a prompt rejection when psql is absent. No remote backup, recovery or delivery is implied.

## §5 DB query optimization, earlier measurement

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
