# ADR 0015 — Ranked handoff and socket ownership

Status proposed. T04-01, T04-03, T04-05, T04-07, T05-01 and T05-V15-01. The Owner must separately approve the credential and activity-lock changes before rollout.

Use the same ranked availability checks when the API issues a queue ticket and when it converts a pair's reservations. The two locks convert together and keep a stable match ID across a retry. The matchmaker saves the pending handoff before using the API, initializes the same room on retries, and issues room tickets when both steps have succeeded. The configured ranking, rewards, match windows and rating formula continue to apply.

Bind proposed 30-second single-use WebSocket tickets to the authenticated session, lock and target. Keep the ticket in `Sec-WebSocket-Protocol` and store consumed IDs in the target Durable Object until expiry. Queue reconnect renews the ticket through the authenticated API. Room state and pending lock or settlement work are saved before broadcast. A late socket or lock callback carries the identity it originally acted on.

The former best-effort handoff could announce a match without two owned reservations. Keeping only an in-memory handoff would lose the match ID at eviction. The persisted handoff and API-side compare-and-set make retries refer to the original match. The same authenticated session can recover an unexpired match after a lost notification through the ranked entry route, which checks the RoomDO's membership before issuing a room ticket. A room that has not initialized yet returns a retryable response. The room's acceptance timeout still handles a player who fails to join within the configured window.

Validate on an isolated database with migration 0008, compatibility tests, and the local two-client smoke test. API and realtime changes are paired because the new Worker reads the new ticket version. Decisions about deployment sequencing, persisted pre-upgrade sockets, and the credential and activity policy belong in the Owner review.
