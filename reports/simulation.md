# Knowledge Arena — balance simulation report

Seed 20261209, 20000 matches per cell. Model: independent Bernoulli answers adjusted by difficulty mix 40/45/15,
log-normal think time, additive one-way RTT. **Not player data; does not prove fairness or retention.**

## Multiple choice (15s)

| Variant | Pairing | Tie | More-correct wins | Fewer-correct wins | Q8 leader loses | Mean |Δ| | Max |
|---|---|---|---|---|---|---|---|
| MC fixed 1000 | equal 72% | 20.71% | 100.00% | 0.00% | 1.74% | 1496 | 10000 |
| MC fixed 1000 | 85% vs 72% | 17.44% | 100.00% | 0.00% | 0.92% | 1716 | 10000 |
| MC fixed 1000 | fast-sloppy vs slow-accurate | 13.38% | 100.00% | 0.00% | 1.01% | 2118 | 10000 |
| MC speed | equal 72% | 3.66% | 100.00% | 0.00% | 11.80% | 1653 | 11400 |
| MC speed | 85% vs 72% | 2.60% | 100.00% | 0.00% | 7.95% | 1939 | 11700 |
| MC speed | fast-sloppy vs slow-accurate | 2.40% | 95.86% | 4.14% | 11.55% | 1920 | 12000 |
| MC speed+combo | equal 72% | 1.63% | 99.66% | 0.34% | 11.30% | 2534 | 14900 |
| MC speed+combo | 85% vs 72% | 1.23% | 99.74% | 0.26% | 8.54% | 3199 | 15100 |
| MC speed+combo | fast-sloppy vs slow-accurate | 0.85% | 97.55% | 2.45% | 10.38% | 2936 | 15400 |
| MC full (v1.1 additive) | equal 72% | 0.56% | 99.35% | 0.65% | 17.31% | 2818 | 16600 |
| MC full (v1.1 additive) | 85% vs 72% | 0.55% | 99.76% | 0.24% | 11.40% | 3514 | 16800 |
| MC full (v1.1 additive) | fast-sloppy vs slow-accurate | 0.57% | 96.16% | 3.84% | 15.26% | 3245 | 17200 |

RTT fairness (same skill, one-way RTT A vs B; gate: |gap| ≤ 5 pp):

| Variant | RTT A | RTT B | Win A | Win B | Draw | Gap (pp) |
|---|---|---|---|---|---|---|
| MC fixed 1000 | 0 | 100 | 39.22% | 40.02% | 20.77% | -0.80 |
| MC fixed 1000 | 0 | 300 | 39.81% | 39.52% | 20.66% | 0.29 |
| MC fixed 1000 | 0 | 400 | 39.48% | 39.41% | 21.12% | 0.06 |
| MC fixed 1000 | 0 | 600 | 39.89% | 39.23% | 20.88% | 0.66 |
| MC speed | 0 | 100 | 48.81% | 47.35% | 3.84% | 1.46 |
| MC speed | 0 | 300 | 50.29% | 46.07% | 3.65% | 4.22 |
| MC speed | 0 | 400 | 50.63% | 45.68% | 3.69% | 4.94 |
| MC speed | 0 | 600 | 52.74% | 43.89% | 3.37% | 8.86 |
| MC speed+combo | 0 | 100 | 49.61% | 48.66% | 1.73% | 0.96 |
| MC speed+combo | 0 | 300 | 50.02% | 48.39% | 1.58% | 1.63 |
| MC speed+combo | 0 | 400 | 50.11% | 48.22% | 1.67% | 1.89 |
| MC speed+combo | 0 | 600 | 51.30% | 47.09% | 1.62% | 4.21 |
| MC full (v1.1 additive) | 0 | 100 | 50.29% | 49.08% | 0.64% | 1.21 |
| MC full (v1.1 additive) | 0 | 300 | 50.91% | 48.47% | 0.62% | 2.44 |
| MC full (v1.1 additive) | 0 | 400 | 51.41% | 47.87% | 0.73% | 3.54 |
| MC full (v1.1 additive) | 0 | 600 | 52.29% | 46.89% | 0.82% | 5.39 |

## Text entry (20s)

