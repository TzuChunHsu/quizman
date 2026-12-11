# API specification (v1)

Implementation: `services/api/src/routes/*.ts`. Request/response schemas: `packages/shared/src/contracts/api.ts` and
`ws.ts` (zod). Routes are mounted at `/`, `/v1`, `/internal` and `/webhooks`.

## Conventions

- Envelope: `{ "data": …, "error": null | { code, message, details }, "request_id": "…", "server_time": "ISO" }`.
- Auth: `Authorization: Bearer <Supabase access token>`. The server derives the user; bodies never carry user ids,
  scores, balances, prices or roles.
- Mutations: `Idempotency-Key` header (8–64 chars `[A-Za-z0-9_-]`). Same key and payload → stored response; same
  key and different payload → `IDEMPOTENCY_CONFLICT`.
- Client version gate: `X-Client-Version` below `global.minClientVersion` → `CLIENT_TOO_OLD` (426,
  `details.minClientVersion`); `X-Protocol` below `global.minProtocol` → `CLIENT_TOO_OLD`; an `X-Protocol` that is not a
  whole number → `VALIDATION_FAILED`. A missing header is not checked. Runs keep the rules of the release they started
  under; a quote from an earlier release → `QUOTE_EXPIRED`.
- `POST /rooms/join`: 20 per user per minute and 60 per network address per minute (`CF-Connecting-IP`, stored only
  as a hash) → `RATE_LIMITED` with `details.retryAfterMs`.
- Banned users can only use GET routes, `/me/delete` and `/support`.
- Body size: `/v1/*` bodies over 16 KB and `/webhooks/*` bodies over 64 KB → `VALIDATION_FAILED` with
  `details.maxBytes`, before the body is parsed. Internal routes are HMAC-signed and use the platform limit.
- Error codes (`packages/shared/src/contracts/errors.ts`): UNAUTHORIZED, FORBIDDEN, NOT_FOUND, VALIDATION_FAILED,
  INVALID_STATE, EXPIRED, RATE_LIMITED, CONFLICT, INSUFFICIENT_FUNDS, INSUFFICIENT_PLAY_CREDIT, POOL_UNAVAILABLE,
  QUOTE_EXPIRED, PRICE_CHANGED, ACTIVE_RUN_EXISTS, DAILY_LIMIT, RESERVE_CAP, MODE_DISABLED, MAINTENANCE,
  CLIENT_TOO_OLD, REFUND_ALREADY_APPLIED, IDEMPOTENCY_CONFLICT, ANSWER_MODE_MISMATCH, INVALID_ANSWER_PAYLOAD,
  MEDIA_UNAVAILABLE, ALREADY_OWNED, GUEST_NOT_ALLOWED, QUEUE_CLOSED, ROOM_FULL, ROOM_NOT_FOUND, BANNED,
  SIGNATURE_INVALID, INTERNAL, TEMPORARY_UNAVAILABLE.

## Public (no auth)

