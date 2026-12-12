# Release verification checkpoint

The December 12 Owner instructions supersede old merge restrictions in historical handoffs. Keep the release flags off until their launch gates pass. Use REQUIREMENT_TRACEABILITY.md for the full prior inventory. Its previous PASS rows have not all been reverified.

| Work            | Evidence                                                                                                                                                                              | Remaining checks                                                                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P4 eligibility  | PR #23, c09ec599fb1bdfb1401a2eb0db5d7e6f6b6eb8d9, Actions 49038493026 passed. All 40 banks × seven room sizes × two outcomes reached exhaustion in isolated engine tests.             | Keep all drafts unpublished. Implement versioned publication, room transport, reconnect, settlement and native UI before enabling.                        |
| P3 shared entry | Quote target is the room UUID in the existing nullable target column (topic_id) only for FRIEND_ROOM. Local room-entry.db.test.ts passed all four cases including cross-room refusal. | Flag off. Verify two devices racing to pay, app backgrounding, payer departure and refund reconciliation. Unbound old quotes require a fresh quote.       |
| T03-08          | Recovered the original 47 audio files from feature/original-audio. Mobile tests validate file headers, sizes and digest prefixes.                                                     | Verify silent mode, interruptions, music loops and latency on devices. Remaining events include survival, achievements and rank promotion.                |
| KI-FAIR-01      | Seed 20261209, 20,000 matches per cell. MC 5.39 pp and TEXT 5.20 pp at 600 ms fail the 5 pp gate.                                                                                     | Preserve the gate and the approved scoring rules. Verify the network admission policy separately.                                                         |
| Database        | The 26 recorded staging migrations matched local SHA-256 values at inspection. Repo ends at 0035. CI tested isolated upgrades and restores.                                           | Confirm target and restore an encrypted cloud backup into an isolated environment before applying the outstanding migrations. No hosted writes performed. |
| Configuration   | 264 of 279 keys statically read.                                                                                                                                                      | Review the 15 remaining keys in CONFIGURATION_MATRIX.md. Keep explicitly gated policies disabled.                                                         |

## Resume

Fetch main and compare its tree to the latest merged PR before continuing. Check the deployment for all four QuizMan Workers and keep the previous versions available. No Worker settings, paid services, secrets, or flags were changed in this increment.

PRs #10–14 are already represented in main, including the head of #12. #16 is covered by the audio integration. #17 and #20 are included. #18 and #19 were integrated through #21 and #22. The older leaderboard and room proposals have successors in leaderboards.ts and room-core.ts. Do not reapply them. Review the seven dependency PRs separately against Expo compatibility and PostgreSQL volume upgrade requirements.

Run the commands in AGENTS.md with the pinned package manager. Run pnpm simulate, pnpm cs:validate, pnpm qb:drafts and the deploy dry runs. Local PostgreSQL testing needs both the server and the backup client tools. Check the CI database job for actual restore results. Store credentials, native signing, human review, catalog pricing and production activation remain separate gates.

## Verified increments

PR #24 merged at a1bb280a637fe61d7561229442e162d677cf3b8f after Actions 49039014375 passed. The mobile suite passed 179 tests locally. Expo exported Android and iOS bundles, without signing or native device verification.

Bank v2 has 144 unreviewed questions, including 23 additions and seven rewritten prompts that previously relied on visible options. The authoring validator now checks for option-dependent wording. All 196 art masters and 474 delivery variants are checked by the catalog tests. The mobile fallback uses 15 bundled cover thumbnails. Published CMS images take priority when data saving is off.

Local API benchmark with PostgreSQL 16.16, two generator processes, ten pooled connections, 10,000 exposures, five seconds of ramp and 15 seconds of measurement per level (BENCH_CCU=10,50) returned zero errors. Observed p95 was 73 ms and 15.2 ms respectively. These short runs do not establish production capacity. Process exits made the initial CPU estimate negative. The revised sampler reports unavailable when the baseline process set disappears and returned null for 10 CCU and 0.07 cores for 50 CCU.

