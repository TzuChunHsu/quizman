# Rules for humans and AI agents working in this repo

These are binding. If a task conflicts with them, stop and write an ADR (`docs/adr/`) instead of picking the
convenient option.

## Scope and process

- Work only on approved task IDs from `docs/TASKS.md`; one branch + PR per task group. Each PR lists the task IDs, the
  commands run and their real output, and what did not pass.
- A task is **done** only with code, passing tests or evidence, and Owner approval. Never mark a task done from a
  template or an untested claim.
- No automatic production deploys and no new paid resources. Staging deploys are manual.
- Any change to money, ranking, permissions, entitlements or policy needs a separate Owner sign-off.
- New dependencies need a short ADR (purpose, alternatives, licence, maintenance) and a scan entry in
  `docs/DEPENDENCY_REVIEW.md`. Keep versions exact and keep the lockfiles.

## Security invariants (tests exist for each; keep them green)

1. The client never sends score, balance, price, actor, role or user id. The server derives them.
2. Every balance or entitlement change goes through `services/api/src/services/wallet.ts` / `credits.ts` inside one
   transaction with a unique source id. `economy.ledger`, `ops.audit_log` and `ops.action_approvals` are append-only
   (DB triggers).
3. Correct answers, aliases and explanations are never sent before reveal (solo: after judging; rooms: `REVEAL`).
4. Formal randomness uses Web Crypto with rejection sampling (`packages/game-engine/src/rng.ts`). `Math.random` is
   banned in game, economy and security code.
5. `service_role` and other admin credentials never go in the app, the CMS, logs or the repo. The CMS has no game DB
   credential; it talks to the API through HMAC-signed `/internal/*` routes only.
6. Mutating player endpoints require `Idempotency-Key`. Same key with a different payload → `IDEMPOTENCY_CONFLICT`.
7. Admin actions follow request → approval (approver ≠ requester, role checked from `ops.staff`) → execute → audit.
8. Custom redemption codes (P1) have no route, screen or entry point until the Owner approves the policy gate.
9. Guests cannot buy, enter leaderboards or receive tradable rewards. Owner policy C (2026-12-11, `docs/GUEST_POLICY.md`): guests
   may play formal Classic and keep account-bound, non-tradable free rewards (XP, 好寶寶貼紙, records). Owner
   decisions 2026-12-11 widen this to the full free game: Topic Challenge, coin exchanges, coin-priced shop items,
   equipment and eligible free official mail. Gems (滿分考卷), top-ups, paid products, store offer codes, ranked play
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
