# ADR 0002 — Release pool gate

Status: proposed · Date: 2026-12-10 · Plan refs: §06.3, T02A-05, T02A-09

## Decision

A release is never rejected as a whole because one topic is thin. At publish time each topic × answer mode is checked
against `pool.minPerTier × pool.factor`; under **enforce** a failing mode is not opened (and a topic with no open mode
is skipped). Ranked queues stay closed while `rankedReady[mode].ok` is false (unique eligible questions <
`ranked.minUniquePerMode`, or a weighted category or difficulty has fewer fact families than one match may ask of
it; added 2026-12-11 for KI-REV-07). Under **warn** the modes stay open and the report lists the shortfall.

`staging` and `production` force `enforce` (`services/api/src/env.ts`, `routes/internal.ts`); `warn` is only
reachable in local dev with synthetic content.

## Consequences

Partial content cannot block a hotfix release; players never see a mode that cannot draw a full run.
