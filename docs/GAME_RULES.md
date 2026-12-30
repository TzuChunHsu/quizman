# Game rules (implemented defaults)

Source of truth for numbers: `packages/shared/src/config/schema.ts` (defaults) and the published release config
(see [CONFIG_REGISTRY.md](CONFIG_REGISTRY.md)). The engine is `packages/game-engine` (pure, no clock, no randomness
other than an injected CSPRNG). **Status: implemented and tested; the rule set still needs Owner sign-off (T00-03,
T00-10).**

## Common

- Answer modes: `MULTIPLE_CHOICE` (MC) and `TEXT_ENTRY` (TEXT). Text answers are normalised (NFKC, width, case,
  invisible characters removed) and matched against canonical + aliases, with explicit negatives. Profiles:
  `default-v1`, `strict-v1`, `nfc-loose-v1`. Max 64 scalars / 256 bytes.
- Server time decides everything. A question's deadline starts when the server opens it; retries never extend it.
  An answer received after the deadline is a timeout.
- Questions are drawn per difficulty quota, avoiding recent questions (50 global / 30 per topic), the same fact
  family, and more than 2 consecutive questions from one category. If the pool runs out → `POOL_UNAVAILABLE`, never a
  repeat inside a run.

## Classic (endless solo)

- 5 questions per level, 3 lives (cap 3). Wrong answer or timeout −1 life. 0 lives → game over (revive window).
- Level score = `100 × level × average multiplier` (half-up). Multiplier per question: 1.0, ×1.2 from a 3-streak,
  ×1.5 from a 5-streak; wrong answers count 1.0 and reset the streak; the streak carries across levels. TEXT combo is
  presentation only (`classic.textComboScores=false`).
  - Fixture: level 1 all correct = 118 (1, 1, 1.2, 1.2, 1.5); level 2 all correct = 300; ✓✗✓✓✓ = 104.
- Difficulty quota and time per question by stage (`classic.stages`), starting with 4 EASY + 1 NORMAL.
- Caps: level 60, 300 questions, 4 hours per run, 10 min idle → run ends.
- Checkpoint chest every 3 levels: 60 coins + 30 no-damage + 30 if a 5-streak was reached + 30 if fast (answered
  within 40 % of the limit). Chests count against the daily chest cap (see ECONOMY).
- Revive: up to 2 paid revives per run, 30 gems (+2 lives) then 60 gems (full lives), streak kept; must be used within 120 s of death. Since 2026Q4 a rewarded ad can revive once, only at the first death and once per day: +1 life, streak reset. Revive, finish and timeout race safely (row lock + revision).
- "Pure" = a run with no revive of any kind (paid or ad). Since 2026Q4 the public classic leaderboard lists PURE runs only; revived runs still count for personal history and stats.

## Topic (10-question sets)

- 10 questions; time by mode and difficulty (MC 20/15/15 s, TEXT 25/30/35 s for EASY/NORMAL/HARD).
- Stars at 60 / 80 / 100 % correct. First clear and first 3-star give coins once per topic × difficulty
  (10/15/25 and 30/45/75).

## PvP scoring (launch-v1, rooms and ranked MC), 10 questions

|                | MC                                   | TEXT quiz rooms      |
| -------------- | ------------------------------------ | -------------------- |
| Time limit     | 15 s                                 | 20 s reference       |
| Base (correct) | 1,000                                | 1,000                |
| Speed bonus    | +150 <2.5 s, +100 <10 s, +50 <13 s   | +100 <8 s, +50 <16 s |
| Combo bonus    | +50 at streak 3–4, +100 at streak 5+ | none                 |
| Final bonus    | Q10 correct +1,000, Q9 ordinary      | last correct +300    |
| Max total      | 13,200                               | 11,300               |

All bonuses are additive: the last correct MC answer doubles its 1,000-point base only. A wrong answer, timeout or PASS scores zero and resets the streak.
The top speed bucket ends at 2,500 ms (exclusive); the last question pays at most 2,250 points.
Equal totals are a draw; there is no elapsed-time tie breaker or catch-up subsidy. Enumerating all
1,024 binary correctness patterns with minimum and maximum speed awards proves that a player
can win with one fewer correct answer, but not with two fewer (six fast correct answers can
exactly tie eight slow correct answers at 8,200 in the extreme). Example: eight correct with
100 speed and 500 combo points earns 8,600, while seven consecutive fast answers ending
on Q10 earn 9,450. The canonical 20,000-match, 600 ms additive network gap is 4.47 percentage
points (5.00 gate); the earlier +300 ending had a 4.59-point gap. The initially proposed 4/8/12-second buckets yielded 7.03 and were discarded.
This modeled result is not physical-device or network acceptance.

