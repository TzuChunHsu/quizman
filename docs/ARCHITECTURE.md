# Architecture

Decisions: [ADR 0001](adr/0001-architecture.md) and the other ADRs in `docs/adr/`. Everything below is implemented
and tested locally; nothing is deployed yet.

```
 Mobile app (Expo) ──HTTPS──► API Worker (Hono) ──SQL tx──► Game PostgreSQL (Supabase in staging/prod)
      │   ▲                     ▲   │  ▲                         schemas: content · game · economy · ops
      │   │ WS (ticket)         │   │  └─ App Store / Google Play webhooks
      ▼   │                     │   │ signed (service key)
 Realtime Worker ─► RoomDO / MatchmakerDO ──────┘
                        (state + alarms, no DB access)

 Directus CMS (own PostgreSQL) ──signed (publish key)──► API /internal/releases, /internal/admin, /internal/ops
 Invite Worker: /r/:code page, AASA, assetlinks
```

## Components

| Component           | Responsibility                                                                                                                                                  | Trust                                                       |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `apps/mobile`       | UI, local feedback (sound/haptics), server clock offset, WS reconnect (`resume` with last seq)                                                                  | untrusted; sends only intents (answer, ready, buy quote id) |
| `services/api`      | Auth (Supabase JWT via JWKS; HS256 only outside prod), profiles, solo runs, economy, shop, IAP, rooms/queue tickets, settlements, admin actions, releases, jobs | the only writer of game data                                |
| `services/realtime` | Room and ranked match state machine; per-question deadlines via DO alarms; hibernating WebSockets; settlement retry with a canonical summary hash               | trusted; holds the service signing key only                 |
| Game DB             | Transactions, unique constraints, append-only triggers, RLS (no anon/authenticated access to private schemas)                                                   | `ka_api` runtime role; migrator separate                    |
| Directus            | Authoring, review, release approval, config overrides, ops projections, admin requests                                                                          | no game DB credential; publish signing key only             |
| `apps/invite-web`   | Deep-link association files and a no-index invite page                                                                                                          | public, static                                              |

## Key flows

- **Release**: CMS approval (approver ≠ creator, 2 approvers for high-risk config) → hook builds a canonical
  manifest with content-derived ids → `POST /internal/releases/publish` → API validates schema, config ranges, answer
  keys, pool per topic/mode → stores immutable versions → optional activation with CAS on the expected active
  release. Same release id + same hash = replay; different hash = `CONFLICT`. Evidence: `reports/e2e-publish.txt`.
- **Solo run**: entry quote (credit cost) → create run (spends credit, plans questions) → `next` opens one question
  with a server deadline → `answers` judged server-side (key never sent before) → checkpoint chests, revive, finish →
  rewards in the same transaction.
- **Room / ranked**: API reserves the player's activity lock and signs a 30 s ticket → client connects to the DO →
  DO requests a match plan (API records exposures, returns public payload + answer keys to the DO only) → DO runs
  questions/reveals → `POST /internal/settlements` (idempotent per match id; Elo, rewards, reservations released).
- **IAP**: store → app → `POST /v1/iap/transactions` → the API verifies with Apple or Google, then grants once; refunds arrive by store webhook (ADR 0040).
- **Ops**: API writes `ops.projection_outbox` rows (minimal PII, tombstones on deletion) → CMS pulls them every
  minute via `/internal/ops/projection`. Admin requests go the other way via `/internal/admin/actions`.

## Environments

|              | development              | staging          | production                                |
| ------------ | ------------------------ | ---------------- | ----------------------------------------- |
| DB           | Docker Postgres          | Supabase (Owner) | Supabase (Owner)                          |
| Pool gate    | warn                     | enforce (forced) | enforce (forced)                          |
| Auth         | HS256 dev secret allowed | JWKS             | JWKS required                             |
| Store events | SANDBOX                  | SANDBOX          | PRODUCTION only (startup fails otherwise) |
| Deploy       | local                    | manual           | manual + Owner approval                   |

## Not yet proven (needs accounts or devices)

Hyperdrive latency from Taiwan, DO behaviour under real hibernation/eviction at scale, native OAuth and IAP on
devices, R2 media upload/serving, Cloudflare Access in front of the CMS. See [TASKS.md](TASKS.md).
