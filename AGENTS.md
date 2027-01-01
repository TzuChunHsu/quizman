# Rules for humans and AI agents working in this repo

These are binding. If a task conflicts with them, stop and write an ADR (`docs/adr/`) instead of picking the
convenient option.

## Scope and process

- Work only on approved task IDs from `docs/TASKS.md`; one branch + PR per task group. Each PR lists the task IDs, the
  commands run and their real output, and what did not pass.
- A task is **done** only with code, passing tests or evidence, and Owner approval. Never mark a task done from a
  template or an untested claim.
- No new paid resources. Merging to `main` deploys production through Cloudflare Workers Builds; follow the
  merge policy below before every merge. Staging deploys are manual.
- Any change to money, ranking, permissions, entitlements or policy needs a separate Owner sign-off.
- New dependencies need a short ADR (purpose, alternatives, licence, maintenance) and a scan entry in
  `docs/DEPENDENCY_REVIEW.md`. Keep versions exact and keep the lockfiles.

## Merge policy (Owner decision 2026-12-12, permanent)

The Owner revoked the earlier no-merge rule. `main` is the single authoritative, up-to-date version of the project.

- Merge completed, verified increments into `main` without waiting for further approval, in small coherent steps.
  Do not leave finished work in draft PRs, feature branches or local environments.
- Merging `main` deploys `quizman-api`, `quizman-realtime`, `quizman-invite` and `quizman-cms` (Workers Builds, production
  branch `main`, non-production branch builds off). Before every merge:
  1. Run every command in "Commands before every PR" and record the real output in the PR.
  2. Prove the merged code runs against the schema production actually has (the oldest applied migration level; keep
     a test like `upgrade-paths.db.test.ts` for it). Code must detect missing tables or columns and keep the old
     behaviour until the migration is applied.
  3. Keep unfinished features, and features that need unconfigured accounts or unapplied migrations, behind flags that
     default to off.
  4. Check Workers Builds settings, environment variables and secrets referenced by the change, rollback readiness
     (the previous Worker version stays available in Cloudflare Deployments) and that Songla is unaffected.
- After merging, check GitHub CI on the merge commit and the deployment status, and report the merge SHA with the
  results actually seen.
- The merge authorization never covers: applying migrations or destructive operations to the production database,
  irreversible data deletion, activating retention cleanup before the backup, restore and production activation gates
  pass, new paid services, real financial transactions, store submission, or any change to Songla. Never edit an
  applied migration. If a change cannot be merged safely, document the exact blocker in English and continue with
  other work.

## Language policy (Owner decision 2026-12-12, permanent)

- All engineering records are written in professional English: commit messages, PR titles and descriptions, issues,
  GitHub and review comments, branch names, READMEs, this file, technical documentation, ADRs, product specifications,
  task trackers, changelogs, release notes, test reports, security audits, database documentation, migration and source
  code comments, developer-facing error messages, asset documentation and progress reports committed to GitHub.
- Traditional Chinese stays where it is product content: UI strings, questions, answers, category names, cosmetic
  names, player-facing messages and localisation resources.
- Questions follow [docs/QUESTION_WRITING_RULES.md](docs/QUESTION_WRITING_RULES.md). Do not change an existing question or answer unless
  that file calls for it; a reworded question keeps its meaning, its answer and its options.
- Do not rewrite published history or force-push to translate old commit messages. Existing Chinese engineering
  documents are translated to English without dropping requirements, technical details or Owner decisions.
- Conversation with the Owner may be in Traditional Chinese.

## Security invariants (tests exist for each; keep them green)

1. The client never sends score, balance, price, actor, role or user id. The server derives them.
2. Every balance or entitlement change goes through `services/api/src/services/wallet.ts` / `credits.ts` inside one
   transaction with a unique source id. `economy.ledger`, `ops.audit_log` and `ops.action_approvals` are append-only
   (DB triggers); only the expiry function of migration 0069 may remove old ledger rows.
3. Correct answers, aliases and explanations are never sent before reveal (solo: after judging; rooms: `REVEAL`).
4. Formal randomness uses Web Crypto with rejection sampling (`packages/game-engine/src/rng.ts`). `Math.random` is
   banned in game, economy and security code.
5. `service_role` and other admin credentials never go in the app, the CMS, logs or the repo. The CMS has no game DB
   credential; it talks to the API through HMAC-signed `/internal/*` routes only.
6. Mutating player endpoints require `Idempotency-Key`. Same key with a different payload → `IDEMPOTENCY_CONFLICT`.
7. Admin actions follow request → approval (approver ≠ requester, role checked from `ops.staff`) → execute → audit.
8. Custom redemption codes are server-authoritative and stay off (`flags.customRedeem=false`) until the Owner
   separately authorizes activation ([REDEMPTION.md](docs/REDEMPTION.md)). Raw codes are never stored or logged (keyed
   HMAC digests only), codes never grant paid items or store products, and 汪鑽 only within a campaign's gem budget
   (V8). The Android app and the website are served, the iPhone app never (Owner decision 2027-01-01, ADR 0052).
9. Guests cannot buy, enter leaderboards or receive tradable rewards. Owner policy C (2026-12-11, `docs/GUEST_POLICY.md`): guests
   may play formal Classic and keep account-bound, non-tradable free rewards (XP, 柯基幣, records). Owner
   decisions 2026-12-11 widen this to the full free game: Topic Challenge, coin exchanges, coin-priced shop items,
   equipment and eligible free official mail. Gems (汪鑽), top-ups, paid products, store offer codes, ranked play
   and official leaderboards still need a linked account; linking never auto-merges into an existing account.

## Commands before every PR

```sh
pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm test:db && pnpm config:coverage
cd apps/mobile && npx tsc --noEmit && npx vitest run
```

CI runs the same commands plus gitleaks and OSV-Scanner (`.github/workflows/ci.yml`).

## Conventions

- TypeScript strict; integers for money and points; `Asia/Taipei` day keys via `packages/shared/src/time.ts`.
- New config keys: add them to `packages/shared/src/config/schema.ts` **and** `registry.ts`, and to a `ka_config`
  group in `infra/directus/schema/collections.json`. `pnpm config:coverage` fails otherwise.
- Migrations are forward-only and checksummed. Never edit an applied migration; add a new one.
- Commit messages: imperative subject, body explains why. Do not commit `.dev.vars`, `.env*` or any token.
