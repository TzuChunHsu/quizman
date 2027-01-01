# Server load

What the app asks of the server, what that costs, and the rules that keep it small. Audit of 2026-12-24 (Owner: 「不要每個人都狂叫伺服器排名」).

## What a request costs

`pnpm --filter @ka/api bench:requests` sends the 32 everyday requests of the app through the real Worker entry (a new
database client per request, as in production) and counts what each one takes in a warm isolate.

| 32 everyday requests          |   Before |  After |
| ----------------------------- | -------: | -----: |
| Database statements           |      200 |    102 |
| Data sent by the database     | 1,059 KB |  98 KB |
| Downloads of the signing keys |       30 |      0 |
| CPU of the Worker             |   546 ms | 198 ms |

| Request                        | Statements before |                  after |
| ------------------------------ | ----------------: | ---------------------: |
| Leaderboard, in a warm isolate |                 4 |                      0 |
| Own place on the leaderboard   |                 5 | the phone works it out |
| `GET /v1/me`                   |                13 |                      2 |
| `GET /v1/liveops`              |                14 |                      2 |
| `GET /v1/referral`             |                18 |                      6 |
| `GET /v1/me/missions`          |                12 |                      7 |
| `GET /v1/ranked/availability`  |        10 (97 KB) |               2 (1 KB) |
| `GET /v1/me/wardrobe`          |        8 (342 KB) |               4 (3 KB) |
| The cron, a day with no player |          ≈115,000 |                ≈15,000 |

`services/api/test/request-budget.db.test.ts` fails when one of the busiest requests needs more statements than that.

## What the app sends

Counted in the web build with a signed-in player.

|                                             | Before                        | After                      |
| ------------------------------------------- | ----------------------------- | -------------------------- |
| Launch                                      | 12 requests, 89 statements    | 10 requests, 30 statements |
| Home left open for 3 minutes                | 4                             | 1                          |
| Leaderboard, for each mode                  | 3                             | 1                          |
| Lobby of a friend room, a minute and player | 4 messages that wake the room | 1                          |

- **Leaderboard.** One answer for everybody: the first 100, the pictures of what they wear and `ladder`, the number of
  players on every rating. The phone finds its own place in the ladder from the rating it already has
  (`ownStanding` in `leaderboard.logic.ts`). With 100,000 ranked players the ladder takes 55 to 80 ms to read and 5 KB
  to send. Each isolate reads it once in 30 s, whoever asks, and keeps it longer when reading was slow
  (`boardTtlMs`: never more than 1/400 of the time).
- **Config.** Asked every 5 minutes and when the app comes back to the front, every minute only while the maintenance
  page is up. The server refuses a switched-off feature itself, and says in any answer that maintenance began.
- **Presence.** Every 2 minutes with friends. The answer also brings the room invitations that wait for the
  player, in the same statement. A player nobody can see or invite (no friends and no open request, or hidden and closed
  to invitations) is told to come back after 10 minutes, also when they start or end a game.
- **Referral.** Asked once per device after signing up, not on every launch.
- **Room sockets.** A plain `ping` is answered by Cloudflare while the room's Durable Object sleeps
  (`setWebSocketAutoResponse`). Once a minute a `PING` frame measures the clock.

## Shared answers

`services/api/src/services/shared-cache.ts`. A shared answer is a module constant: production opens a new database
client for every request, so a cache kept per client never has a hit (two of them were like that). One request reads a
new value while the others go on with the old one. Answers made from the release carry its id
in their key, so a new release never meets an old one; a revoked cosmetic is gone everywhere within a minute.

| Answer                                             | Kept for                            |
| -------------------------------------------------- | ----------------------------------- |
| Leaderboards                                       | 30 s, up to 5 min when slow to read |
| Is the ranked question bank ready                  | 30 s                                |
| Season, today's shop, topic list of 逛三園         | 60 s                                |
| Public config document and its hash, art addresses | until the next release              |

An answer that belongs to one player, a balance, a permission or a price that is about to be paid is always read from
the database.

## 排程

The cron ticks every minute. One statement (`plan` in `services/api/src/jobs/tasks.ts`) says which steps are due and
which have work; the others are not started.

| Step                                                                                                         | Runs                        |
| ------------------------------------------------------------------------------------------------------------ | --------------------------- |
| Idle runs, expired reservations and rooms, season end, account deletion, Apple revocation, projection resync | in the minute there is work |
| Referral, analytics                                                                                          | every 5 min                 |
| Limits, idempotency keys, exposures, old runs and history                                                    | every 10 min                |
| Player activity, economy fold                                                                                | every 15 min                |
| Question plans, lifecycle, social                                                                            | every 30 min                |
| Ledger and analytics details                                                                                 | every 60 min                |

A step that failed or was cut off by the time budget runs again in the next minute.

## What the CMS sync writes

The CMS copies figures from the game API into its own read-only collections every 5 to 30 minutes. Until 2027-01-01 each row took
two statements, about 2,400 round trips per cycle, and two collections alone collected 113,000 single-row updates in three
weeks. `infra/directus/extensions/ka-publish/src/projection.js` now writes them 500 at a time in one transaction and
deletes the rows that the API no longer sends, so a figure that stopped existing does not stay on the page.

## Rules for new work

1. Something every player sees the same goes through a `SharedCache`, never through a query per player.
2. A number the phone can work out from what it has is not a request.
3. No polling faster than 5 minutes outside a match. Ask when the page opens or the app comes back.
4. A read does not write. Rows are created when the player does something, not when a page is opened.
5. Read what a request needs in one statement; every statement is a round trip.
6. Never fetch the whole table to use one flag of it.
7. Many rows of one table go in one statement, not in a loop.
