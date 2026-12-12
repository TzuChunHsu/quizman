# ADR 0022 — Solo question plans are kept only while they are needed (bounded lifecycle)

Status: accepted (Owner decision 2026-12-12; this implementation awaits Owner review) · Date: 2026-12-12 · Tasks:
DBL-01, DBL-02 · Docs: [DATABASE_INVENTORY.md](../DATABASE_INVENTORY.md),
[DATA_RETENTION_POLICY.md](../DATA_RETENTION_POLICY.md)

## Context

Every solo run writes its whole question plan (`game.solo_question_plan`, one row per planned question) when it
starts. Until now those rows were kept forever. In the capacity model they were the largest permanent item, more than
half of what each answered question leaves behind (`CAPACITY_AND_COST_MODEL.md` §1). Each row also copied
`question_id`, `fact_family_id`, `difficulty` and `category`, which the immutable content tables already hold, and a
per-question `nonce` that nothing reads.

The Owner decision of 2026-12-12 (data minimisation, single source of truth, bounded growth) says the full plan is
kept only while a run is in progress, while the player can reconnect, until settlement and the analytics projection
are done, for at most 7 days after settlement for ordinary debugging and support, and while a specific dispute or
security case is open. After that it is deleted, not archived to R2. Old questions must never be re-judged from data
that can change when content is updated.

## What reads a plan

Found by reading every reference (`tools/db-inventory/catalog.py` lists them):

- `services/solo.ts`: opening, reconnecting to, answering and timing out a question; the classic mode's previous
  question; the end-of-run reconcile, which reads `deadline_at`.
- `services/analytics.ts`: the topic-run projection (`synthetic` flag, per-question facts) and its daily reconcile.
- Nothing else: no CMS collection, no Directus projection, no scheduled job, no export and no dynamic SQL names it.
  `solo_answers` referenced it with a foreign key on `(run_id, question_index)`, which would block any delete.

Results, history, stats, personal bests, awards and rewards are in `solo_runs`, `solo_answers`, `player_stats`,
`personal_bests`, `player_awards`, `topic_progress`, `topic_rewards`, the ledgers and `analytics.*`. None of them is
derived from a plan after settlement.

## Decision

1. **Migration 0029** (forward only; no existing migration changed):
   - `solo_answers` references `solo_runs(run_id)` instead of the plan row, so a plan can go while its answers stay.
     The old key guaranteed an answer had a plan row; the code already writes answers only for an open plan row in
     the same transaction, so nothing is lost.
   - `question_id`, `difficulty` and `category` become nullable on the plan.
   - `ops.data_holds`: a hold on one run or on every run of one user, with a reason and a case reference. Holds are
     added and released by the Owner in the SQL editor; the API role can only read them (RLS, no write grant, checked
     in `supabase/checks/security_validation.sql`).
   - An index on `game.reports(context_id)` for the hold check.
2. **Rows written from 0029 on** leave `question_id`, `difficulty`, `category` and `nonce` null. Every read takes
   them from `content.answer_variants` and `content.question_versions` by `variant_id`; those tables forbid UPDATE and
   DELETE (0009), so the values cannot change. `fact_family_id` is still written because the
   `UNIQUE (run_id, fact_family_id)` key that stops a fact family repeating within a run needs it. `option_order`,
   `limit_ms`, `opened_at` and `deadline_at` are per-run state; `fallback_reason` is mostly null and helps the 7-day
   debug window. The code checks for 0029 with `to_regclass('ops.data_holds')` and writes the old full rows until it
   is applied, so deploying the Worker before pasting the migration is safe.
3. **`purgeSoloPlans`** (`services/api/src/jobs/plan-lifecycle.ts`), a step of the per-minute scheduler. It walks
   the distinct run ids of the plan table from a cursor in `ops.job_cursors` (1,000 runs a page, at most 10 pages,
   6 seconds, one lap per call) and deletes a run's plan only when all of these hold:
   - the run is CANCELLED, or FINISHED with `settled_at` set, and that happened more than 7 days ago;
   - no active hold names the run or its user;
   - no OPEN or TRIAGED report from the last 90 days names the run, and no support request from that user in the
     last 90 days lists it;
   - a TOPIC run already has its `analytics.topic_runs` row.
     Deletes run in statements of at most 5,000 rows. Without 0029 the step does nothing.
4. **Analytics**: the `synthetic` flag of a projected run can no longer flip back once its plan is gone, and the
   daily reconcile only rebuilds runs that are missing, so per-question facts survive the purge.

## Consequences

- Plan rows stop growing with total play: the table holds the runs in progress plus about 7 days of ended runs.
  Locally (load-test data, 23,080 rows) one purge pass removed every eligible row and left only unfinished runs.
- History, stats, the run result, answers and analytics facts are identical before and after a purge (tests below).
- After the purge, `solo_answers` rows keep `run_id` and `question_index` but no link to the question version. The
  question-level history that matters is in `analytics.topic_answers`. The Owner then decided (below) that
  `solo_answers` follows the same lifecycle.
- Debugging a run older than 7 days needs a hold placed in time. That is the Owner's stated trade-off.

## Evidence

- `services/api/test/plan-lifecycle.db.test.ts` (9 tests): which runs are purged and kept; holds, reports and
  support requests; paging, wrap-around and one lap per call; the API role cannot write holds; a real topic run
  played through the API has identical history, stats, result, answers and facts after the purge, the scheduler step
  runs, a reconcile repair keeps the facts; an archived batch restores; new rows are slim and reconnecting returns the
  same question; the code runs unchanged before 0029.
- `pnpm --filter @ka/api bench:plans` on a local copy of the load-test database: bytes and WAL per row for both
  layouts and one purge pass (numbers in `DATA_RETENTION_POLICY.md`). These are local measurements, not production.

## Alternatives considered

- Archive plans to R2 (like `solo_answers`): rejected by the Owner decision; the archive would itself grow forever.
- Keep the plan and drop only the copied columns: removes about a fifth of each row but not the unbounded growth.
- Partition the plan table by day and drop partitions: needs a new primary key and the foreign key change anyway,
  and holds cannot keep single runs; batched deletes are enough at the volumes in the capacity model.

## Update 2026-12-12: the same lifecycle for answers, and no archive (migration 0030)

The Owner cancelled the 180-day R2 answer archive approved on 2026-12-11: data with no lasting value is deleted once
its purpose is done, not moved to R2. From 0030, `jobs/lifecycle.ts` `purgeSoloRuns` (which replaces
`plan-lifecycle.ts`) deletes a run's plan and its `solo_answers` in one transaction, under the same conditions as
above, with three changes:

- an open report or support request protects the run for as long as it is open, not only for 90 days;
- reports, support requests and holds take the cleanup lock in shared mode (0030 triggers), and the purge re-checks
  every condition while holding it exclusively, so a dispute filed while the purge decides is always seen;
- an ended classic run also drops the in-play keys of its engine state (`segment`, `levelMultTenths`,
  `pendingLevelClear`); its history, stats and personal bests read none of them.

Typed answer text is cleared after at most 7 days (was 30). The archive job, its writer and restore code and its
configuration were removed; `ops.archive_batches` stays as the read-only record of any batches already written, and
`OWNER_SETUP_REQUIRED.md` has the cleanup plan for that R2 prefix. Tests: `services/api/test/lifecycle.db.test.ts`.