The launch release uses `ranked.scoringVersion=launch-v1` and configurable `pvp.mc` and
`pvp.text` fields. Clear legacy `climaxTenths` arrays when publishing fixed final bonuses;
the configuration validator rejects stacking them. Explicit older releases keep their
pinned rules, including fairness-v1, and the ranked version switch is allowed only between
seasons. Deploying code does not activate a content release. The separate Quiz Duel clock
and Elo settlement rules are unchanged.

A match is valid for rewards when each player answered ≥ 60 % of questions; rewards against
the same opponent are limited to 2 per day.

## Rooms

2–12 players, host-configured question count (10/15/20/30), time limits from an allow-list, independent optional
combo and final bonus, and optional text speed bonus. Lobby TTL 10 min, host transfer after 30 s offline, 30 s reconnect grace,
3 s countdown and 3 s reveal. The first valid answer per player counts; the server broadcasts `PLAYER_LOCKED` (no
answer content; at once in 1v1, in 200 ms batches in larger rooms) and reveals only after all answered or the deadline passed. TEXT rooms put the speed buckets at
32 %/64 % of the chosen time (`room.textSpeedReferenceMs` = 25 s reference), MC rooms scale thresholds from the 15-second launch reference. The flat final bonus always applies only to the last question, regardless of room length.
Optional pressure trial (off by default, `room.pressure.enabled` plus the host's opt-in): 1v1 rooms only; the first
non-PASS submission of a question, right or wrong, moves the deadline once to
`min(original, max(start + minElapsedMs, received + remainingMs))` (defaults 12 s and 8 s) and sends
`DEADLINE_REVISION`; speed buckets keep the original time.
Emotes: 6 ids, 3 s cooldown, 12 per match, only in lobby and reveal phases.

## Ranked

- Queue opens per schedule (MC always; TEXT 20:00–23:00 Asia/Taipei by default) and only when the active release has
  enough unique ranked-eligible questions (`rankedReady`), and every weighted category and difficulty has as many
  fact families as one match may ask of it (the planner fills those quotas exactly). Thinner slices only warn.
- Matchmaking: ±100 rating, widened by 100 every 10 s up to ±400; avoids an immediate rematch; after 60 s the player
  is asked to keep waiting or cancel. Optional [adaptive AI opponents](adr/0047-ranked-rivals.md) require player consent. Human pairings take priority. The default offers multiple-choice practice only. An explicit release switch can disable it. Practice does not change Elo, XP, coins, qualification or streaks.
- Elo: initial 1000, K 32, floor 0 (ADR 0006). An even 1000 vs 1000 win → 1016 / 984.
  Season 60 days; soft reset `1000 + round((r − 1000) × 0.4)`. A match settles in the season it started in.
- Points for how a match was played (`rating.performance`, `packages/game-engine/src/ranked-score.ts`) are added to Elo:
  win streak of 3 / 5 / 8 → +2 / +4 / +6; at least 60% of right answers in the first third of the clock → +3;
  accuracy ≥ 90% → +3, < 40% → −2; a win by ≥ 1.5× → +2; ending a rival's streak → +3; a loss within 10% → +3;
  leaving → −8. The extra is limited to ±10 and only a quarter of a positive extra counts from Diamond up. A win always gains and a
  loss always costs at least 1. The first 5 games of a season move 1.5× as fast. The receipt lists every part.
- Each tier below Master has three divisions (III, II, I). Dropping below a threshold demotes at once.
- Season rewards (`rewards.season`, `docs/ECONOMY_CATALOG.md`): written at the rollover for the highest tier reached,
  after at least 10 games, and opened once by the player.
- A player who stays when the opponent leaves keeps the win, the medals and the first-win bonus.
- Tiers: Bronze < 900 ≤ Silver < 1100 ≤ Gold < 1300 ≤ Platinum < 1500 ≤ Diamond < 1700 ≤ Master < 1900 ≤ Grandmaster;
  Legend = top 100 with ≥ 20 games.
- Leaving, or staying disconnected past the 30 s grace, abandons the match: the abandoning player loses and the match
  ends when fewer than 2 players remain. If a player never shows up or the question plan cannot be built, the match
  is NO_CONTEST; ABORTED and NO_CONTEST change no rating and pay no rewards.

## Open items for the Owner

- Launch-v1 passed the existing canonical RTT simulation gate; representative device/network acceptance remains open.
- All numbers above are defaults from the candidate plan; they become binding only after T00-10 sign-off.

## 2026Q4 changes

- Topic public leaderboard removed (`BOARD_REMOVED`); topic stars, progress and rewards are unchanged.
- Ranked: beating an opponent on a win streak of 3 or more pays +20 柯基幣 once per match.
- Out of 靈感 is never a dead end: the app offers an ad recharge (+2), the free modes (ranked, rooms), exchange and the
  store. See [ECONOMY_REWORK_2026Q4.md](ECONOMY_REWORK_2026Q4.md).