| Variant | Pairing | Tie | More-correct wins | Fewer-correct wins | Q8 leader loses | Mean |Δ| | Max |
|---|---|---|---|---|---|---|---|
| TEXT final ×1.0 | equal 72% | 3.67% | 100.00% | 0.00% | 11.07% | 1659 | 11000 |
| TEXT final ×1.0 | 85% vs 72% | 2.83% | 100.00% | 0.00% | 7.87% | 1914 | 11000 |
| TEXT final ×1.0 | fast-sloppy vs slow-accurate | 0.00% | 100.00% | 0.00% | 13.54% | 1866 | 11000 |
| TEXT final ×1.5 (v1.5) | equal 72% | 2.46% | 100.00% | 0.00% | 15.19% | 1749 | 11500 |
| TEXT final ×1.5 (v1.5) | 85% vs 72% | 1.96% | 100.00% | 0.00% | 10.46% | 2009 | 11500 |
| TEXT final ×1.5 (v1.5) | fast-sloppy vs slow-accurate | 0.10% | 100.00% | 0.00% | 16.61% | 1986 | 11500 |

RTT fairness (same skill, one-way RTT A vs B; gate: |gap| ≤ 5 pp):

| Variant | RTT A | RTT B | Win A | Win B | Draw | Gap (pp) |
|---|---|---|---|---|---|---|
| TEXT final ×1.0 | 0 | 100 | 48.22% | 48.13% | 3.66% | 0.09 |
| TEXT final ×1.0 | 0 | 300 | 49.43% | 46.93% | 3.64% | 2.50 |
| TEXT final ×1.0 | 0 | 400 | 49.31% | 47.32% | 3.37% | 2.00 |
| TEXT final ×1.0 | 0 | 600 | 51.03% | 45.52% | 3.45% | 5.51 |
| TEXT final ×1.5 (v1.5) | 0 | 100 | 48.99% | 48.54% | 2.48% | 0.45 |
| TEXT final ×1.5 (v1.5) | 0 | 300 | 49.78% | 47.85% | 2.38% | 1.93 |
| TEXT final ×1.5 (v1.5) | 0 | 400 | 50.32% | 47.34% | 2.34% | 2.98 |
| TEXT final ×1.5 (v1.5) | 0 | 600 | 51.41% | 46.21% | 2.38% | 5.20 |

## Strength sensitivity (MC full rules)

| A accuracy | B accuracy | Win A | Win B | Draw |
|---|---|---|---|---|
| 0.72 | 0.72 | 50.42% | 48.91% | 0.66% |
| 0.78 | 0.72 | 62.17% | 37.12% | 0.71% |
| 0.85 | 0.72 | 75.73% | 23.58% | 0.69% |
| 0.95 | 0.6 | 96.31% | 3.48% | 0.20% |

## Economy (30 / 90 days, classic MC only, no revives, no IAP)

| Archetype | Days | Runs | Blocked by 靈感 | Checkpoint coins | Ranked coins | Coins→credits | Credits bought | End coins | Coins/day | Levels/run |
|---|---|---|---|---|---|---|---|---|---|---|
| casual | 30 | 60 | 0 | 360 | 0 | 0 | 0 | 360 | 12.0 | 0.97 |
| casual | 90 | 180 | 0 | 450 | 0 | 0 | 0 | 450 | 5.0 | 0.83 |
| regular | 30 | 240 | 0 | 2820 | 2500 | 0 | 0 | 5320 | 177.3 | 1.45 |
| regular | 90 | 720 | 0 | 11100 | 7060 | 0 | 0 | 18160 | 201.8 | 1.54 |
| expert grinder | 30 | 720 | 0 | 8730 | 7740 | 0 | 0 | 16470 | 549.0 | 5.54 |
| expert grinder | 90 | 2160 | 0 | 26100 | 23220 | 0 | 0 | 49320 | 548.0 | 5.39 |

Gates (plan §03.2, proposals pending Owner approval): MC same-skill tie < 5%; more-correct player wins ≥ 90% of
non-tied matches with different correct counts; same-skill RTT gap ≤ 5 pp. Failing cells → reduce Climax/Combo via ADR.
