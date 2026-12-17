# Ranked fairness revalidation

Status: local engineering evidence. The 600 ms scoring acceptance gate is **not** closed.

## Queue admission

With the optional server-measured network limit enabled, the queue now requires all three probe samples before
admission. The prior implementation could form a room as soon as one favorable sample arrived, despite the sampler
still gathering its three-observation window. A Durable Object regression sends an 80 ms first sample and subsequent
600 ms and 620 ms echoes. At a configured 400 ms limit, an alarm after either of the first two samples must not form
a room, and the complete 600 ms median must emit `NETWORK_SLOW`. It failed by creating a room on the first sample
before the fix. The limit remains off by default; scoring, the 5.00 pp target and friend-room admission are unchanged.

## Original gate, unchanged

Run from `packages/game-engine`:

```sh
node --import tsx src/sim/cli.ts --matches 20000 --seed 20261209 --out /tmp/quizman-ranked-baseline.md
cmp ../../reports/simulation.md /tmp/quizman-ranked-baseline.md
```

The original report reproduced byte for byte. With 600 ms extra modeled **one-way** arrival delay, current rules
gave a 5.39 pp multiple-choice gap and a 5.20 pp text gap. The queue probes measure **round trip** to the queue Durable
Object; filtering admissions with those probes does not prove that scoring passes the original 600 ms model.

## Simulation-only sensitivity

Five independent seeds (20261209–20261213), 20,000 matches per seed and variant, equal base accuracy 72%, median
think times 5,500 ms (multiple choice) and 8,800 ms (text), A = 0 and B = 600 ms. Within each mode and seed, candidates
use the same random stream (`seed-shared-answerMode` passed to `rttGap`). The same-skill tie and answer-count checks
use a single separate equal-delay 20,000-match run (`20261209-quality-answerMode` passed to `simulatePvp`). This is an
exploratory robustness check, not a replacement for the original seed or the acceptance gate.

| Rules                                     | Mean gap |   Seed range | Equal-delay ties | More-correct win rate |
| ----------------------------------------- | -------: | -----------: | ---------------: | --------------------: |
| Multiple choice, current                  |  3.75 pp | 2.93–4.57 pp |            0.76% |                99.26% |
| Multiple choice, speed bonuses 150/75/0   |  3.17 pp | 2.39–4.02 pp |            0.46% |                99.26% |
| Multiple choice, final question 1.5× only |  3.88 pp | 3.45–4.68 pp |            0.97% |                99.69% |
| Multiple choice, no scoring Climax        |  3.97 pp | 3.67–4.50 pp |            1.65% |                99.57% |
| Text, current                             |  4.25 pp | 3.70–4.88 pp |            2.44% |               100.00% |
| Text, speed disabled                      |  1.62 pp | 1.19–2.30 pp |           13.11% |               100.00% |

The estimates vary across random streams. Narrower multiple-choice speed bonuses look promising in this model;
disabling text speed trades off a substantially higher draw rate. Neither change is applied or approved. Real
acceptance still needs a controlled latency matrix, jitter/loss and reconnect, and physical-device validation of
the route from queue to scored match. Keep ADR 0009 and the original gate open.
