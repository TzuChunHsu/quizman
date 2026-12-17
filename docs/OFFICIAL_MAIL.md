# Official mailbox (官方信箱)

Owner brand brief 2026-12-11: 「完成官方獎勵信箱，包含官方通知、活動獎勵、維護補償、領取附件及 Directus 管理功能」.
Requirement IDs NEW-MAIL-01..06 ([REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md#owner-addenda-2026-12-11)).

## What players get

| Kind                       | 中文     | Attachments                                | Who can receive it                             |
| -------------------------- | -------- | ------------------------------------------ | ---------------------------------------------- |
| `NOTICE`                   | 官方通知 | none                                       | any audience                                   |
| `EVENT_REWARD`             | 活動獎勵 | 柯基幣 (coins) 0–5000, 靈感 (credits) 0–20 | `ALL_REGISTERED`, `ALL_PLAYERS` or `USER_LIST` |
| `MAINTENANCE_COMPENSATION` | 維護補償 | same limits                                | `ALL_REGISTERED`, `ALL_PLAYERS` or `USER_LIST` |

- 汪鑽 (gems, the paid currency) can never be attached. There is no field for it; the draft schema rejects it.
- Audiences: `ALL_REGISTERED` = every registered (non-guest) player whose account existed at `audience_cutoff`
  (default: the moment of publishing; players who join later do not get it). `ALL_PLAYERS` (migration 0024) = those
  registered players plus every guest whose profile existed at `audience_cutoff` **and** who had finished a solo run
  started before it. `USER_LIST` = the listed player ids, guests included. `NOTICE_ALL` = everyone including guests,
  text only.
- Guests (Owner decision 2026-12-11, rule 5, [GUEST_POLICY.md](GUEST_POLICY.md)) may claim free event rewards and
  maintenance compensation. Guards against farming with throwaway guest accounts: a guest only counts for
  `ALL_PLAYERS` after real play before the cutoff, so a guest made after the announcement gets nothing; each claim is
  still once per account (the ledger source is unique); and guest claims are limited to 30 an hour per network
  address (`guest.mail` rate limit). Staff who want registered players only keep using `ALL_REGISTERED`. A guest who
  links an account keeps the same id and everything already claimed.
- A claim credits coins through `wallet.credit` and credits through `grantCredits` with `source_type = MAIL_REWARD`
  and `source_id = <campaign id>:<player id>`. Both ledgers are unique on that source, so a second tap, a lost
  response or a second device cannot pay twice (tested with five concurrent claims). Credits over `credits.freeCap`
  fill the reserve; past `credits.reserveCap` they wait in `economy.pending_entitlements` like every other grant.
  Maintenance compensation lands in the `COMPENSATION` lot, event rewards in `FREE_GRANT`.
- Expired mail that was not claimed disappears. Claimed mail stays until the player removes it (移出信箱). A reward
  that can still be claimed cannot be removed.
- The app shows a mail envelope with a count on the Home header (rewards waiting first, else unread) and an entry in
  我的. 「全部領取」 claims every open reward; one failure (for example, one just expired) does not stop the rest.

## How staff send mail (Directus)

1. **Write the draft** in `ka_mail_campaigns`. Saving sends it to the API as a draft
   (`POST /internal/mail/drafts`, signed). `api_status` shows `DRAFT`, and `api_revision` counts edits. If the API
   refuses a draft, `api_result` says why (for example gems in a reward, or a notice with an attachment).
2. **Request publishing**: create an `ops_admin_requests` row with `action = mail_publish`, `target_id` = the
   campaign id and a reason. The API reads the draft itself and stores its revision, attachments, audience and
   recipient count as the request's params. Approvers approve what the server read, not what someone typed.
3. **Approve**: another staff member (OPS or OWNER, never the requester) creates an `ops_admin_decisions` row with
   the request's `api_request_id` and `APPROVE` or `REJECT`. Required approvals:

   | Mail                                                                    | Approvals |
   | ----------------------------------------------------------------------- | --------- |
   | Notice (no attachment)                                                  | 1         |
   | `USER_LIST` of ≤ 50 players, ≤ 500 柯基幣 and ≤ 3 靈感 each             | 1         |
   | Anything else with value (every player, bigger lists or bigger amounts) | 2         |

   If the draft was edited after the request, the last approval fails with `CONFLICT` and nothing is sent: request
   again so the approvers see the new version.

4. **Published**: the campaign is frozen (a database trigger allows only cancelling). The hook copies the status and
   read/claimed/removed counts back to `api_stats` every 5 minutes and after each action.
5. **Withdraw**: `mail_cancel` needs no approval. It hides the mail and stops new claims; what players already
   claimed stays in their wallets (it is in the ledgers).
6. **A mistaken reward**: `grant_clawback` with `target_id` = the publish request's `api_request_id` withdraws the
   mail and takes back only the unspent part of what each player claimed from it, with a notice to each of them
   ([SINGLE_OPERATOR_APPROVALS.md](SINGLE_OPERATOR_APPROVALS.md) §錯誤獎勵回收). It needs the requester's TOTP code,
   a 60-minute cooldown and two approvers (or the Owner's own confirmation in single-owner mode).

In single-owner mode a reward mail over the daily limits can go out under the time lock (`TIMELOCK`: TOTP when
proposed and confirmed, 24-hour wait, once in 7 days, per-player and total caps, the previewed player count is also
the claim cap). See [SINGLE_OPERATOR_APPROVALS.md](SINGLE_OPERATOR_APPROVALS.md) §大額官方獎勵.

Every step is in `ops.audit_log` (request, each decision, execution) and `ops.admin_action_requests`.

Kill switch: `flags.officialMail` (config group `flags`, high risk). Disabling it through `set_flag` needs no
approval; the mailbox then shows empty and claims return `MODE_DISABLED`. Releases stored before this flag existed
read it as `false`, so production stays off until a release that includes the mailbox is published.

Directus roles ([roles.json](../infra/directus/schema/roles.json)): Support and GameOps write drafts and request
`mail_publish` / `mail_cancel`; GameOps and Owner approve. Drafts can be edited in Directus only while `api_status`
is empty, `DRAFT` or `ERROR` (Directus item permission); the API refuses edits to published mail regardless.

## Mailbox V2: targeted campaigns, budgets, preview, reports and history (migration 0050)

Mail types map onto the takeover spec as follows: official = `NOTICE`, event = `EVENT_REWARD`, compensation =
`MAINTENANCE_COMPENSATION`; individual = `USER_LIST`, global = `ALL_REGISTERED` / `ALL_PLAYERS` / `NOTICE_ALL`,
targeted = the new `COHORT` audience.

- **COHORT** reaches registered players by sign-up window (`cohort_joined_from` inclusive, `cohort_joined_to`
  exclusive) and minimum level (`cohort_min_level`). At least one bound is required. Guests are never in a cohort, and
  the broadcast cutoff still applies (accounts created after publishing are out). The server keeps no per-player
  activity time, so there is no "returning players" bound; adding one would need a write on every request and an ADR.
- **Budget**: `budget_coins` / `budget_credits` cap what the whole campaign can pay. Claims of a budgeted campaign lock
  its `game.mail_campaign_spend` row; the claim that would pass the budget is refused with `INVALID_STATE` before
  anything is paid, and the app explains that the reward has run out. A budget must cover at least one player and only
  applies to a currency the mail carries. Campaigns without a budget never touch the spend table.
- **Approvals**: the server-read params now include the budget and, for a cohort, its bounds, so approvers see them.
  `COHORT` with value counts as a broadcast (two approvers; in single-owner mode the broadcast limits and the time-locked
  large payout apply, with the cohort counted at the cutoff).
- **Preview and report**: `GET /internal/mail/campaigns/:id` returns `eligible` (players the audience reaches at the
  cutoff, or now for a draft), `projected` (the most it can pay, capped by the budget), `paid` (summed from the
  players' own claim records), `claimRate` and the remaining budget. The CMS hook fetches it right after each draft
  save and every 5 minutes for live campaigns, and writes a one-line zh-TW summary to `api_report`.
- **History**: `GET /v1/me/mail/history?cursor=` lists every reward the player claimed, newest first, including
  archived mail and mail cancelled after the claim, 30 per page (keyset on claim time and id). The app's 官方信箱 has a
  領取紀錄 link to it.
- **Freeze**: the publish freeze trigger now covers the cohort and budget columns.
- **Before 0050**: drafts that use `COHORT` or a budget are refused with `FEATURE_UNAVAILABLE`; every V1 mail works as
  before. CMS access migration `0006_mail_targeting` lets the drafting roles edit the five new fields. On an existing
  CMS, add the `COHORT` choice to `ka_mail_campaigns.audience` once (setup adds missing fields but never changes the
  choices of an existing field).

## Player API

All under `/v1`, Bearer token. A mail outside the caller's audience is `NOT_FOUND` (never `FORBIDDEN`), so ids
cannot be probed.

| Route                           | Notes                                                                                                                                                               |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /me/mail`                  | `{items: MailItemDto[], unread, claimable}`, newest first, at most 100                                                                                              |
| `GET /me/mail/unread-count`     | `{unread, claimable}` for the Home badge                                                                                                                            |
| `GET /me/mail/:mailId`          | one mail                                                                                                                                                            |
| `POST /me/mail/:mailId/read`    | marks read (idempotent by nature)                                                                                                                                   |
| `POST /me/mail/read-all`        | `{marked}`                                                                                                                                                          |
| `POST /me/mail/:mailId/claim`   | **Idempotency-Key required**; `{mailId, coins, credits:{toFree,toReserve,pending}, alreadyClaimed}`; guests `RATE_LIMITED` past 30/h per address; expired `EXPIRED` |
| `POST /me/mail/claim-all`       | **Idempotency-Key required**; `{claimed[], failed[{mailId, code}], totals:{coins, credits}}`                                                                        |
| `POST /me/mail/:mailId/archive` | removes it from the box; `INVALID_STATE` while a reward can still be claimed                                                                                        |
| `GET /me/mail/history`          | `{items: MailHistoryItemDto[], nextCursor}`; claimed rewards only, archived and cancelled included                                                                  |

## Tests

`services/api/test/mail.db.test.ts` (15 tests, real PostgreSQL): signed drafts only from active staff; no gems; no
value on notices; guests in a reward list can claim once; `ALL_PLAYERS` reaches only guests who played before the
cutoff; the per-address guest limit; server-read params and approval counts; self-approval refused;
published mail frozen in the API and the database; replay of a publish request; edit-after-request refused; claim
once under five concurrent requests; credits through caps into pending; IDOR; guest and cutoff audiences; expiry;
archive rules; claim-all; cancel keeps claimed rewards; the kill switch. `apps/mobile/src/lib/mail.test.ts` covers
the wording (Taipei dates, deadlines, attachment names, sort order, badge, history rows, used-up budget).

`services/api/test/mail-v2.db.test.ts` (9 tests, real PostgreSQL, synthetic currency only): draft validation for
cohorts and budgets; cohort reach by level and sign-up window with guests, older accounts and accounts made after
publishing excluded (and not probe-able); the CMS preview; 24 concurrent claims against a 7-player budget pay exactly
the budget, with ledger, spend counter and report in agreement; a lost response replays the same result and a new
key pays nothing; Claim All skips a used-up budget and pays the rest; a published campaign cannot be published, edited
or re-budgeted (API and trigger); cancel keeps claimed rewards in the report and history; keyset history paging;
a deleted account receives nothing. `infra/directus/extensions/ka-publish/src/mail.test.js` covers the CMS draft
body, the zh-TW save checks and the report line.

## Not done yet

- Rich text, images and links in mail bodies (plain text only for now).
- Scheduled publishing reminders and a Directus dashboard panel for mail stats (the counts and report line are on the
  item).
- A backup-and-restore drill that includes mail campaigns, state and spend rows (takeover spec §11).
- Push notifications for new mail (needs the notification service; Owner setup).
- Guest attachments: open Owner question in [GUEST_POLICY.md](GUEST_POLICY.md).
