# Security audit — 2026-12-10

Scope: the repository at branch `audit/v15-stabilization` (on top of `6f6c80b`), its full Git history, the two
lockfiles, the container images used for local development, and the nine security invariants in
[AGENTS.md](../AGENTS.md). Threats and controls per boundary are in [THREAT_MODEL.md](THREAT_MODEL.md). This audit
is local; there is no staging or production deployment to test, and no third-party penetration test has been done.

**The project has known, unresolved vulnerabilities** (container images, two accepted build-tool advisories, and the
High findings in [KNOWN_ISSUES.md](KNOWN_ISSUES.md)). It must not be described as free of known vulnerabilities.

## 1. Secrets

| Check                                                         | Command                                                                          | Result (observed)                                                                                                                                                                                                                            |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Full history, all refs (branches, Dependabot branches, stash) | gitleaks (CI-pinned digest `sha256:c00b6bd0…`) `git /repo --log-opts="--all -m"` | 13 commits scanned, **no leaks found**, exit 0. `git rev-list --all` lists 15; the other 2 are stash index/untracked commits whose content is part of the stash merge diff scanned with `-m`.                                                |
| Working tree incl. untracked files                            | gitleaks `dir` on the worktree                                                   | 44 `generic-api-key` hits, **all in `.local-dev/`** (generated loopback-only development secrets: compose/API/realtime env and settings). `.local-dev/` is in `.gitignore`; `git ls-files .local-dev` returns 0 files. Nothing else flagged. |
| App bundle                                                    | review of `apps/mobile/app.json`, `src/lib/config.ts`                            | Only the Supabase anon key and RevenueCat public SDK keys (placeholders) are referenced. No `service_role`, signing or DB credential.                                                                                                        |
| CMS                                                           | review of `infra/directus`                                                       | The CMS has no game-DB credential; it calls the API through HMAC-signed `/internal/*` routes (invariant 5).                                                                                                                                  |

Development login (ADR 0012) runs only with `ENVIRONMENT=development`, a loopback database and issuer, no JWKS URL
and a non-production store; `services/api/test/local-auth.test.ts` covers the refusals.

## 2. Dependencies

| Check                  | Command                                                                                                   | Result (observed)                                                                               |
| ---------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Lockfiles              | OSV-Scanner (CI-pinned digest `sha256:a70ffffc…`) on `pnpm-lock.yaml` and `apps/mobile/package-lock.json` | 314 + 597 packages, **2 advisories filtered** by `osv-scanner.toml`, "No issues found", exit 0. |
| Expo version alignment | `npx expo install --check` (Codex run)                                                                    | Exit 1: Expo recommends `@types/react ~19.3.0`, `typescript ~6.0.3` (KI-DEV-01).                |

Accepted advisories (time-boxed; the scanner stops filtering them on the expiry date and CI then fails):

| Advisory            | Package / path                                              | Why accepted                                                                              | Expires    |
| ------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ---------- |
| GHSA-c859-jr93-m5j4 | minimatch 10.2.6 via expo 58.1.2 → @expo/fingerprint 0.22.0 | Build-time tool; patterns are project-controlled; not in the app bundle; no fix in SDK 58 | 2027-01-31 |
| GHSA-g3hv-75wg-m249 | same path                                                   | same                                                                                      | 2027-01-31 |

This branch renames the expiry key from the deprecated `ignoreUntil` to `effectiveUntil` (the scanner printed a
deprecation warning); dates are unchanged and the scan result is identical.

## 3. Container images (local development only)

Scanned by Codex with OSV-Scanner v2.7.1 (`reports/windows-local-verification.md`); not re-run in this audit.

| Image                                   | Findings                  | Use                                                 |
| --------------------------------------- | ------------------------- | --------------------------------------------------- |
| `postgres:16.6-alpine@sha256:1d04b9ba…` | 215 (9 Critical, 46 High) | game DB and CMS DB in local compose                 |
| `directus/directus:12.7.0@sha256:f197…` | 13 (10 High)              | local CMS                                           |
| GoTrue v2.199.0 (evaluated)             | 24 (1 Critical, 12 High)  | rejected; local Node password sessions used instead |

These images are not deployable as-is (KI-SEC-01). Dependabot has opened updates to `postgres:18.6-alpine`; that is a
major database version and needs a migration test before adoption. Hosted Supabase/Postgres in staging would replace
the local image; Directus needs a patched, pinned release and a fresh scan.

## 4. Security invariants

