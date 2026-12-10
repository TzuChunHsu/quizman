# ADR 0010 — Dependency baseline

Status: proposed · Date: 2026-12-10 · Plan refs: §15

## Decision

Exact versions, pnpm frozen lockfile (mobile: npm lockfile), Actions pinned by commit SHA, Docker images pinned by
digest. Upgrades stay within the current major unless a security fix exists only in a new major
(`@hono/node-server` 1 → 2, dev server only). Weekly Dependabot PRs; never auto-merged or auto-deployed.
Details and scan results: `docs/DEPENDENCY_REVIEW.md`.
