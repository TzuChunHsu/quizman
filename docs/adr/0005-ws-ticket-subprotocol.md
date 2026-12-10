# ADR 0005 — WebSocket ticket transport

Status: proposed · Date: 2026-12-10 · Plan refs: §04, T04-01

## Decision

`POST /v1/rooms` / `/rooms/join` / matchmaking return a 60-second signed ticket bound to user, room and role. The
client opens the socket with `Sec-WebSocket-Protocol: ka.v1, t.<ticket>`; `?ticket=` is a fallback for clients that
cannot set subprotocols. The realtime Worker verifies the ticket before forwarding to the DO; the room code alone
never grants membership.

## Consequences

Tickets stay out of most access logs; expired or foreign tickets are rejected before the DO wakes.
