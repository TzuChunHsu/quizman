# Owner Action Required (QuizMan V5)

The project remains in development; the current commit and CI determine implementation and verification status. The items below require project owner credentials, cloud dashboards, or physical devices.

## 1. Verify the Release Revision

The V5 code is already present on GitHub `main`. Verify that all required checks pass on the exact release commit and that the previous Worker versions remain available for rollback. Passing CI is not evidence that the running Workers or hosted database are on that revision.

## 2. Verify the Hosted Migration and Recovery Gates

- Check the hosted migration ledger and compare it with the checked-in migration bundle. Do not assume staging and production are at the same revision.
- Verify paired backups and an isolated restore before applying the approved migrations in staging. Follow [Disaster Recovery](DISASTER_RECOVERY.md) and [Production Promotion](PRODUCTION_PROMOTION.md).
- Migration 0040 defines the seven V5 development tables; 0041 adds the seven-day Category Survival results table. Migration 0042 adds an empty optional ordinal index; a catalog is built only for a verified release by an operator after staging capacity review. Confirm the staged migration and Worker compatibility before scheduling any separately approved production migration. Keep all unverified feature flags disabled.

## 3. Private R2 Category Bank & Worker Secrets

- Follow [Private Category Banks](PRIVATE_CATEGORY_BANKS.md) to export reviewed banks and configure the dedicated private API binding and manifest digest in staging. Do not point that binding at the public/signed media bucket.
- Verify the existing Worker bindings and the category listing, pinning and old-version candidate replay in staging before enabling the associated flags.

## 4. Physical Device & Store Verification

- Build and test the Expo 58 development client on physical iOS and Android devices (Traditional Chinese and applicable multilingual answer keyboards, IME composition in Category Survival V2, background/foreground reconnect, and `ThemeAssetCache` cold restart).
- Commission and approve final artwork for the 12 `DRAFT` themes before flipping any theme from `DRAFT` to `PUBLISHED`.

## 5. Staged Flag Rollout

Keep all 10 V5 feature flags `false` during initial deployment, then enable one domain at a time in staging (`longTermExposure`, `csConsensus`, `dynamicHomeThemes`, etc.) while monitoring API latency, Durable Object alarm retries, and PostgreSQL storage.
