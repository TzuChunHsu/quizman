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

   Verify the signed request includes exactly one `timestamp` (Unix seconds or milliseconds) and `signature`.
   Real views must also include the SDK's `dynamicUserId` (32 lowercase hex characters). Never hardcode it.
   Disable URL query logging and caching. Test with user ID `00000000000000000000000000000000`, count 1,
   the app key and placement reviveClassic, without a dynamic ID. Expect HTTP 200 and `<event>:OK`.
   This signed probe grants nothing. Check callback latency against Unity's 400 ms budget and verify retries.

## Internal build and acceptance

- Set `LEVELPLAY_IOS_APP_KEY`, `LEVELPLAY_IOS_UNIT`, `LEVELPLAY_ANDROID_APP_KEY` and `LEVELPLAY_ANDROID_UNIT`
  in the EAS preview environment. Register each physical device in LevelPlay and confirm test inventory first.
  Then set `LEVELPLAY_TEST_DEVICES_CONFIRMED=1`. This is an operator confirmation. It cannot force test
  inventory on unregistered devices. Restrict distribution to registered testers.
- From apps/mobile, run `eas build --profile levelplay-test --platform all`. Use a new native build.
  On the test CMS publish `shop.ads.provider=levelplay` and `flags.rewardedAds=true`.
- Check both platforms and all five placements. Verify the privacy prompt before initialization, refusal,
  withdrawal, no fill, close before reward, offline recovery, daily cap, cooldown and club ticket bypass.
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
