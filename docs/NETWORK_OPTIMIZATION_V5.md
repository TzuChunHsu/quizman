# Network & Data Transfer Optimization V5 (Part G)

## WebSocket Delta Protocol (G02, G03)

- `packages/shared/src/contracts/ws.ts` extends `ServerEnvelope` with monotonic `rev` and deterministic `eventId`, plus `CS_DELTA` and `RESYNC_REQUIRED`.
- Normal Category Survival turns transmit `publicCsDelta` instead of resending the full Answer Wall (`accepted[]`). Measured payload reduction: **77.4%** at turn 10, **92.0%** at turn 50, **96.9%** at turn 150, **98.4%** at turn 300 (constant ~369 bytes/turn).
- Countdowns transmit `turnDeadline`, `pausedRemainingMs`, and `serverTime` once per transition (zero per-second broadcasts). Client renders smooth local delta countdowns while server enforces authoritative deadlines.

## API Caching & ETag Strategy (G01, G05)

Implemented in `services/api/src/lib/cache-headers.ts`:

- `PUBLIC_IMMUTABLE_ASSET`: `public, max-age=31536000, immutable` (content-hashed theme assets).
- `PUBLIC_CATALOG`: `public, max-age=60, s-maxage=300, stale-while-revalidate=600` + ETag 304 support.
- `PRIVATE_SENSITIVE`: `private, no-store, max-age=0` + `Vary: Authorization` (wallet, purchases, entitlements, ranked state — zero cross-user cache bleed).

## Mobile Request Optimization (G06)

TanStack React Query is the single server-state cache, including the public configuration representation and ETag. Its query policy controls deduplication, freshness, retry, and focus refetch. The HTTP client supplies timeout, cancellation, Retry-After and bounded jitter helpers; it does not maintain an independent SWR or private response cache. Logout or account switching cancels and removes private queries. Mutations keep the existing idempotency-key rules and are never cached.

## Cloudflare & Abuse Protection (G07, G08)

- Durable Objects schedule exact alarm timestamps (`nextAlarm` for `CATEGORY_REVEAL`, `TURN`, `VOTING`, `TOPIC_VOTE`, `matchDeadline`) — zero continuous polling loops, full WebSocket Hibernation compatibility.
- Multi-tier configurable limits in `DEFAULT_ABUSE_PROTECTION_LIMITS` cover per-IP, per-account, per-room, candidate submission, WS message rate, 8 KiB payload cap, concurrent sessions, and theme download caps without using IP as sole player identity.

## API Worker placement (2026-12-17)

The `quizman-api` Worker in `[env.main]` carries a placement hint for AWS `ap-northeast-1`, where the game database
(`quizman-staging`, Tokyo) runs. A hot request makes several sequential SQL round trips through Hyperdrive (the solo
path measured about 4.7 to 5.0 per question, DATABASE_OPTIMIZATION_V5), and Hyperdrive pools next to the database, so
from a Taiwan edge each trip crossed the region. With the hint, only the client hop does. The gain is an estimate
until compared on the deployed Worker; the `cf-placement` response header shows where a request ran. Placement covers
`fetch()` only: cron ticks and the Realtime Durable Objects are unchanged. No paid service or account setting is
involved. Rollback: deploy the previous version in Cloudflare → Deployments, or remove `[env.main.placement]`.
