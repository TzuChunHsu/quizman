# ADR 0025 — Ranked network-quality limit (off by default)

Status: implemented, **off by default; turning it on is an Owner decision** · Date: 2026-12-12 · Refs: Owner spec 2026-12-12 §11, KI-FAIR-01, [ADR 0009](0009-rtt-fairness-gate.md), T05-07

## Context

The fairness gate is a win-rate gap of at most 5 percentage points between two equally skilled players when one has
600 ms of extra network delay. The model in `reports/simulation.md` (seed 20261209, 20,000 matches per cell; a model,
not player data) still misses it for the rules in use:

| Extra delay | MC full (v1.1 additive) | TEXT final ×1.5 (v1.5) |
| ----------- | ----------------------- | ---------------------- |
| 100 ms      | 1.21 pp                 | 0.45 pp                |
| 300 ms      | 2.44 pp                 | 1.93 pp                |
| 400 ms      | 3.54 pp                 | 2.98 pp                |
| 600 ms      | **5.39 pp**             | **5.20 pp**            |

The Owner spec says that when the gate is not met, a configurable network-quality limit is added, off by default, and
listed as a decision. Scoring rules are Owner-confirmed and stay unchanged. The plan forbids crediting a
client-reported delay, so there is no latency compensation.

## Decision

`matchmaking.maxRttMs` in the release config. `0` (the default, and the value every stored release reads) means off.
Allowed values when on: 150–2000 ms.

When it is on, the ranked queue measures each player's round trip itself:

1. A `QUEUE_STATUS` frame carries a random 16-character nonce (`probe`). The queue keeps the nonce and the time it sent
   it on the socket.
2. The client echoes the nonce in `PING.probe` as soon as it arrives. The queue records `now − sent` as one sample.
   A wrong, replayed or late nonce (over 10 s) is ignored. The client sends no time of its own, so it cannot claim a
   faster network; answering late only hurts itself.
3. The queue keeps the newest 3 samples per ticket and refreshes one on every 15-second keep-alive PING.
4. Only tickets with three samples whose median is within the limit are paired. A ticket with an incomplete window waits. A ticket over the
   limit stays in the queue, gets one `QUEUE_STATUS { status: 'NETWORK_SLOW', rttMs, limitMs, suggest: ['FRIEND_ROOM'] }`
   and is paired automatically if its network improves.

Friend rooms and solo play are never limited.

## Consequences

- With the limit off, nothing changes (tests cover this). Old app builds ignore the probe and keep working while the
  limit is off. **With the limit on, an app build older than this change never answers a probe and cannot be paired**,
  so turn it on only after the new build is the minimum supported version.
- The round trip is measured to the queue's Durable Object, not to the match room. Both run on Cloudflare, usually
  near each other; this is an approximation that needs a real-network check (T05-07).
- Suggested value if the Owner turns it on: 400 ms, where both rule sets are under 3.6 pp in the model. The measured
  round trip includes both directions, so it is stricter than the model's one-way delay.
- Code: `packages/game-engine/src/elo.ts` (`networkVerdict`, `medianRtt`), `services/realtime/src/matchmaker-core.ts`,
  `services/realtime/src/matchmaker-do.ts`, `apps/mobile/src/lib/ws.ts`, `apps/mobile/app/ranked.tsx`. Tests in
  `matchmaker-core.test.ts`, `matchmaker-do.test.ts` and the mobile `logic.test.ts`.
