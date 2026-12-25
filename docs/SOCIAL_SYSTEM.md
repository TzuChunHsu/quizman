# Friends, friend codes and 好友集結大作戰 (referrals)

Status: implemented behind `flags.friends` and `flags.referrals` (both default **off**) and migration
`0059_social_friends_referrals.sql` (local and CI only until the Owner authorizes the hosted migration). Decisions:
[ADR 0033](adr/0033-friends-and-referrals.md). Task IDs SOC-01 to SOC-09 in [TASKS.md](TASKS.md).

## Friend codes (SOC-01)

- Every player gets one permanent 8-character code from a 31-symbol alphabet without `0 O 1 I L`
  (`ABCDEFGHJKMNPQRSTUVWXYZ23456789`), shown as `ABCD-7K9M`. 31^8 ≈ 8.5 × 10^11 codes.
- The server generates it with Web Crypto randomness and rejection sampling (`friendCodeFrom`), never `Math.random`.
- `game.friend_codes` rows cannot be updated or deleted (trigger), so a code is never reassigned, even after account
  deletion. Codes are created lazily on first read and by the `social` job step while either flag is on.
- Input is case-insensitive; spaces and hyphens are ignored (`normalizeFriendCode`).
- The same code is the referral code. There is no second code to remember.

## Friends (SOC-02 to SOC-05)

| Rule                | Value (CMS `social.*`, server-authoritative)                                         |
| ------------------- | ------------------------------------------------------------------------------------ |
| Friend list size    | `maxFriends` 200                                                                     |
| Open requests sent  | `maxPendingOutgoing` 50; requests expire after `requestExpiryDays` 30                |
| Rate limits         | `requestsPerDay` 30, `lookupsPerHour` 30, `invitesPerHour` 30                        |
| Presence            | written at most every `presenceWriteIntervalS` 120 s, shown for `presenceTtlS` 180 s |
| Room invitation TTL | `inviteTtlS` 600 s, never past the room's own expiry                                 |

- Guests can see their own code but cannot send, accept or appear in friend lists (`GUEST_NOT_ALLOWED`).
- Adding someone is always lookup first (name and level), then a request with an Idempotency-Key. If the other player
  already asked, the request is accepted at once. A pair is serialized with an advisory lock.
- Friendships are stored once per pair (`user_lo < user_hi`).
- Privacy switches per player: accept requests, accept room invitations, show presence.
- Blocking (existing `POST /v1/blocks`) now also ends a friendship, open requests and room invitations in the same
  transaction. A blocked player cannot be found by code.
- Room invitations only work for the host of an open room and only between friends; accepting returns the room code
  and the app joins through the normal room join, so all room rules still apply.
- An invitation reaches the friend with the answer to their presence heartbeat (`invites`, at most three, only rooms
  that are still open), so it costs no request of its own and takes up to `presenceWriteIntervalS`. The app drops a card
  (`room-invite.tsx`) over any page except a game, the ranked queue, sign-in and joining a room; one that arrives during a
  game is shown right after it. 先不要 declines it. The host reads when the friend will see it.

## 好友集結大作戰 (SOC-06 to SOC-09)

- **Entering a code.** A player may enter one inviter code within `referralLateEntryDays` (7) of creating their
  profile: in the welcome screen field 推薦邀請碼（選填）, from a `/f/CODE` link, or on the activity page. The server
  first names the inviter (`POST /v1/referral/preview`), then binds only with `confirm: true`
  (`POST /v1/referral/bind`, Idempotency-Key). A binding can never be changed. Self, a reverse pair and any longer
  cycle (checked up to depth 32) are refused. Binding never creates a friendship.
- **Campaign.** At most one campaign is live. It is drafted in the CMS (`ka_referral_campaigns`), activated through
  the admin action `referral_activate` (two approvals; in Single Operator Mode the protected confirmation), and can
  be suspended, resumed or ended. Rules freeze once a campaign leaves DRAFT.
- **Qualification.** The invitee must have a linked account and, within `qualify_window_days` (default 30) of
  binding, play `qualify_min_games` (default 3) settled games on `qualify_min_days` (default 2) different Taipei days.
  Games come from settled solo runs and room or ranked matches; the client never reports progress.
- **Rewards.** Rewards are mails: the invitee reward and milestone rewards (counts such as 1/3/5/10/20/50) each name a
  published `USER_LIST` `EVENT_REWARD` mail campaign with budgets; 汪鑽 need a `budget_gems` (Owner 2026-12-23). A reward row is unique per campaign,
  player and reward key (append-only), so a reward can be granted at most once. Milestones count at most
  `max_rewarded_invites` qualified invites. The mail claim pays through `wallet.ts` / `credits.ts`.
- **Anti-abuse.** An inviter whose bindings exceed `review_binds_per_day` in a day has new qualifications held in
  `REVIEW`; an operator approves (`referral_review_approve`, one approval, campaign must be running) or rejects
  (`referral_review_reject`). Rate limits apply to preview and bind. Guests can bind but never qualify until linked.
- **Account deletion.** Friendships, open requests, invitations, presence, settings and progress are removed; open
  bindings become `VOID`. Granted reward rows and the friend code stay, as economy evidence and to prevent reuse.

## Links (SOC-07)

`https://<invite host>/f/<CODE>` serves a static page (no script, no form, strict CSP, `noindex`) with the code and
how to enter it. The AASA file lists `/f/*` next to `/r/*` and the Android intent filter accepts `/f/`. The app's
`/f/[code]` screen offers 加為好友 and, while allowed, the referral confirmation. Nothing is bound from the web.

## CMS and operations

| What                      | Where                                                                               |
| ------------------------- | ----------------------------------------------------------------------------------- |
| Limits and rate limits    | `ka_config_fields` group `social`                                                   |
| Kill switches             | `flags.friends`, `flags.referrals` and the runtime flags `friends`, `referrals`     |
| Campaign drafts and stats | `ka_referral_campaigns` (drafts only; `api_*` fields are read-only reports)         |
| Status changes            | `referral_activate`, `referral_suspend`, `referral_resume`, `referral_end` requests |
| Review queue              | `ka_referral_campaigns.api_reviews`, `referral_review_approve` / `_reject`          |

## Not included and why

- **QR code.** It needs a QR encoder dependency (ADR plus dependency review) or a hand-written encoder. The share sheet
  (which includes 複製) and the `/f/` link cover the same need. Can be added later as its own reviewed dependency.
- **A separate copy-to-clipboard button.** Needs `expo-clipboard`, a native module. The code text is selectable and
  the system share sheet offers 複製 on iOS and Android.
- **Push notifications for requests and invitations.** There is no push provider yet, so an invitation only
  reaches a friend whose app is open. The 申請 section also asks for invitations every 30 s while it is on screen.