| Method | Path                                                      | Notes                                                                                                                                                      |
| ------ | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/health`                                                 | liveness                                                                                                                                                   |
| GET    | `/v1/config`                                              | active `releaseId`, `configHash`, public config subset (never private keys)                                                                                |
| GET    | `/v1/media/:key?exp&sig`                                  | HMAC-signed, expiring media URL                                                                                                                            |
| GET    | `/v1/leaderboards/ranked`, `/classic`, `/topics/:topicId` | cached 30 s, page size 50, no user ids; ties keep a fixed order (ranked: user id; classic and topic: earlier best, then user id), so every place is unique |

## Player (`/v1`, Bearer)

| Area             | Routes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Profile          | `GET /me`, `PATCH /me/settings`, `POST /me/nickname` (10/h, cooldown 24 h), `POST /me/delete` `{confirm:"DELETE"}`, `GET /me/history` (`type`, `mode`, `answerMode`, `seasonId`, `limit` ≤ 50, cursors `runsBefore` / `matchesBefore`), `GET /me/ranked`, `GET /me/leaderboard-rank` (`board` = `ranked` \| `classic` [`kind`] \| `topic` [`topicId`, `difficulty`], `answerMode`; own place with the public board's filters and tie order, `entry: null` when not on it), `GET /me/stats`, `GET /me/achievements` (adds `showcase` ids in the player's order and `showcaseSlots`), `PUT /me/showcase` `{awardIds}` (at most 3 of the player's own unlocked achievements, no repeats; otherwise `VALIDATION_FAILED` with `details.invalid` or `details.max`), `POST /me/equipment` |
| Mailbox          | `GET /me/mail`, `GET /me/mail/unread-count`, `GET /me/mail/:mailId`, `POST /me/mail/:mailId/read`, `POST /me/mail/read-all`, `POST /me/mail/:mailId/claim` and `POST /me/mail/claim-all` (Idempotency-Key), `POST /me/mail/:mailId/archive`; see [OFFICIAL_MAIL.md](OFFICIAL_MAIL.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Home and content | `GET /home`, `GET /topics`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Solo             | `POST /solo/entry-quotes`, `POST /solo/runs`, `GET /solo/runs/active`, `GET /solo/runs/:runId` (a finished run includes its stored `settlement` breakdown), `POST /solo/runs/:runId/next` (opens one question with its deadline), `…/answers` (120/min), `…/revive`, `…/finish`, `…/cancel`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Credits          | `GET /credits`, `POST /credits/exchange-quotes`, `POST /credits/exchanges`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Shop             | `GET /shop`, `POST /shop/quotes`, `POST /shop/purchases`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Rooms            | `POST /rooms` (10 per 10 min) → `{roomId, code, settings, inviteUrl, inviteExpiresAt, expiresAt, ws:{url, ticket, protocol}}`; `POST /rooms/join` `{code, inviteToken?}` (20/min; an expired link token → `FORBIDDEN` with `reason: INVITE_EXPIRED`, the bare code still works until `expiresAt`); `POST /rooms/:roomId/leave`                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Ranked           | `POST /matchmaking/tickets` `{answerMode}` (30 per 10 min) → queue ticket; `DELETE /matchmaking`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Safety           | `POST /reports` (20/h), `POST /blocks`, `DELETE /blocks/:userId`, `POST /support` (10/day)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

Solo answer body (REST): `{questionId, variantId, requestId, answerMode, expectedRevision}` plus `optionId` (MC) or
`action: "SUBMIT"|"PASS", answerText?` (TEXT). The response reveals correctness, the official answer and the
explanation only after judging. Another user's run id returns 404 (tested).

## Webhooks

`POST /webhooks/revenuecat` — `Authorization` compared in constant time; stored in the inbox, then processed.

## Internal (HMAC-signed, see ADR 0004)

| Key           | Routes                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| publish (CMS) | `POST /internal/releases/validate`, `POST /internal/releases/publish`, `POST /internal/releases/activate`, `GET /internal/releases`, `POST /internal/admin/actions`, `POST /internal/admin/actions/:requestId/decisions`, `GET /internal/ops/projection?after=`, `GET /internal/ops/pool-health`, `POST /internal/mail/drafts`, `GET /internal/mail/campaigns/:campaignId` (admin actions add `mail_publish`, `mail_cancel`) |
| service (DOs) | `GET /internal/configs/:releaseId`, `GET /internal/configs-active`, `POST /internal/match-plans`, `POST /internal/settlements`, `POST /internal/reservations/release`, `POST /internal/reservations/match`, `POST /internal/rooms/:roomId/status`                                                                                                                                                                            |

## WebSocket protocol v1 (realtime Worker)

Connect to `wss://<realtime>/rooms/:roomId/ws` or `/matchmaking/:answerMode/ws` (the URL returned by the API) with `Sec-WebSocket-Protocol: ka.v1, t.<ticket>`.
Envelope `{v:1, type, requestId, payload}`; max 8 KiB inbound.

- Client → server: `JOIN`, `READY {ready}`, `START`, `ANSWER {questionIndex, answerMode, optionId | action, answerText}`,
  `RESUME {lastSeq}`, `LEAVE`, `EMOTE {emoteId}`, `PING {clientTime}`.
- Server → client (each with `matchId`, monotonically increasing `seq`, `serverTime`): `SNAPSHOT`, `LOBBY`,
  `MATCH_START`, `QUESTION` (no answer key), `ANSWER_ACK`, `PLAYER_LOCKED`, `EMOTE`, `REVEAL`, `SCORE_DELTA`,
  `DEADLINE_REVISION`, `MATCH_END`, `PONG`, `ERROR`, `QUEUE_STATUS`, `MATCH_FOUND` (carries a room ticket),
  `ROOM_CLOSED`.
- After reconnecting, the client sends `RESUME` with its last seq and receives a `SNAPSHOT` (private to that player).
