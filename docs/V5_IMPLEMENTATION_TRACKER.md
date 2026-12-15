# QuizMan V5 Implementation Tracker

## Development scope

Owner decision, 2026-12-15: QuizMan is still in development. Remove unused or superseded V5 abstractions instead of maintaining legacy compatibility for undeployed designs. Keep migrations already applied to the hosted database intact; regenerate the development migration and bundle when its schema changes. Recreate disposable local development databases if they already applied a superseded development migration. Do not introduce unapproved features, extra services or duplicate data sources.

One Traditional Chinese game serves Taiwan, Hong Kong and Macau. Storefront location does not determine game content, matchmaking or ranking. The existing canonical answer and reviewed aliases support different languages and regional terminology.

## Current work

- A01–A06: Category Survival engine, voting and answer wall exist; runtime room creation and end-to-end device tests remain release gates.
- A07–A10: Candidate receipts, distinct-account evidence and atomic PostgreSQL persistence exist. Private R2 publication and durable outbox recovery still require integration.
- A11: Optional Coop, Word Chain and Topic Vote implementations are deferred, not launch prerequisites. Use configurable turn duration for ordinary speed variations.
- B01–B06: Home themes and bundles use the existing economy. No second permanent ownership system. Only two default themes are approved; the twelve other manifests remain DRAFT. Actual homepage and catalog acceptance remain pending.
- C01–C03: Manifest and asset integrity checks remain; do not build additional per-theme UI or a separate store.
- D01–D07: Stable exposure IDs and compressed segments are retained. Selection reads history; complete reveal-time coverage and retention acceptance remain necessary.
- E01–E07: Loading and recovery foundations remain, but actual screen integration requires acceptance.
- F01–F08: The development schema has seven essential V5 tables; duplicate market, collection, entitlement and speculative player aggregate tables are removed. Existing analytics remain authoritative.
- G01–G08: React Query owns server-state caching. HTTP helpers provide ETag, timeout, cancellation and Retry-After; no independent private or SWR cache.
- H01–H03: Separate market pools and localized variants are removed. Multilingual alias and duplicate-answer regression tests cover the shared design.

All V5 flags remain OFF by default. Hosted rollout requires the matching migration, backup/restore verification, completed runtime checks and owner approval. CI evidence must be tied to the actual commit, not historical test counts.
