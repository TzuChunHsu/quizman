# ADR 0033: Friends, permanent friend codes and the 好友集結大作戰 referral campaign

Status: accepted (Owner 2026-12-18: "verify the suggestions, adopt what is worth it"). Ships dark: `flags.friends` and
`flags.referrals` default to off and migration 0059 is applied locally and in CI only until the Owner authorizes the
hosted migration. Reward campaigns stay DRAFT until activated through the approval flow.

## Context

Players can play rooms with friends but cannot keep a friend list, see who is online or invite a friend directly.
Growth needs a referral mechanism that cannot be farmed with throwaway accounts, pays rewards exactly once and is
fully operable by a single Owner from the CMS.

## Decision

1. **One permanent code per player** doubles as the friend code and the referral code. 8 characters, 31-symbol
   alphabet, Web Crypto randomness with rejection sampling, immutable table, never reused.
2. **Friend graph in the Game DB** (`friend_requests`, `friendships` stored once per pair, `presence`,
   `social_settings`, `friend_invitations`), all under FORCE RLS with only the API role allowed. Blocking ends every
   social link in the same transaction.
3. **Referral binding is explicit and final.** Preview names the inviter; bind needs `confirm: true` and an
   Idempotency-Key; self, reverse pairs and cycles are refused; the window is the first 7 days after joining.
4. **Qualification is computed by the server** from settled games on distinct Taipei days, for linked accounts only.
5. **Rewards are mails, not direct grants.** Each reward names a published mail campaign with its own budget
   (汪鑽 allowed since 2026-12-23, only with a 汪鑽 budget); a unique reward row per campaign, player and key makes double payment impossible; payment still goes through
   the existing mail claim and wallet.
6. **Velocity review.** Above a per-campaign daily binding count, qualifications wait for an operator decision.
7. **Admin flow.** Activation needs two approvals (protected confirmation in Single Operator Mode); suspend and end are
   immediate; resume and review approval need one approval. Every step is audited.
8. **Links.** `/f/CODE` on the invite domain is display-only and registered for Universal Links and App Links.

## Consequences

- No new dependency. QR codes and a clipboard button are deferred (see `docs/SOCIAL_SYSTEM.md`).
- The `social` job step prunes expired requests, invitations and presence, backfills codes and evaluates pending
  bindings (200 per run).
- Rollback: turn off the two flags or runtime flags; the tables stay and nothing else reads them.
