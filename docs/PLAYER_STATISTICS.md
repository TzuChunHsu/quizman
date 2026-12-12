# Player statistics (handoff D, NEW-PROF-01/02)

Server-authoritative. The client never sends statistics; it reads `GET /v1/me/stats`.

## Source of truth

| Table               | Purpose                                                                                                                            |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `game.player_stats` | One row per `(user_id, scope)`. Counters only: games, questions, correct, wins, losses, draws, best score, best levels, play time. |
| `game.stat_events`  | One row per counted settlement (`run:<runId>`, `match:<matchId>:<userId>`). Makes the projection idempotent.                       |

`services/api/src/services/stats.ts` `recordStats()` runs inside the same transaction that settles a solo run
(`solo.ts settle()`) or a match (`settlement.ts`). If that transaction rolls back, the statistics roll back with it.

Scopes: `ALL`, a mode (`CLASSIC`, `TOPIC`, `RANKED`, `ROOM`), or mode × answer mode (`TOPIC:TEXT_ENTRY`, …).

## What counts (denominators)

| Game                                     | Counts as a game                            | Questions / correct                           | W/L/D                             |
| ---------------------------------------- | ------------------------------------------- | --------------------------------------------- | --------------------------------- |
| Solo run, `FINISHED` and settled         | yes                                         | answered questions, incl. timeouts and passes | –                                 |
| Solo run cancelled or never finished     | no                                          | no                                            | –                                 |
| Ranked match `COMPLETED`                 | yes, also for a leaver (as the rating does) | questions the player answered                 | win / loss / draw from the result |
| Room match `COMPLETED`, player stayed    | yes                                         | as ranked                                     | none (rooms rank, they don't win) |
| Room leaver, aborted or no-contest match | no                                          | no                                            | –                                 |

- Accuracy = correct ÷ questions; win rate = wins ÷ (wins + losses + draws). Both are computed on read and are
  `null` when the denominator is 0, so the app shows "no record" rather than 0 %.
- A replayed or retried settlement inserts nothing (dedup on `stat_events`).
- Void / cheat handling: a match an admin later voids is not yet subtracted. When the void flow lands (handoff E),
  it must write a negative delta keyed `void:<matchId>:<userId>`. Recorded as an open item in `KNOWN_ISSUES.md`.

## Best streak

`best_streak` is the longest run of consecutive correct answers in one solo game (timeouts, passes and wrong
answers break it), computed from `game.solo_answers` at settlement and backfilled by migration `0015_best_streak.sql`.
Matches store per-player totals only, so PvP rows keep it `NULL` (shown as no record). Ranked win streaks are in
`GET /v1/me/ranked`.

## Backfill

Migration `0013_player_stats_awards.sql` rebuilds the table from finished solo runs and completed matches with the
same rules and fills `stat_events`, so settlements that happen after the migration are not counted twice.
`services/api/test/stats.db.test.ts` checks that the backfill SQL reproduces the live projection.

## API

`GET /v1/me/stats` → `{ scopes: [{ scope, games, questions, correct, accuracyPct, wins, losses, draws, winRatePct,
bestScore, bestLevels, bestStreak, playMinutes }], threeStarTiers, collection: { owned, total, byType: [{ type, owned,
total }] } }`. An account with no finished games gets `scopes: []`. `collection` counts the cosmetics of the active
release that the player owns; bundles and default items are left out, and items from retired releases do not count.

## History and ranked summary (NEW-PROF-02)

- `GET /v1/me/history`: the caller's solo runs and matches, newest first, keyset-paginated. Filters: `type`
  (`SOLO`/`MATCH`), `mode`, `answerMode`, `seasonId` (matches only); `limit` 1–50 (default 30). Each page returns
  `nextRunsCursor` / `nextMatchesCursor` (opaque; `null` on the last page). A forged cursor is `VALIDATION_FAILED`.
  Match rows carry the player's own total, correct, rank, outcome, rating change and the player count, never the
  other players' ids. Indexes: migration `0014_history_indexes.sql`.
- `GET /v1/me/ranked`: one row per season × answer mode the player has played: rating, peak rating (highest held in
  that season, including the starting rating), W/L/D, win rate (`null` with no decided games), current and best win
  streak (draws and losses break a streak).

## 2026Q4: PURE and revives

A run with any revive (paid or rewarded ad) no longer enters the public classic leaderboard, but it still counts in
personal history, `player_stats` and achievements exactly as before. Personal best stays split into PURE and
non-PURE. Ad sessions, supply and daily-plays claims are economy records, not statistics.
