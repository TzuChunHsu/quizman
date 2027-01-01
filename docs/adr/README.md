# Architecture Decision Records

Status values: **proposed** (implemented as the working default, awaiting Owner sign-off), **accepted** (Owner
signed), **superseded**. Per the plan (§ closing note), every rule or architecture change needs an ADR, and nothing
is _accepted_ until the Owner signs it. All ADRs below are **proposed**.

| ADR                                                 | Title                                                                 | Status                                                  |
| --------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------- |
| [0001](0001-architecture.md)                        | Separate CMS, REST + Durable Objects, single transactional path       | proposed                                                |
| [0002](0002-release-pool-gate.md)                   | Release pool gate: per-topic/mode closing; `warn` only in dev         | proposed                                                |
| [0003](0003-jobs-in-api-cron.md)                    | Scheduled jobs run in the API Worker's cron                           | proposed                                                |
| [0004](0004-signing-keys.md)                        | Two internal signing keys: publish vs service                         | proposed                                                |
| [0005](0005-ws-ticket-subprotocol.md)               | WebSocket membership ticket in `Sec-WebSocket-Protocol`               | proposed                                                |
| [0006](0006-elo-symmetric-floor.md)                 | Symmetric integer Elo delta with per-side floor clamp                 | proposed                                                |
| [0007](0007-exposure-at-plan-time.md)               | Question exposure recorded when the match plan is created             | proposed                                                |
| [0008](0008-room-code-join.md)                      | Joining by 6-character room code is allowed, rate-limited             | proposed                                                |
| [0009](0009-rtt-fairness-gate.md)                   | Simulated RTT gap exceeds 5 pp at 600 ms one-way — options            | proposed, **needs decision**                            |
| [0010](0010-dependency-baseline.md)                 | Dependency baseline and upgrade policy                                | proposed                                                |
| [0011](0011-expo-development-client.md)             | Expo development client for device testing                            | proposed                                                |
| [0012](0012-windows-development-auth.md)            | Windows development login                                             | proposed                                                |
| [0013](0013-v15-local-verification-owner-gates.md)  | v1.5 rules and permissions under Owner review                         | proposed                                                |
| [0014](0014-idempotency-scope.md)                   | Scope of the Idempotency-Key rule (invariant 6)                       | proposed, **needs decision**                            |
| [0015](0015-ranked-handoff-stabilization.md)        | Ranked handoff and socket ownership                                   | proposed, **needs decision**                            |
| [0016](0016-brand-icon-and-splash.md)               | Brand icon, splash screen and display name                            | proposed                                                |
| [0017](0017-question-version-identity.md)           | Question version identity is content-addressed                        | accepted (engineering)                                  |
| [0018](0018-ui-redesign-toolkit.md)                 | UI redesign toolkit: SVG icons, display font, web preview             | proposed                                                |
| [0019](0019-directus-on-cloudflare-containers.md)   | Staging CMS: Directus in a Cloudflare Container behind Access         | proposed                                                |
| [0020](0020-operating-modes.md)                     | Operating modes: SINGLE_OWNER and MULTI_APPROVER                      | accepted (Owner)                                        |
| [0021](0021-daily-backups-in-r2.md)                 | Daily encrypted backups in private R2 from a scheduled container      | proposed, **needs approval**                            |
| [0022](0022-bounded-solo-plan-lifecycle.md)         | Solo question plans kept only while needed (bounded lifecycle)        | accepted (Owner), in review                             |
| [0023](0023-p0-database-minimization-v2.md)         | P0 database minimization V2: bounded history, rating summary          | proposed, in review                                     |
| [0024](0024-native-rewards-and-sharing.md)          | Native rewarded ads, appearance and score sharing                     | proposed                                                |
| [0025](0025-ranked-network-quality-limit.md)        | Ranked network-quality limit, off by default                          | implemented, **Owner decides when to turn on**          |
| [0026](0026-exposure-at-opening.md)                 | Record question exposure at opening, not plan creation                | proposed; supersedes 0007                               |
| [0027](0027-isolated-promotion-redemption.md)       | Isolated promotion redemption                                         | accepted; activation amended by 0028                    |
| [0028](0028-single-owner-default.md)                | Single-owner administration is the default (V7 §3)                    | accepted (Owner V7)                                     |
| [0029](0029-cosmetic-asset-delivery.md)             | Cosmetic asset delivery from the CMS (public R2, content hashes)      | accepted (Owner 2026-12-17)                             |
| [0030](0030-self-hosted-iap-apple-verification.md)  | Self-hosted IAP, step 1: Apple verification in the API Worker         | accepted (Owner 2026-12-17, PR #58)                     |
| [0031](0031-provider-neutral-iap-transactions.md)   | Self-hosted IAP, step 2: provider-neutral purchase transactions       | accepted (Owner 2026-12-17, PR #60)                     |
| [0032](0032-native-iap-operations.md)               | Self-hosted IAP, step 3: testers, notifications, reconciliation       | accepted (Owner 2026-12-18)                             |
| [0033](0033-friends-and-referrals.md)               | Friends, permanent friend codes and the referral campaign             | accepted (Owner 2026-12-18)                             |
| [0034](0034-operations-ready-content.md)            | Operations-ready content: published catalogs, reward claims, missions | accepted (Owner 2026-12-18)                             |
| [0035](0035-native-apple-sign-in.md)                | Native Sign in with Apple, account center and token revocation        | accepted (Owner 2026-12-18)                             |
| [0036](0036-quiz-duel.md)                           | 極限攻防 (Quiz Duel) replaces typing ranked; CMS V2 editor            | accepted (Owner 2026-12-18)                             |
| [0037](0037-duel-image-topics-voice.md)             | 極限攻防 image questions, ranked topic pick, voice input              | accepted (Owner 2026-12-18)                             |
| [0038](0038-ai-questions-live.md)                   | AI questions go live without human review (switch, default off)       | accepted (Owner 2026-12-19)                             |
| [0039](0039-owner-bank-import.md)                   | Whole-bank import by the Owner, AI choice questions in ranked play    | accepted (Owner 2026-12-22)                             |
| [0040](0040-google-play-and-no-revenuecat.md)       | Both stores verified by our own API; RevenueCat removed               | accepted (Owner 2026-12-22)                             |
| [0041](0041-duel-text-questions.md)                 | One rule puts a question into ranked 極限攻防                         | accepted (Owner 2026-12-23)                             |
| [0042](0042-survival-one-tick-publishing.md)        | 逛三園 categories go live with one tick in the CMS                    | accepted (Owner 2026-12-23)                             |
| [0043](0043-prelaunch-rules.md)                     | Duel bank in rooms, refunds take looks back, packs, recap             | accepted (Owner 2026-12-23)                             |
| [0044](0044-ledger-retention.md)                    | Currency ledgers: purchases for good, 汪鑽 120 days, the rest 14      | accepted (Owner 2026-12-23)                             |
| [0045](0045-arena-ui-and-earned-titles.md)          | Arena UI, one display face, earned titles                             | accepted (Owner 2026-12-24)                             |
| [0046](0046-picture-bank-and-large-releases.md)     | Picture bank from Google Drive, releases sent in parts                | accepted (Owner 2026-12-25)                             |
| [0048](0048-levelplay-rewards.md)                   | LevelPlay for opt-in rewarded ads, AdMob later                        | selected (Owner 2026-12-28), activation pending         |
| [0049](0049-push-notifications.md)                  | Push notifications through Expo, managed in the CMS                   | proposed (Owner request 2026-12-31), activation pending |
| [0050](0050-sign-in-data-of-deleted-accounts.md)    | A deleted account can be restored for 14 days, then everything goes   | accepted (Owner 2026-12-31), migration 0073             |
| [0051](0051-email-code-sign-in.md)                  | Email sign-in and binding with a 6-digit code                         | accepted (Owner 2026-12-31), activation pending         |
| [0052](0052-website-redemption-and-flood-limits.md) | Codes on the website, none in the iPhone app, flood limits            | accepted (Owner 2027-01-01), migration 0076             |
