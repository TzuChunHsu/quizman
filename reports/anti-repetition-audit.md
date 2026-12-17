# Anti-repetition audit (model)

Seed 20261217. Production selector, synthetic pool. **Not player data.**

## Solo: 60 consecutive Classic runs of 10 questions (EASY 4, NORMAL 4, HARD 2, at most 2 per category)

| Pool (categories × families per cell) | Layer 3 | In-run repeats | Recent-window picks (upper bound) | First repeat run | Latest possible | Unseen share | Max possible | Fallback runs (long-term / recent) |
|---|---|---|---|---|---|---|---|---|
| 8 × 15 | on | 0 | 0 | 30 | 31 | 57.7% | 60.0% | 31 / 0 |
| 8 × 15 | off | 0 | 0 | 23 | 31 | 54.2% | 60.0% | 0 / 0 |
| 8 × 40 | on | 0 | 0 | none | 81 | 100.0% | 100.0% | 0 / 0 |
| 8 × 40 | off | 0 | 0 | 24 | 81 | 83.8% | 100.0% | 0 / 0 |
| 6 × 4 | on | 0 | 11 | 6 | 7 | 12.0% | 12.0% | 0 / 55 |
| 6 × 4 | off | 0 | 11 | 6 | 7 | 12.0% | 12.0% | 0 / 55 |

## Rooms: 200 rooms of 10 questions, each player has seen a share of the pool

| Players | Seen share | Balanced imbalance | Naive imbalance | Balanced unseen | Naive unseen |
|---|---|---|---|---|---|
| 2 | 30.0% | 0.00% | 42.40% | 100.0% | 47.9% |
| 4 | 30.0% | 0.00% | 50.10% | 100.0% | 23.8% |
| 8 | 30.0% | 2.34% | 56.63% | 92.2% | 6.6% |
| 8 | 60.0% | 68.15% | 68.70% | 0.8% | 0.1% |

Recent-window picks count picks from the 200-exposure window while that difficulty still had enough families outside
it, ignoring the per-category cap, so they over-count on very small pools. Imbalance is the mean of
min(seen, players − seen) / (players / 2) over picks: 0% when everyone or no one has seen the family.
