# Owner Action Required (QuizMan V5)

The project remains in development; the current commit and CI determine implementation and verification status. The items below require project owner credentials, cloud dashboards, or physical devices.

## 1. Verify the Release Revision

The V5 code is already present on GitHub `main`. Verify that all required checks pass on the exact release commit and that the previous Worker versions remain available for rollback. Passing CI is not evidence that the running Workers or hosted database are on that revision.

## 2. Verify the Hosted Migration and Recovery Gates

- Check the hosted migration ledger and compare it with the checked-in migration bundle. Do not assume staging and production are at the same revision.
- Verify paired backups and an isolated restore before applying the approved migrations in staging. Follow [Disaster Recovery](DISASTER_RECOVERY.md) and [Production Promotion](PRODUCTION_PROMOTION.md).
- The V5 development migration defines seven tables. Confirm the staged migration and Worker compatibility before scheduling any separately approved production migration. Keep all unverified feature flags disabled.

## 3. Private R2 Category Bank & Worker Secrets

- Upload the encrypted/private Category Bank JSON bundle (`pnpm cs:bundle`) to the Private R2 bucket and record its 64-character hex SHA-256 checksum.
- Verify Cloudflare Worker bindings (`MEDIA_BUCKET`, `HYPERDRIVE`, `API`, `ROOMS`, `MATCHMAKER`) in staging before enabling any V5 flag.

## 4. Physical Device & Store Verification

- Build and test the Expo 58 development client on physical iOS and Android devices (Traditional Chinese and applicable multilingual answer keyboards, IME composition in Category Survival V2, background/foreground reconnect, and `ThemeAssetCache` cold restart).
- Commission and approve final artwork for the 12 `DRAFT` themes before flipping any theme from `DRAFT` to `PUBLISHED`.

## 5. Staged Flag Rollout

Keep all 10 V5 feature flags `false` during initial deployment, then enable one domain at a time in staging (`longTermExposure`, `csConsensus`, `dynamicHomeThemes`, etc.) while monitoring API latency, Durable Object alarm retries, and PostgreSQL storage.
