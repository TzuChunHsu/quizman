# ADR 0001 — Separate CMS, REST + Durable Objects, single transactional path

Status: proposed · Date: 2026-12-10 · Plan refs: §05, §06, T00-07, T01-05/06/07

## Context

The plan requires that the content tool cannot reach game data, that money/score are only changed server-side in
transactions, and that realtime rooms survive hibernation and restarts.

## Decision

- **Game API**: Hono on Cloudflare Workers (`services/api`). All player state changes go through REST handlers that
  run one PostgreSQL transaction each (`postgres` driver; Hyperdrive with caching disabled in deployed envs).
- **Realtime**: `services/realtime` Durable Objects (`RoomDO`, `MatchmakerDO`) with WebSocket hibernation. Room and
  matchmaking logic are pure cores (`room-core.ts`, `matchmaker-core.ts`); the DO only persists state, sets alarms and
  calls the API through HMAC-signed internal requests. The DO never touches the database.
- **CMS**: self-hosted Directus with its own PostgreSQL (`infra/directus`). Its only path into the game is the signed
  `/internal/releases` and `/internal/admin` API. It holds no game DB credential and is not given `service_role`.
- **Database roles**: `ka_api` (runtime, least privilege, RLS-aware), `ka_ops_reader`, migrator = owner. `anon` /
  `authenticated` have no grants on private schemas (verified in `ops.db.test.ts`).

## Consequences

- One code path decides every balance change → idempotency and ledger tests cover it.
- A Hyperdrive latency POC from Taiwan (T01-05) has **not** been run: it needs a Cloudflare account and a hosted DB
  (Owner action). The node dev server (`pnpm --filter @ka/api dev:node`) is the local substitute.
