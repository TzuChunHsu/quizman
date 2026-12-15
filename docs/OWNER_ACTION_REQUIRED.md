# Owner Action Required (QuizMan V5 Rollout)

All code, migrations, tests, benchmarks, and documentation feasible without production credentials have been completed and verified locally. The following actions require the Project Owner's credentials, cloud console access, or physical devices:

## 1. Push Local `main` Commit to GitHub (If Not Auto-Pushed)
The automated sandbox does not hold GitHub push credentials. Pull/apply the delivered commit or patch and push to `origin/main`, then verify GitHub Actions CI and Cloudflare Workers Builds deployments (`quizman-api`, `quizman-realtime`, `quizman-invite`, `quizman-cms`).

## 2. Database Migration (`0040_v5_upgrade.sql`)
1. Take a verified encrypted backup of staging and production Supabase databases.
2. Apply migrations through `supabase/migrations/0040_v5_upgrade.sql` on staging first via `pnpm db:migrate` and run `pnpm test:db`.
3. Only after staging passes, apply to production during a low-traffic window.

## 3. Private R2 Bucket for Category Survival Banks (A10)
1. Create a private Cloudflare R2 bucket (e.g., `quizman-private-banks`) with public access disabled.
2. Bind it to `quizman-api` in `wrangler.toml` / Cloudflare Dashboard.
3. Upload human-reviewed published category banks to `category-banks/v<version>/<categoryId>.json` alongside their SHA-256 hashes in Supabase/Directus.

## 4. Directus CMS Configuration & Art Sign-Off (B03, A09)
1. Approve final art assets and set CMS prices (coins/gems) for the 12 `DRAFT` launch home themes before switching `publishStatus` to `PUBLISHED`.
2. Review any future `NEEDS_REVIEW` community candidate answers in Directus before publishing a new bank version.

## 5. Backup & Restore Drill Before Enabling Retention (F08)
1. Verify your Supabase plan tier (Free plan has no automatic backups/PITR; Pro $25/mo or verified R2 backup runner is required).
2. Execute a full restore drill in an isolated staging database before toggling `flags.retentionV3` or `flags.retentionV5` to `true`.

## 6. Physical Device QA (iOS & Android)
Verify keyboard avoidance, IME commit behavior, dark mode, Reduced Motion, and ThemeAssetCache Wi-Fi download prompts on physical iOS and Android devices before rolling out `flags.csConsensus` and `flags.dynamicHomeThemes`.
