# ADR 0009 — RTT fairness gate miss (needs Owner decision)

Status: proposed, **decision required** · Date: 2026-12-10 · Plan refs: §03, T00-04, T05-07

Update 2026-12-12: option 1 now exists as a config switch, off by default ([ADR 0025](0025-ranked-network-quality-limit.md)). The gate is still missed at 600 ms; the decision is whether and when to turn the limit on.

## Context

`reports/simulation.md` (seed 20261209, 20,000 matches per cell; a model, not player data) compares equal-skill
players where one has extra one-way RTT. The plan's gate is |win-rate gap| ≤ 5 pp.

| Variant                                         | RTT 0 vs 600 ms gap |
| ----------------------------------------------- | ------------------- |
| MC full (speed + combo + climax, v1.1 additive) | **5.39 pp** (fails) |
| MC speed + combo                                | 4.21 pp             |
| TEXT final ×1.5 (v1.5)                          | **5.20 pp** (fails) |
| TEXT final ×1.0                                 | 5.51 pp             |

At 100–300 ms every variant passes (≤ 4.22 pp).

## Options

1. Keep rules; matchmaking prefers similar RTT buckets and the 600 ms case is treated as out-of-region (no ranked).
2. Reduce MC climax to ×1.5 only on the final question, or narrow speed bonuses (200/100 → 150/75); re-simulate.
3. Disable speed bonus in TEXT ranked (`pvp.text.speedEnabled=false`).

The plan forbids crediting client-reported RTT, so no latency compensation is offered.

## Recommendation

Option 1 for launch plus real-network measurement (T05-07). Option 2 is config-only if measurements confirm the gap.
