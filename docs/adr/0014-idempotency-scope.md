# ADR 0014 — Scope of the Idempotency-Key rule (invariant 6)

Status proposed, **needs Owner decision**. Relevant to T02B-04, T03-02 and KI-REV-04.

## Context

AGENTS.md invariant 6 says "Mutating player endpoints require `Idempotency-Key`". The code requires the header on
the six routes that move value. The other mutating routes use different safeguards or none. The audit compared them
route by route (`services/api/src/routes/player.ts`).

| Route                                                                                                                                               | Protection today                                                                          |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `POST /v1/solo/runs`, `…/revive`, `…/finish`, `…/cancel`, `/credits/exchanges`, `/shop/purchases`                                                   | `Idempotency-Key` header; same key + different payload → `IDEMPOTENCY_CONFLICT` (tested)  |
| `POST …/answers`                                                                                                                                    | body `requestId` plus a unique (run, question) answer; retry returns the stored judgement |
| `POST …/next`                                                                                                                                       | `expectedRevision` compare-and-set; a retry returns the open question                     |
| `POST /solo/entry-quotes`, `/credits/exchange-quotes`, `/shop/quotes`                                                                               | creates a short-lived quote only; spending it is idempotent                               |
| `PATCH /me/settings`, `POST /me/equipment`, `/me/delete`, `/rooms/join`, `/rooms/:id/leave`, `DELETE /matchmaking`, `/blocks`, `DELETE /blocks/:id` | naturally idempotent (setting a state twice has the same result)                          |
| `POST /me/nickname`                                                                                                                                 | cooldown; a retry may get `RATE_LIMITED` although the first call succeeded                |
| `POST /rooms`, `/matchmaking/tickets`                                                                                                               | one activity per user; a retry after a lost response may get `CONFLICT`                   |
| `POST /reports`, `/support`                                                                                                                         | rate limit only; a retry can create a duplicate report or ticket                          |

No route outside the first row can create or move money, credits, items or rating.

## Options

1. **Narrow the wording (recommended).** Invariant 6 becomes: "Player endpoints that change balances, credits,
   inventory or run outcome require `Idempotency-Key`; run state-machine steps use `requestId` or revision CAS;
   other mutations must be naturally idempotent or rate-limited." Add tests that replay `/rooms`,
   `/matchmaking/tickets`, `/reports` and `/support` after a lost response and check the result is the same object,
   not an error or a duplicate.
2. **Header everywhere.** Apply `withIdempotency` to every mutating route. The client already sends a key on
   value-changing calls; it would need keys for the rest. It costs one row per request in `ops.idempotency_keys` and adds
   no protection to the CAS-based steps.

## Decision

Pending. Until the Owner decides, the six value-changing routes keep the header requirement and KI-REV-04 stays open.
The revive request no longer carries a client price (`ReviveReqZ` is strict), which closes the invariant 1 part.
