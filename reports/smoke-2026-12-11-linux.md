# Local end-to-end smoke, 2026-12-11 (Linux cloud container)

Run by the handoff session on branch `work/v15-phase2-handoff` at `22346d1` (code as of `f5312ff`). Local only:
synthetic content, loopback services, an isolated `ka_smoke` database. No device, no cloud, no real players.

## Environment

| Item            | Version / setting                                                                 |
| --------------- | --------------------------------------------------------------------------------- |
| OS              | Linux 6.18 (Ubuntu 24.04 userland)                                                |
| Node            | 22.23.5                                                                           |
| pnpm            | 10.34.9                                                                           |
| PostgreSQL      | 16.15, local, port 54329, database `ka_smoke` created for this run                |
| Game API        | `node --import tsx services/api/src/node-server.ts`, port 8797, local auth stub   |
| Realtime Worker | `wrangler dev --local --config wrangler.local.toml` (wrangler 4.172.1), port 8798 |
| Secrets         | random per run, kept outside the repo                                             |

The same steps as `scripts/start-dev.ps1` without Docker or Directus: migrate and publish the synthetic release with
`seed:dev`, start the API as `ka_api`, start the Worker with the API's service and ticket secrets, then run the smoke.
Wrangler's attempts to reach Cloudflare for `Request.cf` were refused by the container's network and it fell back to
its placeholder, as it does offline.

## Command and output

```
node scripts/smoke-game.mjs
Two local players signed in with passwords and loaded their registered profiles
CLASSIC MULTIPLE_CHOICE finished 15 questions, spent 1 credit, score 868, coins +150
TOPIC TEXT_ENTRY finished 10 questions, spent 1 credit, 10 correct, 3 stars, coins +40
Friend-room socket reconnected with a renewed ticket and recovered its locked answer before reveal
ROOM TEXT_ENTRY ff4aa9a9-3ab2-4299-a41b-912cb7690407 persisted scores 11500/10400, coins +10/+10
Both players matched in MULTIPLE_CHOICE
RANKED MULTIPLE_CHOICE e0b45b39-d102-49bf-bc0c-7d42816a8549 persisted scores 17200/0, coins +60/+20, Elo 16/-16
Both players matched in TEXT_ENTRY
RANKED TEXT_ENTRY 940eb652-33bf-43c6-99ee-31b70a161b90 persisted scores 11500/0, coins +60/+20, Elo 16/-16
```

Exit code 0. This covers the request body limit (B11) and the credit policy change (KI-REV-08) on the normal path; it
does not replace device tests (`docs/DEVICE_TEST_PLAN.md`) or a staging run.
