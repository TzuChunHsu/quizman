# v1.5 stabilization on Windows

Verified on 2026-12-10. Tasks T04-01, T04-03, T04-05, T04-07, T05-01, T05-V15-01 and T08-01. The Windows audit branch retains Claude's campus UI and v1.5 audit at `f985e87`. The separate `proposal/v15-room-rules` checkout retains the other proposed rules.

## Local runtime

Migration 0008 and synthetic seed ran on the dedicated PostgreSQL preview at `127.0.0.1:54359`. The previous Windows game database at `54339` retained migrations 0001–0007. API `8807`, realtime `8808`, and Metro `8082` hosted the preview. The Android `QuizMan_Pixel_8` emulator used its existing development client, signed in to the preview, and displayed the campus home screen and server-backed wallet.

| Command | Observed result |
| --- | --- |
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | Exit 0. |
| `pnpm test` | 155 passed across six workspaces. Realtime contributed 37 tests. |
| `pnpm test:db` against separate port 54349 | 44 passed in seven files. Cases included stale and cancelled locks, atomic ranked conversion and replay, recoverable handoff, season rollover, and replayed settlement preserving a newer lock. |
| `npm run typecheck` and `npm test` in `apps/mobile` | Exit 0, 32 tests passed. |
| `pnpm config:coverage` | Exit 0, 234 keys in 23 groups. 212 have static reads and 22 have recorded gaps. |
| `node --test infra/directus/extensions/ka-publish/src/manifest.test.js` | 4 passed. |
| CI-pinned OSV-Scanner for both lockfiles | Exit 0 with two existing build-tool advisory filters. |
| `KA_SMOKE_API_URL=http://127.0.0.1:8807 node scripts/smoke-game.mjs` | Exit 0. Solo choice scored 868 and awarded 150 coins. Solo text answered 10/10, earned 3 stars and 40 coins. Each run spent one play credit. Friend-room text settled at 11,500 / 10,400. Both ranked modes paired and saved standings, rewards and Elo. |
| Same smoke command with `--multiplayer-only` after restarting the API with its final code | Exit 0. The friend-room player disconnected, renewed the ticket, reconnected and recovered their locked answer before reveal. Choice and text ranked settled at 0 / 17,200 and 0 / 11,500, with 20 / 60 coins and −17 / +17 Elo per match. Both activity reservations ended as `COMPLETED`. |

The first live run was interrupted by Wrangler reloading while the room waited for its first question. A stable rerun completed. The API and executable tests used separate databases from the previous running sandbox.

## Open acceptance

Owner review of [ADR 0015](../docs/adr/0015-ranked-handoff-stabilization.md) is required for the ticket and activity-lock proposal. Real device reconnection, mobile data and IME behavior, hosting, IAP sandbox verification, and the remaining v1.5 release gates still require evidence. The PostgreSQL and Directus image findings from the Windows dependency review remain open for staging.
