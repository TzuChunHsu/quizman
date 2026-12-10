# ADR 0007 — When a multiplayer question counts as "seen"

Status: proposed · Date: 2026-12-10 · Plan refs: §02.4, T02A-05

## Decision

`createMatchPlan` records exposures for every participant when the plan is created (idempotent per match id), not
when each question is revealed.

## Consequences

Slightly over-counts exposure for aborted matches, but a player who disconnects cannot re-queue to farm the same
questions, and the DO never needs a DB write per question.
