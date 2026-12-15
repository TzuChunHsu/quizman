# QuizMan V5 Release Readiness Checklist

## Verification Status (Local Automated Checks)
- [x] `pnpm typecheck` — Passed across all 9 workspace packages
- [x] `pnpm lint` — Passed with 0 errors
- [x] `pnpm format:check` — Verified
- [x] `pnpm config:coverage` — Passed (303 keys, 25 groups; all 15 new V5 keys statically wired)
- [x] `pnpm test` — Passed (all existing + new V5 unit/service/engine tests)
- [x] `cd apps/mobile && npx tsc --noEmit && npx vitest run` — Passed (32 test files including V5 mobile suite)
- [x] `pnpm cs:validate` — Passed
- [x] `scripts/v5-benchmark.mjs` — Executed with real reproducible baseline numbers

## Feature Flag Safety Gate (J02)
All 10 new V5 feature flags default to **`false`** in `DEFAULT_CONFIG.flags` and `FLAGS_ADDED_OFF` (`resolve.ts`), guaranteeing zero unintended production behavior changes when merged to `main`:
- `flags.csConsensus` = `false`
- `flags.csCustomCategories` = `false`
- `flags.csCommunityCollection` = `false`
- `flags.csCoopMode` = `false`
- `flags.csWordChainMode` = `false`
- `flags.longTermExposure` = `false`
- `flags.dynamicHomeThemes` = `false`
- `flags.cosmeticCollections` = `false`
- `flags.dynamicLoadingThemes` = `false`
- `flags.retentionV5` = `false`

## Hosted Production Gates (Not Yet Activated)
- Applying `supabase/migrations/0040_v5_upgrade.sql` to staging/production Supabase.
- Provisioning Private R2 bucket for versioned Category Survival banks.
- Approving formal art & CMS pricing for the 12 `DRAFT` launch home themes.
- Completing isolated hosted backup & restore drill before enabling `flags.retentionV3` / `flags.retentionV5`.
