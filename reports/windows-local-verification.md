# Quizman Windows integration evidence

Verified on 2026-12-10 in the isolated Windows checkout. Relevant task IDs are T01-01/02/03/04/06/07/08, T02A-03/04, T02B-01, T03-02/03/04, T04-03/04/05, T05-01, and T08-01/02. These are local results for Owner review.

## Live checks

| Command or check | Observed result |
| --- | --- |
| `scripts/setup-dev.ps1` and `scripts/start-dev.ps1 -Mobile` | Node 22.18.0, pnpm 10.34.9, npm 10.9.3, Docker 28.1.1 and Compose 2.36.0 verified. Game DB and the separate CMS DB started. All seven migrations applied and a second run reported `up to date`. The active synthetic fixture returned 360 eligible questions in each mode and matched App version 0.1.0. |
| `scripts/check-health.ps1 -Mobile` | Game and CMS PostgreSQL accepted connections. API config, development Auth, Worker, Directus ping and Metro all returned HTTP 200. |
| `scripts/stop-dev.ps1` and `scripts/start-dev.ps1 -Mobile -LanAddress <PC IPv4>` | Stop left the original checkout's API returning HTTP 200. Restart kept existing migrated data. Windows' LAN address returned HTTP 200 on the API, Worker and Metro ports. Android emulator verification used ADB reverse. |
| `scripts/start-dev.ps1 -VerifyPublish` | Directus 12.7.0 administrator login and 18 collections verified. The role list returned `Administrator`. Six publication assertions passed: missing approval refused, self-approval ignored, independent approval published, active release switched, replay detected, and prior fixture restored. `cms-e2e-1796888140013` was present in game PostgreSQL with 3 variant rows after the check. |
| Supabase JS password session | Two development users signed in. The installed client also exercised user lookup, refresh rotation, logout and rejection of a refresh token after logout. Game JWT signature and claims use the existing verifier. |
| `npm run android -- --device emulator-5554 --no-bundler` from `apps/mobile` | `BUILD SUCCESSFUL in 2m 46s`, 484 actionable tasks. x86_64 debug APK installed on `QuizMan_Pixel_8`. Explicit localhost deep link via ADB reverse opened `com.example.knowledgearena/.MainActivity`. The emulator signed in with a dev player and rendered the loaded profile, wallet, and play-credit balance. |
| `node scripts/smoke-game.mjs` | Authenticated classic multiple-choice completed 15 questions with score 868 and spent one credit. An earlier run on the same sandbox awarded and persisted 150 coins, and the subsequent run enforced the daily cap. Topic text entry spent one credit, answered 10 correctly, earned 3 stars and persisted 40 coins. The two-socket text-entry friend room saved 11,500 / 10,400 and 10 coins each in the first match, then exercised the rematch reward cap. It verified PASS/resume and reveal boundaries. |
| `node scripts/smoke-game.mjs --multiplayer-only` | Exit 0. Matchmaking completed separately in both ranked answer modes. Multiple-choice scores were 17,200 / 0 and text-entry scores were 11,500 / 0. Each match saved 60 / 20 coins and +16 / −16 Elo. |

## Automated checks

The workspace commands below ran with the pinned pnpm version. The database suite used an isolated verification cluster.

| Check | Result |
| --- | --- |
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | Exit 0. |
| `pnpm test` | 116 passed across engine (69), shared (11), API (9), realtime (15), question bank (9), and invite web (3). |
| `pnpm test:db` | 36 passed in six files, including API unit tests, on a separate PostgreSQL instance. The history regression returned 500 before its SQL correction and passed afterward. |
| `pnpm config:coverage` | Exit 0, `234 keys, 23 groups`, `configuration coverage 100%`. This checks the registry/group and referenced test files. Per-key behavior and field UX require their own tests. |
| `pnpm qb:validate tools/question-bank/samples/sample-questions.json` | Exit 0, `10 parsed, 0 errors, 10 warnings`. The warnings are human fact-check gates. |
| `pnpm qb:import-csv tools/question-bank/samples/sample-questions.csv .local-dev/imported-drafts.json` | Exit 0. Two parsed drafts, zero errors and two human-review warnings. |
| `node --test infra/directus/extensions/ka-publish/src/manifest.test.js` | 4 passed. |
| `npm run typecheck` and `npm test` in `apps/mobile` | Exit 0, 11 mobile tests passed. |
| `npm ci --no-audit --no-fund` against the mobile lockfile | Exit 0, `added 615 packages in 48s` in a fresh verification directory. |
| PowerShell parser | All development scripts parsed with zero errors. |
| `pnpm simulate --matches 20000 --seed 20261209` | Reproduced the checked-in results. At 600 ms one-way RTT, the model gaps were 5.39 pp for choice and 5.20 pp for text against a 5.00 pp gate. |
| OSV-Scanner v2.7.1, both lockfiles | Exit 0 after the two preexisting, documented build-tool advisory filters. The final lockfiles resolved 314 pnpm and 597 npm packages. |
| OSV-Scanner v2.7.1, existing images | Exit 1 for PostgreSQL 16.6 Alpine with 215 findings (9 Critical, 46 High). Exit 1 for Directus 12.7.0 with 13 findings (10 High). The evaluated GoTrue v2.199.0 image also exited 1 with 24 findings (1 Critical, 12 High). It was excluded in favor of local Node password sessions. |
| `npx expo install --check` | Exit 1. Expo recommends `@types/react ~19.3.0` and `typescript ~6.0.3`. The pinned dev toolchain typechecks, tests and built the native APK above. |

## Release gates

- Physical Android, iPhone, EAS signing, hosted OAuth and IAP sandbox tests require devices or accounts. Mark them pending until observed.
- The Directus test exercised a second administrator as the independent approver. Named staff roles, positive and negative permissions tests, and a licence decision remain open. See [ADR 0013](../docs/adr/0013-v15-local-verification-owner-gates.md).
- Existing container findings need patched, pinned baselines and new scans before staging. Synthetic questions and scores are local fixtures. Verify licensed content, real-network fairness, recovery and load with approved environments.
- Ranking eligibility, friend-room scoring and pressure trial changes from the handoff require separate Owner sign-off. The original checkout retains those edits.
