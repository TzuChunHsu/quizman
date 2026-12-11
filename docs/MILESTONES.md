# Milestones (handoff D, NEW-PROF-04)

Definitions: `MILESTONES` in `packages/shared/src/achievements.ts`. Each family has ascending tiers; each tier is
reached once and stored in `game.player_awards` as `ms:<family>:<tier>` (`kind = 'MILESTONE'`).

| Family   | Metric (scope)  | Tiers                       |
| -------- | --------------- | --------------------------- |
| answered | questions (ALL) | 100, 500, 1000, 5000, 10000 |
| right    | correct (ALL)   | 50, 250, 1000, 5000         |
| exams    | games (ALL)     | 10, 50, 200, 1000           |
| ranked   | games (RANKED)  | 10, 50, 200                 |

- A settlement that jumps past several tiers unlocks each of them once.
- `GET /v1/me/achievements` returns each family with its current value, tiers reached and the next target.
- Rewards: none (`reward: null`) until the Owner approves amounts. Thresholds are proposals.
