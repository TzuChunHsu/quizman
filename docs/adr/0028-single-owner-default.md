# ADR 0028: Single-owner administration is the default (V7 §3)

Status: accepted (2026-12-17, Owner V7 specification)

## Context

QuizMan is operated by one Owner. The multi-approver rules (ADR 0027 for redemption, the large-payout path from
2026-12-11) made several actions impossible without a second person: starting a redemption campaign, compensation
over the daily budget, and every PROTECTED action waited 30 to 60 minutes. A single operator either could not act or
would have had to create a fake second staff account, which defeats the audit trail.

## Decision

- `OPERATING_MODE` defaults to `SINGLE_OWNER`. `MULTI_APPROVER` stays available for a future team.
- Level 1 (routine editing of drafts) needs no admin request.
- Level 2 (`CONFIRM`): server-built preview plus a typed confirmation phrase. No waiting period.
- Level 3 (`PROTECTED`): fresh TOTP at confirmation, preview, phrase, immutable audit, rolling 24-hour budget. No
  waiting period. Redemption activation (ADR 0027) is now Level 3 for the Owner alone; its campaign budget caps its
  payout.
- Over the budget (`TIMELOCK`): reward mail takes the existing large-payout path; compensation takes the new
  over-budget path (`OVER_BUDGET` in services/api/src/services/owner-mode.ts): TOTP at request and confirmation, a
  one-hour lock and a 24-hour ceiling validated at request and again at confirmation.
- Kill switches (disable, pause, withdraw, cancel) stay immediate in both modes.
- No fake approvers or approval rows are created. A self-confirmation is stored in `ops.owner_confirmations` and is
  never counted as an approval.

## Consequences

- One person can run every operation, with TOTP and audit evidence instead of a second signature.
- The redemption store-policy gate (iOS denied, Android only, codes off until the Owner enables
  `flags.customRedeem`) is unchanged; activation still fails closed on any policy problem.
- Raising a limit remains a reviewed code change.
