# Back-office coverage (V8 §5 and §8)

Every rule an operator should tune without a code change or a deploy is reachable in Directus. This file maps each
area to the collection that edits it, the server code that enforces it and the test that proves the change reaches
the game. Security invariants (authentication, transaction atomicity, idempotency, append-only audit, authorization
checks) are deliberately not settings.

## Settings lifecycle

| Step     | How it works                                                                                                                                                                                  | Evidence                                                 |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Draft    | `ka_config` holds one override object per group (the only store); 設定總覽 shows and saves every key on one page (`docs/SETTINGS_BOARD.md`), `ka_config_fields` is the one-key form behind it | `settings-board.test.js`, `config-fields.test.js`        |
| Validate | Every save asks the API's resolver (`POST /internal/config-check`); unknown keys and out-of-range values are refused with their path; the publish validates again                             | `config.test.js`, `v8-config-lifecycle.db.test.ts`       |
| Publish  | A `ka_releases` row is approved (single operator: the Owner confirms with TOTP) and sent signed; the API stores the config with its hash as a new version                                     | `ops.db.test.ts`, `owner-mode.db.test.ts`                |
| Version  | Each release keeps its own config and `config_hash`; players read the active one (`/v1/config` returns `releaseId`)                                                                           | `v8-config-lifecycle.db.test.ts`                         |
| Rollback | `ka_release_rollbacks` (Owner only) moves the active pointer back by compare-and-set; ranked scoring can switch only between seasons                                                          | `ops.db.test.ts`, `ranked-scoring-version.db.test.ts`    |
| Audit    | `content.active_release_history` and `ops.audit_log` (append-only) record every switch with actor and reason; CMS revisions and approvals are append-only                                     | `v8-config-lifecycle.db.test.ts`, `access.test.js`       |
| Sync     | The config cache is keyed by release id and config hash, so a new version applies on the next request; the app refetches `/v1/config`                                                         | `v8-config-lifecycle.db.test.ts`, `v8-rename.db.test.ts` |

## Areas

| Area                     | Where the operator edits it                                                                                                                                               | Notes                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Game rules               | `ka_config_fields`: `classic`, `topic`, `pvp`, `room`, `ranked`, `survival`, `matchmaking`, `text`, `pool`, `tiers`, `rating`, `xp`                                       | 348 keys in 26 groups (`docs/CONFIGURATION_MATRIX.md`)                       |
| Economy                  | `rewards`, `credits`, `shop`, `resources`, `user` (rename free count and price)                                                                                           | Prices and grants are server-side; the client never sends a price or balance |
| Shop and cosmetics       | `ka_shop_items` (avatar, frame, nameplate, title, emotes), `shop.rotation`                                                                                                | Rotation is deterministic, no rerolls or fake scarcity                       |
| Events and announcements | `ka_announcements`, `ka_mail_campaigns`, `ka_official_offers`                                                                                                             | Mail with coins, credits, items and 汪鑽; budgets per campaign               |
| Ads                      | `shop.ads.*` (provider, per-placement daily caps)                                                                                                                         | Provider stays `none` until activation is authorized                         |
| In-app purchases         | `ka_store_skus` (SKU → 汪鑽; published mappings can only be added to)                                                                                                     | Real purchases stay off until the store accounts are live                    |
| Rewards                  | `rewards.*`, `ka_mail_campaigns`, `gem_compensation` / `coin_compensation` / `credit_compensation` requests                                                               | Every grant goes through `wallet.ts` / `credits.ts` in one transaction       |
| Redemption codes         | `ka_redeem_campaigns` plus `redeem_activate` / `redeem_pause` / `redeem_resume` / `redeem_cancel`                                                                         | Android app and website only; the iPhone app is refused server-side          |
| Friends and referrals    | `social.*`, `flags.friends`, `flags.referrals`, `ka_referral_campaigns` plus `referral_activate` / `_suspend` / `_resume` / `_end` / `_review_approve` / `_review_reject` | Rewards are budgeted mails; activation needs two approvals                   |
| Player management        | `ops_players` (read-only) and requests `ban`, `unban`, `nickname_reset`, `entry_refund`, `grant_clawback`, `analytics_exclude`                                            | Each request needs a reason and an idempotency key and is audited            |
| Feature flags            | `flags.*` (38 kill switches), `set_flag` request for an immediate switch                                                                                                  | High-risk groups need TOTP                                                   |
| Content                  | `ka_topics`, `ka_questions`, `ka_media`, `ka_question_imports`, candidate review                                                                                          | Player-generated answers are never published automatically                   |
| Operating mode           | `ops_operating_mode_changes` (Owner, TOTP)                                                                                                                                | Single Operator Mode is the default; an unknown stored mode is refused       |
| Dashboards               | `玩家與留存`, `玩法與內容`, `經濟與營運活動`, `系統健康` (`docs/DASHBOARDS.md`)                                                                                           | Read-only                                                                    |

## Keys the game does not read yet

Nine keys are valid in the schema but no runtime code reads them (`packages/shared/src/config/known-gaps.ts`,
`docs/KNOWN_ISSUES.md`): `room.visibilityDefault` (rooms are always private), `pool.minStatsN` (no answer-rate statistics
are shown), the six `pool.mediaWeights.*` keys (selection does not weight media types) and
`text.hints.firstCharInPractice` (the first-character hint is not built). The typed editor shows them locked with their
issue id, and a raw `ka_config` override that changes one is refused, so the back office never offers a control that
changes nothing. Three further keys are pinned by the schema to one value (`pvp.tiePolicy`, `pool.familyDedup`,
`text.hints.firstCharInRanked`) and are shown as fixed.