PR #25 merged at 6324609c15b163ac8e2d57f935d9947385a3df6d after Actions 49039647099 passed. This covers bank v2, cover fallback, the initial two-player duel event and timeout priority over a competing departure.

T03-08 and invite follow-up. The mobile suite passed 180 tests, invite-web passed three and Expo exported both platform bundles. Headless Chromium verified keyboard focus, no horizontal overflow and a 58 px action at 320, 390 and 768 px in each color scheme. Countdown cues and reduced motion still require native-device testing. The landing page cannot verify domain association until the release domain and signed application IDs are configured.

Before enabling survival, keep the authoritative bank out of the mobile bundle and public draft repository. Verify publication access, server snapshots without unused answers, entry cancellation, reconnect deadlines and idempotent settlement against a private reviewed release. Staging had no active release at inspection. Confirm CMS client grants in an isolated restore before deployment.

One full local run observed a second R2 request in the CMS preflight assertion. The previous test could finish while asynchronous diagnostics were still running. The harness now drains the actual diagnostic promises before restoring network stubs, without extending timeouts or changing the expected requests. The CMS rerun passed all 100 Vitest cases and six boot tests.

## Native invitation and store gate

The production EAS profile sets QUIZMAN_STORE_BUILD=1. Supply IOS_BUNDLE_ID, ANDROID_PACKAGE and INVITE_HOST (DNS host only). Match these against the invite Worker's APPLE_APP_IDS, ANDROID_PACKAGE and certificate fingerprints. Supply EXPO_PUBLIC_API_URL, EXPO_PUBLIC_SUPABASE_URL, EXPO_PUBLIC_PRIVACY_URL and EXPO_PUBLIC_TERMS_URL over HTTPS, plus EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY or a legacy EXPO_PUBLIC_SUPABASE_ANON_KEY. Leave local login off. Use only public client values. Check resolved config from apps/mobile with QUIZMAN_STORE_BUILD=1 npx expo config --type public in the release environment. Structural validation cannot verify domain ownership, deployed legal pages, key authenticity, project identity or signing. Confirm both signed apps open a real invitation before rollout. Nineteen additional build configuration cases bring the mobile suite to 199 tests.

PR #26 run 49040408038 passed the 318 database-suite tests including seven backup cases but failed the invitation smoke check on the old brand. After updating the exact title and checking the invitation code and deep link, all three local invitation workerd checks passed. Expo exported Android and iOS bundles with 19 unique audio tracks. The store profile refused missing settings and resolved both platform identifiers and the shared domain with fixture values.

## Shared entry concurrency

PR #26 merged at 97b025da2d17259ce713c645647a3d004a615a77 after Actions 49040789941 passed. The remaining native checks above still apply.

P3 follow-up. Two concurrent signed reservations for different players in one room both returned HTTP 200 in the isolated PostgreSQL test before the fix. The API now locks the room before checking existing spends and rejects a competing charge. One payer succeeded and the other received HTTP 409. Repeated refunds restored only one payment. Another player then paid and a duplicate request replayed the result. The expiry fixture initially violated the invitation deadline constraint. The corrected test sets both deadlines to the same instant and verifies rejection at equality. Six room-entry tests and eight migration-path tests passed together on PostgreSQL 16.16.

The repository now ends at 0037. CI run 49041175386 caught a numbering conflict with the reserved retirement migration. The index moved to 0037 before merge. The prepared 0036 stays excluded from migrations and the generated bundle. This forward migration adds a partial index for used friend-room quotes. It is optional for correctness. Existing 0026 columns suffice for the code. Rehearse on a restored copy, measure build time and schedule a low-write window before deployment because a regular index build can block writes. Roll back the Worker independently if needed. Keep roomSharedEntry off until real device payment, reconnect and expiry checks pass. No hosted changes or real payments.
