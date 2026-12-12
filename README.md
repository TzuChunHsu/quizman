# Knowledge Arena (quizman)

A real-time quiz battle game for iOS/Android (zh-TW first), shown to players as **QuizMan 考考你** (ADR 0016), built
from the _Knowledge Arena v1.5 Complete Development Plan_. This repository holds the game engine, server, realtime rooms, mobile app, CMS integration and tooling.

**Status:** pre-alpha engineering baseline. Nothing is deployed, and no store, payment or production account is set
up. What is done and what still needs the Owner is listed task by task in [docs/TASKS.md](docs/TASKS.md). Moving
development to a local machine: [docs/LOCAL_HANDOFF.md](docs/LOCAL_HANDOFF.md). Latest stabilization status and open
Owner actions: [docs/STABILIZATION_PHASE_2_REPORT.md](docs/STABILIZATION_PHASE_2_REPORT.md).

## Layout

| Path                   | What                                                                                                                                       |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/game-engine` | Pure rules: classic/topic scoring, PvP scoring, Elo/tiers, XP, credits, question selection, text-answer matcher, CSPRNG, balance simulator |
| `packages/shared`      | Config schema + defaults + registry (234 keys), API/WS contracts (zod), error codes, signing helpers                                       |
| `packages/db`          | Migration runner (checksummed, forward-only)                                                                                               |
| `supabase/migrations`  | PostgreSQL schemas `content`, `game`, `economy`, `ops`; roles, grants, RLS, append-only triggers                                           |
| `services/api`         | Hono API on Cloudflare Workers: player REST, internal signed routes, RevenueCat webhook, cron jobs                                         |
| `services/realtime`    | Durable Objects: `RoomDO` (2–12 players), `MatchmakerDO` (ranked queue)                                                                    |
| `apps/mobile`          | Expo SDK 58 app (expo-router, Zustand, TanStack Query, Supabase Auth, RevenueCat)                                                          |
| `apps/invite-web`      | Worker for invite links: `/r/:code`, AASA, `assetlinks.json`                                                                               |
| `infra/dev`            | Local game DB (Postgres 16)                                                                                                                |
| `infra/directus`       | Directus 12 CMS with its own DB, schema, roles and the `ka-publish` hook                                                                   |
| `tools/question-bank`  | Authoring-file validator (structure, answer leaks, duplicates, balance)                                                                    |
| `docs/`                | Rules, economy, architecture, API, threat model, test plan, ADRs, task status                                                              |
| `reports/`             | Simulation report and E2E evidence                                                                                                         |

## Requirements

Node ≥ 22, Docker. pnpm 10 is pinned in `package.json` (`npx -y pnpm@10 …` works if corepack is unavailable).

## Quick start (local only)

For Windows PowerShell, follow [the local integration and device setup](docs/LOCAL_SETUP_WINDOWS.md).

```sh
pnpm install
pnpm db:up                                     # Postgres on 127.0.0.1:54329
pnpm lint && pnpm typecheck && pnpm test       # unit tests, all packages
pnpm test:db                                   # API integration tests (creates throwaway databases)
pnpm config:coverage                           # every config key → CMS field → consumer → test
pnpm simulate                                  # balance simulation → reports/simulation.md

# run the API against a seeded local DB (synthetic placeholder questions)
docker exec ka-dev-gamedb-1 psql -U postgres -c "CREATE DATABASE knowledge_arena"
DATABASE_URL=postgres://postgres:postgres@127.0.0.1:54329/knowledge_arena pnpm --filter @ka/api seed:dev
docker exec ka-dev-gamedb-1 psql -U postgres -d knowledge_arena -c "ALTER ROLE ka_api LOGIN PASSWORD 'ka_api_dev'"
# export the variables from services/api/.dev.vars.example, then:
pnpm --filter @ka/api dev:node                 # http://127.0.0.1:8787/health

# mobile (installed separately)
cd apps/mobile && npx -y npm@11 ci && npx tsc --noEmit && npx vitest run
```

CMS: `docker compose -f infra/directus/docker-compose.yml up -d`. The ka-publish hook creates the tables and dashboards
on start; `node infra/directus/scripts/bootstrap.mjs` does the same by hand (see the file header). `infra/directus/scripts/e2e-publish.mjs` runs the Directus → API release check.

## Ground rules

See [AGENTS.md](AGENTS.md). In short: the server decides every score, balance and reward; ledgers are append-only;
answers never leave the server before reveal; formal randomness uses Web Crypto; nothing deploys to production
automatically; custom redemption codes are P1 and have no route at launch.

## 2026Q4 rebrand and economy rework

Player-facing names changed (柯基幣 / 汪鑽 / 靈感 / 造型館 / 每週補給 / 里程碑禮盒; internal keys `coins` / `gems` /
`play_credit` are unchanged), the app UI moved to a warm-white editorial style with a dark-stage battle screen, and
the economy gained rewarded-ad placements, a club pass, a starter pack and weekly supply. Rewarded ads and store
products are built behind flags and are **not live** (no ad SDK, no store products yet).

- [docs/ECONOMY_REWORK_2026Q4.md](docs/ECONOMY_REWORK_2026Q4.md): numbers and rules
- [docs/UI_REBRAND_GUIDE.md](docs/UI_REBRAND_GUIDE.md): palette, dark mode, screens
- [docs/MONETIZATION_PLAN.md](docs/MONETIZATION_PLAN.md): products and ad placements
- [docs/ADS_AND_IAP_INTEGRATION_STATUS.md](docs/ADS_AND_IAP_INTEGRATION_STATUS.md): what is BLOCKED and the Owner steps
- [docs/IMPLEMENTATION_REPORT_UI_REBRAND.md](docs/IMPLEMENTATION_REPORT_UI_REBRAND.md): what changed and how it was tested
