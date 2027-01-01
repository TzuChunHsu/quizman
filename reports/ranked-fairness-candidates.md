# Ranked fairness: offline candidates for the 600 ms gate

**Not a release decision.** Current MC and TEXT rules miss the canonical 600 ms gate (5.39 and 5.20 percentage points, respectively). The gate remains an absolute gap of at most 5 percentage points. No active scoring, release config, eligibility threshold, or historical report was changed.

## Reproduce

From `packages/game-engine`, using the repository's pinned dependencies:

```sh
node --import tsx src/sim/cli.ts --seed 20261209 --matches 20000 --out /tmp/quizman-baseline.md
cmp /tmp/quizman-baseline.md ../../reports/simulation.md
```

The script that printed the candidates is in [docs/ARCHIVE.md](../docs/ARCHIVE.md); `ranked-fairness-gate.test.ts` reruns the canonical samples.

The comparison uses the existing correctness, difficulty and human-response model and actual scoring code. Each candidate shares the same deterministic samples with its corresponding baseline. The canonical inputs use the unchanged `20261209-rtt-<baseline name>-<delay>` seed labels (20,000 matches per cell). The separately fixed `20261216-confirm-<baseline name>-<delay>` labels use 200,000 matches per cell and give an approximate 95% CI for the mean signed outcome (+1 win A, −1 win B, 0 draw). That interval captures sampling uncertainty under this model, not model error or real network uncertainty. The 0 ms case is an additional control.

- **MC:** Only reduce speed bonuses from `[200, 100, 0]` to `[150, 75, 0]`. Combo and climax are unchanged.
- **TEXT:** Only move speed thresholds from 8/16 seconds to 12/17 seconds. The 20-second deadline, speed bonuses and final multiplier are unchanged.

## Results

| Rule set | Extra delay (ms) | Canonical gap (pp) | Canonical gate | Independent gap (pp), 95% CI | Independent A/B/draw (%) |
|---|---:|---:|---|---:|---:|
| MC full (v1.1 additive) | 0 | -0.01 | PASS | 0.22 ± 0.44 | 49.77 / 49.55 / 0.68 |
| MC full (v1.1 additive) | 100 | 1.21 | PASS | 0.06 ± 0.44 | 49.67 / 49.60 / 0.73 |
| MC full (v1.1 additive) | 300 | 2.44 | PASS | 1.96 ± 0.44 | 50.63 / 48.67 / 0.70 |
| MC full (v1.1 additive) | 400 | 3.54 | PASS | 2.51 ± 0.44 | 50.91 / 48.39 / 0.70 |
| MC full (v1.1 additive) | 600 | 5.39 | FAIL | 3.76 ± 0.44 | 51.53 / 47.77 / 0.71 |
| MC candidate 150/75/0 | 0 | 0.13 | PASS | 0.22 ± 0.44 | 49.92 / 49.70 / 0.38 |
| MC candidate 150/75/0 | 100 | 1.13 | PASS | -0.10 ± 0.44 | 49.74 / 49.84 / 0.42 |
| MC candidate 150/75/0 | 300 | 2.15 | PASS | 1.62 ± 0.44 | 50.61 / 49.00 / 0.39 |
| MC candidate 150/75/0 | 400 | 3.13 | PASS | 2.05 ± 0.44 | 50.84 / 48.78 / 0.38 |
| MC candidate 150/75/0 | 600 | 4.66 | PASS | 3.16 ± 0.44 | 51.38 / 48.22 / 0.40 |
| TEXT final ×1.5 (v1.5) | 0 | -0.35 | PASS | 0.32 ± 0.43 | 48.96 / 48.64 / 2.41 |
| TEXT final ×1.5 (v1.5) | 100 | 0.45 | PASS | 0.45 ± 0.43 | 49.04 / 48.59 / 2.38 |
| TEXT final ×1.5 (v1.5) | 300 | 1.93 | PASS | 1.73 ± 0.43 | 49.67 / 47.94 / 2.39 |
| TEXT final ×1.5 (v1.5) | 400 | 2.98 | PASS | 2.76 ± 0.43 | 50.19 / 47.43 / 2.38 |
| TEXT final ×1.5 (v1.5) | 600 | 5.20 | FAIL | 3.64 ± 0.43 | 50.63 / 46.99 / 2.38 |
| TEXT candidate 12s/17s | 0 | -0.33 | PASS | 0.22 ± 0.43 | 48.49 / 48.27 / 3.24 |
| TEXT candidate 12s/17s | 100 | 0.24 | PASS | 0.27 ± 0.43 | 48.51 / 48.24 / 3.25 |
| TEXT candidate 12s/17s | 300 | 1.56 | PASS | 1.09 ± 0.43 | 48.92 / 47.83 / 3.26 |
| TEXT candidate 12s/17s | 400 | 2.55 | PASS | 1.94 ± 0.43 | 49.40 / 47.46 / 3.15 |
| TEXT candidate 12s/17s | 600 | 4.03 | PASS | 2.39 ± 0.43 | 49.61 / 47.23 / 3.16 |

| Rule set | Equal-delay draw (%) | 600 ms draw (%) | More-correct wins (%) | Q8 leader loses (%) | Mean absolute score gap | Max observed score |
|---|---:|---:|---:|---:|---:|---:|
| MC full (v1.1 additive) | 0.56 | 0.82 | 99.28 | 17.75 | 2808 | 16600 |
| MC candidate 150/75/0 | 0.39 | 0.48 | 99.35 | 17.98 | 2765 | 16175 |
| TEXT final ×1.5 (v1.5) | 2.46 | 2.38 | 100.00 | 15.67 | 1739 | 11450 |
| TEXT candidate 12s/17s | 3.36 | 3.11 | 100.00 | 15.21 | 1763 | 11500 |

The two candidates pass the 600 ms canonical gate in this model while preserving guard metrics for draws, accuracy and comebacks. The larger confirmation sample also puts the current rules below the numerical limit under its assumptions; that **does not replace** the failed canonical result. The candidate does not receive credit for matches it declined to run.

## Runtime scope and release gate

The server measures time from opening to authoritative receipt. A modeled 600 ms additive penalty is not the queue Durable Object's measured round trip. Do not halve it, substitute RTT, or use client clocks for scoring. A score in the model does not prove the target network path, image readiness, IME behavior, or real retransmissions. Run the real-device and network acceptance in the target Taiwan market with both formats before enabling affected ranked queues.

The local room tests validate the candidate values through the release schema, score actual MC/TEXT room submissions, verify that a later config does not change an active match's rules, and reject late submissions. They do not activate either candidate. Existing PvP reference config also supplies friend-room rules; directly changing those references in a shared release would affect more than ranked. A rollout requires an approved new ranked ruleset/season and either ranked-specific overrides or explicit approval for the friend-room changes. Keep current settings and existing pinned matches unchanged.

### Versioned implementation

The optional, globally approved release property `ranked.scoringVersion: fairness-v1` selects these exact candidate rules in ranked plans and rooms. An omitted property retains the stored legacy rules and release hash. Unknown names fail validation. Friend rooms keep using the existing PvP references. The option is not added to defaults or seeded releases.

Activating a release whose ranked scoring version differs from the current release is rejected while a ranked season is running. A version switch must be made between seasons, before the next season has been created; activation and season rollover serialize on the same database lock. Rollback to a different scoring version follows the same rule. Existing plans continue to use their pinned release. This code does not authorize the release or replace real-network acceptance.
