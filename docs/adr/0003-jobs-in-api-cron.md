# ADR 0003 — Scheduled jobs in the API Worker cron

Status: proposed · Date: 2026-12-10

## Decision

Reservation/room expiry, ephemeral pruning, season rollover, account-deletion processing and run sweeping run in the
API Worker's `scheduled` handler (`services/api/src/jobs/tasks.ts`), not a separate `services/jobs` package.
Each task is idempotent and bounded per invocation.

## Consequences

One deployable and one set of DB grants. If job runtime grows beyond the cron CPU budget, split into a Queue consumer
(new ADR).
