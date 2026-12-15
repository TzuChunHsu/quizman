# QuizMan V5 Release Readiness

## Launch Market Scope

- One Traditional Chinese gameplay pool, shared matchmaking and shared rankings for distribution in Taiwan, Hong Kong and Macau.
- Question pools: `TW_LOCAL`, `HK_LOCAL`, `MO_LOCAL`, and shared Traditional Chinese pool `ZH_COMMON`.
- Cross-region Ranked matches restrict selection to `ZH_COMMON` so players from one region are not disadvantaged by regional trivia.
- No English or `GLOBAL` player launch market is enabled.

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

- Only `classic-light` and `minimal-dark` are `PUBLISHED`. All 12 planned themes remain `DRAFT` and are excluded from `GET /v1/catalog/themes`.
- Approved art manifest hashes verified: `tools/question-bank/src/art-integrity.test.ts` (`197/197` passed) and `python3 tools/art/shop_seed.py --check` passed.

## Verification Matrix (Executed 2026-12-15)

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

- **Integrated**: V5 foundations and dependency maintenance; full runtime acceptance remains pending (theme purchases, matchmaking pool integration, topic voting, private R2 pinning, and loading UX).
- **Tested**: Historical V5 test results below do not certify a later commit. Check the latest complete GitHub Actions run and physical-device acceptance separately.
- **Pushed**: V5 acceptance commit is present on GitHub main. Deployment and full runtime acceptance are separate gates.
- **Awaiting Owner Action**: See `docs/OWNER_ACTION_REQUIRED.md`.
