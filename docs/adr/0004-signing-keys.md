# ADR 0004 — Internal signing keys

Status: proposed · Date: 2026-12-10 · Plan refs: §06, T01-07, T01-11, T06-06

## Decision

Internal calls carry `X-KA-Timestamp` and `X-KA-Signature = HMAC-SHA256(ts.METHOD.path?query.sha256(body))`,
5-minute window. Two independent secrets:

- `PUBLISH_SIGNING_SECRET` — held only by the CMS hook; accepted only on `/internal/releases*`, `/internal/admin*`,
  `/internal/ops*`.
- `SERVICE_SIGNING_SECRET` — held by Durable Objects; accepted only on the DO-facing routes (configs, match plans,
  settlements, reservations, room status) and by the realtime `/internal/rooms/:id/init` endpoint.

Admin actor identity comes from `ops.staff` via the CMS user's `ka_staff_id`; the API re-checks role and approval
rules (approver ≠ requester) and never trusts a form-supplied actor.

## Consequences

A leaked CMS secret cannot settle matches or move rewards; a leaked DO secret cannot publish content or ban users.
Replay inside the window is limited by idempotency keys on every mutating internal route.
