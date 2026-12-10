# ADR 0006 — Elo update

Status: proposed · Date: 2026-12-10 · Plan refs: §03.1, T05-03

## Decision

Initial 1000, K = 32. One integer delta is computed from player A's perspective (round half away from zero) and
applied as +delta / −delta; each side is then clamped at the floor (0). Both rows are updated in one transaction keyed
by `match_id`, and the match is bound to the season active at match start. Fixture: 1000 vs 1000 win → 1016 / 984.

## Consequences

Rating is conserved except at the floor. Soft reset: `new = initial + round((old − initial) × 0.75)`.
