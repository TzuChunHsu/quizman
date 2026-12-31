# LevelPlay rollout · LIVEOPS-05 / LIVEOPS-06

Requests default to off. Start in a separate test environment. Keep production secrets and test keys separate.

## Prepare the API and LevelPlay

1. Apply migration 0070 through the normal migration process. Deploy the API and CMS. Older databases keep
   LevelPlay unavailable. Create distinct iOS and Android apps in LevelPlay, each with one rewarded unit.
   Configure ironSource and Unity Ads, including the network dashboard settings for both platforms.
2. Use these exact placement names and reward counts on both apps. Counts are signed placement identifiers.
   The existing game economy determines what the player receives.

   | Placement         | Count |
   | ----------------- | ----: |
   | reviveClassic     |     1 |
   | sparksRecharge    |     2 |
   | resultCoinsDouble |     3 |
   | shopDailyGems     |     4 |
   | shopFreeCoins     |     5 |

3. Set the API Worker secret `LEVELPLAY_APPS` to a JSON array of one or two objects. Each has string fields
   `appKey`, `unit` (rewarded ad unit ID), and `privateKey` (unique random S2S key per app, 16–256 characters).
   Only the first two are public. Keep private keys out of clients, logs, URLs and source control.
4. Enable [server callbacks](https://docs.unity.com/en-us/grow/levelplay/platform/settings/server-to-server-callback)
   on each app with its matching private key. Use HTTPS and this path on the corresponding API host.

   ```text
   /webhooks/levelplay-ssv?app=[APP_KEY]&uid=[USER_ID]&event=[EVENT_ID]&amount=[REWARDS]&placement=[PLACEMENT_NAME]
   ```

   Verify the signed request includes exactly one `timestamp` (UTC `YYYYMMDDHHmm`, Unix seconds or milliseconds) and `signature`.
   Sign the original timestamp text. Compare minute precision against the session start as a full UTC minute.
   Real views must also include the SDK's `dynamicUserId` (32 lowercase hex characters). Never hardcode it.
   Disable URL query logging and caching. Test with user ID `00000000000000000000000000000000`, count 1,
   the app key and placement reviveClassic, without a dynamic ID. Expect HTTP 200 and `<event>:OK`.
   This signed probe grants nothing. Check callback latency against Unity's 400 ms budget and verify retries.

### Club membership and database rollout

Club membership never substitutes for an ad. The daily claim remains 30 gems and 100 coins by default.
Deploy the API and CMS together, then verify the active release and the editor after its startup sync.
The published snapshot may still contain the retired property. Leave it immutable. Before applying 0071,
verify that no sessions have a non-AD method or ticket provider. Migration 0071 tightens the shared table
without removing any rows. If validation fails, stop and reconcile the existing records.
Keep the ticket-free API deployed after this change.

## Internal build and acceptance

- Set `LEVELPLAY_IOS_APP_KEY`, `LEVELPLAY_IOS_UNIT`, `LEVELPLAY_ANDROID_APP_KEY` and `LEVELPLAY_ANDROID_UNIT`
  in the EAS preview environment. Register each physical device in LevelPlay and confirm test inventory first.
  Then set `LEVELPLAY_TEST_DEVICES_CONFIRMED=1`. This is an operator confirmation. It cannot force test
  inventory on unregistered devices. Restrict distribution to registered testers.
- From apps/mobile, run `eas build --profile levelplay-test --platform all`. Use a new native build.
  On the test CMS publish `shop.ads.provider=levelplay` and `flags.rewardedAds=true`.
- Check both platforms and all five placements. Verify the privacy prompt before initialization, refusal,
  withdrawal, no fill, close before reward, offline recovery, daily cap, cooldown and the same verification requirements for club members.
  Inspect signed callbacks and a single credit per eligible session. A local SDK event alone must pay nothing.
  Switching accounts after SDK initialization requires an app restart. After an ambiguous close, the pending
  session may block another attempt until the callback arrives or the configured session expires.
- Review the privacy notice at codegi.org, store disclosures, SDK consent and tracking requirements for the
  distribution regions, SKAdNetwork list and app-ads.txt. Obtain Owner sign-off before live rewards.

## Release and rollback

Use production keys in the production store profile, `QUIZMAN_LEVELPLAY_MODE=live` and `QUIZMAN_ADMOB_MODE=off`.
The trial TestFlight profile keeps both off. Switch the production CMS only after verification. To stop new
requests set provider to `none` and retain keys for pending sessions. To suspend claims as well disable
`flags.rewardedAds`. Never roll back the migration. Direct AdMob requires a compatible separate binary.
For future AdMob bidding add the native mediation adapter and production app IDs, review UMP and network
consent, connect the approved account in LevelPlay, rebuild and repeat device acceptance before activation.

## Release checks and load assumptions (2026-12-29)

- In Directus, inspect the typed fields for `shop.ads.provider`, `flags.rewardedAds` and `shop.ads.sessionTtlMs`.
  The first must offer `levelplay`. Save with a reason, review the high-risk change and publish via normal approvals.
  Verify the active release separately. The CMS draft alone has no effect on players.
- A LevelPlay client passes public `lpApp` and `lpUnit` values to `GET /v1/liveops`. Confirm the expected provider
  on both registered builds. Missing migration 0070, an absent key, a different unit or an older client hides new
  LevelPlay views. Do not send any S2S private key from a client. Recheck daily pass rewards and pending ad claims
  after a provider change, including the classic revive screen.
- A successful view with an immediate callback normally needs four API requests before UI refresh (start, callback,
  status, claim or revive). Delayed verification uses up to four logical status reads instead of seven, at about
  0, 1, 4 and 11 seconds. Transport retries, provider redelivery, manual recovery and UI refreshes add traffic.
  At 10,000 daily players averaging three views, plan for 120,000–210,000 requests/day for these paths alone.
  The warm-isolate wire test caps the normal live-ops read at two SQL statements, including schema readiness.
- Inspect `ana_liveops` after the CMS wakes and syncs. Its 30-day rows use `ad:<placement>:levelplay`.
  Compare started, verified and granted counts and check the sync time. These are session counts, not revenue.
  The CMS can sleep between visits. A stale snapshot alone does not indicate that API callbacks are down.
- Before rollout, check Supabase database size, actual organization egress, Worker CPU and requests, R2 usage,
  backup freshness and a restore rehearsal. Confirm the API prune job is succeeding. Retention protects ad
  evidence for at least 90 days, with holds for disputes. Do not shorten that period to make a capacity test pass.

### Ad session sizing

On isolated PostgreSQL 16.16 with the actual ad table and all four indexes, insert 10,000 then 90,000 rows.
Use distinct random session and user UUIDs, shopFreeCoins, an eight-character app key in context, a 32-character
event ID with the provider prefix, and a 40-coin JSON reward. In each batch update ISSUED to VERIFIED to CLAIMED,
then run ordinary VACUUM ANALYZE. For 100,000 rows, pg_total_relation_size measured 90,316,800 bytes. A final
offline compaction in the disposable test database measured 41,443,328 bytes. Never run this compaction on the
live game as a routine job. It takes an exclusive lock and requires additional disk space.

| Daily players | Sessions/day at 3 per player | 90-day rows | Compacted example | Batch-update example |
| ------------: | ---------------------------: | ----------: | ----------------: | -------------------: |
|         1,000 |                        3,000 |     270,000 |            112 MB |               244 MB |
|        10,000 |                       30,000 |   2,700,000 |           1.12 GB |              2.44 GB |

Decimal units. The two examples illustrate different physical layouts, not a guaranteed range. They exclude
wallet ledgers, idempotency keys, failed attempts, gameplay, backups and the rest of the database.
Older capacity estimates with two HTTP requests or 300 bytes per ad undercount this flow. For the whole app,
replace estimates with observed daily growth and egress before increasing traffic. Verify current limits at
[Supabase billing](https://supabase.com/docs/guides/platform/billing-on-supabase).
