# ADR 0008 — Joining by room code

Status: proposed · Date: 2026-12-10 · Plan refs: §04, T04-01, T04-10

## Decision

Players may join a private room with its 6-character code (alphabet without ambiguous characters, generated with Web
Crypto rejection sampling) **or** with the high-entropy invite token from a share link (stored only as SHA-256).
Code joins are limited to 20/min per user; blocked users get `ROOM_NOT_FOUND` (no oracle).

## Consequences

Typing a code works without links; enumerating 31⁶ ≈ 8.9×10⁸ codes at 20/min is impractical. If abuse appears, a
feature flag can require the invite token.