| #   | Invariant                                                        | Status       | Evidence / gap                                                                                                                                                                                                                                                                  |
| --- | ---------------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Client never sends score, balance, price, actor, role or user id | PASS         | Strict zod bodies. **Fixed here:** revive no longer accepts `price` (`ReviveReqZ` strict; `solo.db.test.ts` sends `price` and expects `VALIDATION_FAILED`).                                                                                                                     |
| 2   | Value changes via wallet/credits in one transaction; append-only | PASS         | `economy.db` concurrency tests; DB triggers tested in `ops.db`.                                                                                                                                                                                                                 |
| 3   | No answers before reveal                                         | PASS         | `solo.db` payload checks; `room-core.test` (QUESTION has no key; LOCKED has no content). The new MATCH_START `rules` and `/v1/me` milestones carry no answer data.                                                                                                              |
| 4   | Web Crypto RNG, no `Math.random` in formal code                  | PASS         | `rng.ts` rejection sampling; ESLint bans `Math.random`; a repo-wide grep (excluding `node_modules`) finds it only in a comment in `rng.ts`.                                                                                                                                     |
| 5   | No admin credential in app, CMS, logs or repo                    | PASS (local) | §1 above. Hosted secret handling unverified.                                                                                                                                                                                                                                    |
| 6   | Mutating player endpoints require `Idempotency-Key`              | PARTIAL      | Six value-changing routes enforce it; other mutating routes use CAS/requestId or are naturally idempotent. Scope decision: [ADR 0014](adr/0014-idempotency-scope.md), KI-REV-04.                                                                                                |
| 7   | Admin request → approval → execute → audit                       | PASS (API)   | `ops.db` admin tests. Directus staff policies not created or negative-tested (KI-CMS-02).                                                                                                                                                                                       |
| 8   | No custom redemption route, screen or entry point                | PASS         | No `redeem`/`redemption` route or screen in `services/api/src/routes` or `apps/mobile/app`; `flags.customRedeem` is deliberately unread (KI-CFG-11).                                                                                                                            |
| 9   | Guests cannot buy, rank or get tradable rewards                  | PASS         | Top-ups, paid items, 滿分考卷 and ranked tickets refuse guests (`GUEST_NOT_ALLOWED`); every leaderboard query has `NOT p.is_guest` (`leaderboards.db.test.ts`). Guests may spend and earn free, account-bound items under the 2026-12-11 guest policy (`docs/GUEST_POLICY.md`). |

## 5. Exposure by component

| Component    | Exposure                        | Main controls                                                                                        | Unverified                                                  |
| ------------ | ------------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Mobile app   | Public binary; untrusted client | No secrets; server-derived values; SecureStore sessions; PKCE                                        | Device builds, deep-link association, store review          |
| API Worker   | Public HTTPS                    | JWT (issuer/aud/exp), zod, rate limits, RLS, idempotency, HMAC internal routes                       | Hosted deployment, Hyperdrive, WAF/budget alerts            |
| Realtime DOs | Public WSS                      | 30 s membership tickets (renewal checks DO membership), 8 KiB frames, strict schemas, emote limits   | Frame-size test, real hibernation/eviction (T04-03, T08-03) |
| Directus CMS | Must not be public              | Separate DB, signed publish, two-person approval for high-risk groups                                | Access/Tunnel, MFA, staff policies, licence, patched image  |
| CI/CD        | GitHub Actions                  | Actions pinned by SHA, read-only token, gitleaks, OSV; no deploy job                                 | Branch protection, required reviews, environment approvals  |
| Repository   | **Public** on GitHub            | No secrets in history (§1); the full v1.5 plan, the handoff and staging resource IDs are in the repo | Plan requires a private repo (T01-01, KI-SEC-03)            |

### 5.1 Reconnect tickets (added in this audit, Owner review needed)

`POST /v1/rooms/{roomId}/ticket` issues a new room ticket so a player who lost the socket can rejoin (plan §09
reconnect). Controls:

- Requires a signed-in session; the user id comes from the JWT, never from the body (invariant 1).
- The API asks the room over the HMAC-signed `/internal/rooms/:id/member` route whether the user is a current player
  (ranked: an expected player). Closed rooms, players who left and outsiders get `FORBIDDEN`; a realtime failure
  gives `TEMPORARY_UNAVAILABLE`, not a ticket.
- The ticket is the same 30 s, HMAC-signed claim the room already accepts, scoped to that room id. Rate limit 30 per
  60 s per user. A malformed room id returns `VALIDATION_FAILED` (DB test in `matches.db.test.ts`).
- Not done: tickets are reusable until they expire (no single-use nonce), and the endpoint is a credential issuer,
  so it needs Owner review under AGENTS.md.

The app no longer shows raw server error messages; every API and room error code maps to fixed Chinese text
(`apps/mobile/src/lib/errors.logic.ts`, `ws.logic.ts`), so internal wording cannot reach players.

## 6. Required before staging

1. Owner makes the repository private, or confirms what may stay public (KI-SEC-03).
2. Patched, pinned images and clean scans for every deployed container (KI-SEC-01).
3. Fix the High items KI-REV-01/02/05 and the server side of KI-REV-03, and decide ADR 0014.
4. Owner review of the reconnect-ticket endpoint (§5.1) and the stale-lock policy (KI-EMU-03).
5. Directus: staff policies with negative tests, MFA, Access/Tunnel, licence decision.
6. Third-party penetration test before payments are enabled.
