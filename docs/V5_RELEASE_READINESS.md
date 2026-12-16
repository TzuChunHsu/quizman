# QuizMan V5 Release Readiness

## Launch Market Scope

- One Traditional Chinese gameplay pool, shared matchmaking and shared rankings for distribution in Taiwan, Hong Kong and Macau.
- The previous `TW_LOCAL`/`HK_LOCAL`/`MO_LOCAL`/`ZH_COMMON` split was superseded. The `TW` value in the release schema
  is a content identity, not a player location or storefront restriction. Localized terms are handled with canonical
  answers and reviewed aliases. See [the implementation tracker](V5_IMPLEMENTATION_TRACKER.md).
- No English or `GLOBAL` gameplay pool is enabled.

## Feature Flag Posture (All 10 V5 Flags Default OFF)

All V5 flags in `packages/shared/src/config/schema.ts` default to `false` until explicitly enabled via staged rollout:

1. `flags.csConsensus` = `false`
2. `flags.csCustomCategories` = `false`
3. `flags.csCommunityCollection` = `false`
4. `flags.csCoopMode` = `false`
5. `flags.csWordChainMode` = `false`
6. `flags.longTermExposure` = `false`
7. `flags.dynamicHomeThemes` = `false`
8. `flags.cosmeticCollections` = `false`
9. `flags.dynamicLoadingThemes` = `false`
10. `flags.retentionV5` = `false`

## Theme & Art Integrity

- The repository ships only `classic-light` and `minimal-dark` as built-in `PUBLISHED` themes. All 12 planned themes remain `DRAFT` and are excluded from `GET /v1/catalog/themes`.
- Approved art manifest hashes verified: `tools/question-bank/src/art-integrity.test.ts` (`197/197` passed) and `python3 tools/art/shop_seed.py --check` passed.

## Gated Operations (Not Run by PR CI)

- Verify the target Game database and its ledger before planning rollout. From verified floor `0040`, the draft adds
  forward migrations `0041` (participant-only survival history), `0042` (opt-in selection catalog),
  `0043` (lock-bounded exposure index removal), `0044` (private realtime account-deletion outbox), and
  `0046` (API-only equipment reset permission). Use the
  checked-in migration bundle and do not activate optional selection or retention features during migration validation.
- The prepared receipt-shadow SQL `0045` is a synthetic fixture outside the deployment bundle. It is not an
  approval to copy or delete hosted receipts. Game and CMS backup and restore evidence must be verified separately.
- CMS schema and its access-policy ledger are independent. Confirm the canonical collections, theme manifest
  field, and ordered CMS access policy through `0004` on the authorized target before enabling publishing or sync.
- A green PR does not apply migrations or prove a deployment. The checked-in closed-test Worker configuration uses
  the deploy guard's direct deployment path, so do not merge into the configured production branch while
  Workers Builds is enabled unless activation is explicitly authorized. Keep hosted verification and real-device
  acceptance separate from CI.

## Historical Verification Matrix (Executed 2026-12-15)

| Gate                          | Command                                                                                   | Result                                                 |
| ----------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Prettier formatting           | `pnpm format:check`                                                                       | **PASS** (0 violations; resolves CI run `49578316274`) |
| ESLint                        | `pnpm lint`                                                                               | **PASS** (0 errors, 0 warnings)                        |
| TypeScript (workspace)        | `pnpm typecheck`                                                                          | **PASS** (9/9 packages)                                |
| Build (packages)              | `pnpm build`                                                                              | **PASS**                                               |
| Workspace unit tests          | `pnpm test`                                                                               | **PASS** (`660/660` tests across 9 packages)           |
| PostgreSQL integration tests  | `pnpm test:db` (PG 15.20, incl. `backup-restore` with `PG_BIN`)                           | **PASS** (`52/52` files, `361/361` tests)              |
| Mobile TypeScript & tests     | `cd apps/mobile && npx tsc --noEmit && npx vitest run`                                    | **PASS** (`32/32` files, `228/228` tests)              |
| Migration bundle              | `pnpm --filter @ka/db run bundle:check`                                                   | **PASS** (`0040_v5_upgrade.sql` synced)                |
| Config coverage               | `pnpm config:coverage`                                                                    | **PASS** (303 keys, 25 groups)                         |
| Question & Category banks     | `pnpm qb:validate`, `pnpm qb:drafts`, `pnpm cs:validate`, `pnpm cs:bundle --check`        | **PASS** (40 categories, 2,974 answers)                |
| Directus hooks                | `node --test infra/directus/extensions/ka-publish/src/*.test.js`                          | **PASS** (`80/80` tests)                               |
| Cloudflare Workers dry-run    | `pnpm deploy:check`                                                                       | **PASS** (all 5 Workers)                               |
| Runtime smoke                 | `pnpm runtime:smoke` (migrated `ka_smoke` DB)                                             | **PASS** (all 4 Workers)                               |
| Capacity / Art / SBOM scripts | `model_q4.py --check`, `model_v4.py --check`, `shop_seed.py --check`, `sbom.py --summary` | **PASS**                                               |

## Status Summary

- **Integrated in draft #52**: Theme quote, purchase, ownership, selection and reset have isolated coverage, as do the existing retention and category-bank paths. Rank fairness under the current canonical 600 ms scenario, physical-device checks, and authorized staging integrations are separate release gates. Topic voting remains deferred.
- **Tested**: Historical V5 test results above do not certify a later commit. Check the latest complete GitHub Actions run and physical-device acceptance separately.
- **Pushed**: V5 acceptance commit is present on GitHub main. Deployment and full runtime acceptance are separate gates.
- **Awaiting Owner Action**: See `docs/OWNER_ACTION_REQUIRED.md`.
