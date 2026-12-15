# Owner Action Required (QuizMan V5)

The project remains in development; the current commit and CI determine implementation and verification status. The items below require project owner credentials, cloud dashboards, or physical devices.

## 1. Push Verified V5 Commits to GitHub `main`

The sandbox environment blocks outbound `git push` and has no GitHub credentials. Import the provided bundle (`quizman-v5-acceptance-sync.zip`) on a machine with push access:

```bash
unzip quizman-v5-acceptance-sync.zip
git fetch ./quizman-v5-acceptance.bundle main:v5-acceptance
git checkout main && git merge --ff-only v5-acceptance
git push origin main
```

Confirm that GitHub Actions `ci.yml` turns green on `main`.

## 2. Apply Database Migration `0040_v5_upgrade.sql`

- Staging & Production Supabase: run `pnpm db:migrate` (or paste the updated `supabase/bundle/apply_migrations.sql` into Supabase SQL Editor).
- All 12 new V5 tables live in existing schemas (`game`, `content`, `economy`) with `FORCE ROW LEVEL SECURITY` and `ka_api` policies.

## 3. Private R2 Category Bank & Worker Secrets

- Upload the encrypted/private Category Bank JSON bundle (`pnpm cs:bundle`) to the Private R2 bucket and record its 64-character hex SHA-256 checksum.
- Verify Cloudflare Worker bindings (`MEDIA_BUCKET`, `HYPERDRIVE`, `API`, `ROOMS`, `MATCHMAKER`) in staging before enabling any V5 flag.

## 4. Physical Device & Store Verification

- Build and test the Expo 58 development client on physical iOS and Android devices (Traditional Chinese and applicable multilingual answer keyboards, IME composition in Category Survival V2, background/foreground reconnect, and `ThemeAssetCache` cold restart).
- Commission and approve final artwork for the 12 `DRAFT` themes before flipping any theme from `DRAFT` to `PUBLISHED`.

## 5. Staged Flag Rollout

Keep all 10 V5 feature flags `false` during initial deployment, then enable one domain at a time in staging (`longTermExposure`, `csConsensus`, `dynamicHomeThemes`, etc.) while monitoring API latency, Durable Object alarm retries, and PostgreSQL storage.
