# QuizMan V5 Implementation Tracker

## Development scope

Owner decision, 2026-12-15: QuizMan is still in development. Remove unused or superseded V5 abstractions instead of maintaining legacy compatibility for undeployed designs. Keep migrations already applied to the hosted database intact; regenerate the development migration and bundle when its schema changes. Recreate disposable local development databases if they already applied a superseded development migration. Do not introduce unapproved features, extra services or duplicate data sources.

One Traditional Chinese game serves Taiwan, Hong Kong and Macau. Storefront location does not determine game content, matchmaking or ranking. The existing canonical answer and reviewed aliases support different languages and regional terminology.

## Current work

- A01–A06: Category Survival room creation, custom categories, consensus voting and answer wall are connected across mobile, API and Durable Objects; physical-device acceptance remains a release gate.
- A07–A10: Candidate receipts, distinct-account evidence and atomic PostgreSQL persistence are wired to the room's durable outbox. The approved private R2 resolver is shared by listing, match pinning and candidate replay. Staging still requires approved objects and binding. Completed rooms store participant-only results for seven days after migration 0041.
- A11: Optional Coop, Word Chain and Topic Vote implementations are deferred, not launch prerequisites. Use configurable turn duration for ordinary speed variations.
- B01–B06: Home themes and bundles use the existing economy. No second permanent ownership system. Only two default themes are approved; the twelve other manifests remain DRAFT. Approved versioned color manifests now drive the existing homepage, catalog, preview, purchase and equipment flow. Versioned previews and quotes cannot silently switch to a different asset at the same price. Selection, ownership and reset use the existing equipment row; reset needs migration 0046. Asset-based backgrounds and animations remain unpublished.
- C01–C03: Manifest and asset integrity checks remain; do not build additional per-theme UI or a separate store.
- D01–D07: Stable exposure IDs and compressed segments are retained. Classic and Topic record exposures in the opening transaction. Friend rooms and Ranked merge actual opened counts at signed settlement, discard unopened reservations, and compact aged exposure rows transactionally. PostgreSQL tests exercise each path. Optional v2 limits the initial candidate payload and falls back to exact selection before relaxing quotas; v1 remains the default until load acceptance.
- E01–E07: Timed loading and safe retry are wired to the solo-run read; native purchases recover a known receipt across app restarts without starting another transaction. Device acceptance remains required.
- F01–F08: The development schema has seven essential V5 tables; duplicate market, collection, entitlement and speculative player aggregate tables are removed. Existing analytics remain authoritative.
- G01–G08: React Query owns server-state caching. HTTP helpers provide ETag, timeout, cancellation and Retry-After; no independent private or SWR cache.
- H01–H03: Separate market pools and localized variants are removed. Multilingual alias and duplicate-answer regression tests cover the shared design.

All V5 flags remain OFF by default. Hosted rollout requires the matching migration, backup/restore verification, completed runtime checks and owner approval. CI evidence must be tied to the actual commit, not historical test counts.

## Isolated flag acceptance

The signed release round-trip in `services/api/test/v5-feature-flags.db.test.ts` tests all ten flags independently
against PostgreSQL. It also verifies that stored releases without those flags load them as OFF. That test does not
enable hosted flags or replace feature-specific runtime checks.

| Flag                                | Exercised behavior                                                                                                                                                                 | Next gate                                                                       |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `csConsensus`, `csCustomCategories` | API room creation, realtime voting, answer state and reconnect tests                                                                                                               | Physical-device composition, background and reconnect acceptance                |
| `csCommunityCollection`             | Disabled service rejects delivery; enabled ingestion validates pinned answers, deduplicates receipts, survives retries and keeps review evidence                                   | Approved private-bank artifacts and mixed-version staging delivery              |
| `csCoopMode`, `csWordChainMode`     | Internal room selects only the enabled sub-mode, uses the correct state message and accepts a valid turn; public room creation rejects both modes                                  | Deferred; not launch requirements                                               |
| `longTermExposure`                  | Solo open and signed multiplayer settlement update bitmaps; unopened questions and deleted identities do not count                                                                 | Mixed-version staging and representative query/load profile                     |
| `dynamicHomeThemes`                 | Version-aware catalog, preview and purchase binding, replay, ownership, selection, release rollback and reset on isolated PostgreSQL; mobile palette and catalog cache regressions | Native rendering and cold-start witness on both platforms                       |
| `cosmeticCollections`               | Partial bundle pricing and grants reuse the existing entitlement and wallet transactions                                                                                           | No independent collection reward system; approve published cosmetics separately |
| `dynamicLoadingThemes`              | Version-compatible response only; enabling the bit does not turn on paid assets or create public inventory                                                                         | Paid loading themes are out of scope; existing local loading UI stays in use    |
| `retentionV5`                       | Opt-in guard verified; lifecycle measures receipt backlog without deleting deduplication evidence; 0045 is synthetic only                                                          | No cutover until mixed-version replay, recovery and cleanup gates pass          |
