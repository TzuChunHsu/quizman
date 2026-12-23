# UI / UX

Implemented screens are in `apps/mobile/app` (expo-router). Copy is zh-TW. The visual language (campus exam theme,
tokens, components) is in [UI_DESIGN.md](UI_DESIGN.md).

**Status:** functional screens with the campus theme. The campus screens were run on the Android emulator on
2026-12-10 (home, classic run with timeout, level clear, revive, report card, friend-room lobby and reconnect); see
[IMPLEMENTATION_AUDIT.md §7.1](https://github.com/TzuChunHsu/quizman/blob/8bbf48bab6aec2c45471ec06aa3a68f943f75103/docs/IMPLEMENTATION_AUDIT.md#71-android-emulator-walkthrough-2026-12-10). No
physical-device run, no Owner-approved wireframes or clickable prototype (T00-06), no accessibility audit yet. Device cases are in [DEVICE_TEST_PLAN.md](DEVICE_TEST_PLAN.md).

## Update gate (NEW-UI-13)

When the published config's `minClientVersion` or `minProtocol` is above the build, or any request answers
`CLIENT_TOO_OLD`, the app covers every screen with 請更新 App, naming the current and required versions and pointing to
App Store or Google Play. It has no store link yet, because store listings do not exist (OWNER_SETUP_REQUIRED). Only a
new build clears it. Maintenance stays a banner on 首頁 plus the `MAINTENANCE` error text with retry, because during
maintenance the server refuses starting games and feature actions with `MAINTENANCE` while reads keep working. FAQ, support tickets, reports, terms and privacy pages wait for Owner
text (KNOWN_ISSUES).

## Screen map

| Route                  | Screen                                                                                                                                                          | States handled                             |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `/welcome`             | First launch: guest, or sign in with Apple (iOS) / Google / Facebook via Supabase OAuth + PKCE; development-only local login                                    | offline, auth error                        |
| `/(tabs)` 首頁         | Level/XP, wallet, 經典闖關 card, honour sticker card (`/v1/me` milestones), mode tiles, hot topics, announcements                                               | loading, error + retry, guest, maintenance |
| `/(tabs)/topics` 主題  | Search, category chips, stars/best/plays per tier, pool-not-ready tiers, cost confirmation                                                                      | empty search, guest, insufficient credit   |
| `/(tabs)/battle` 對戰  | Ratings, ranked card per answer mode with Taipei opening hours, friend rooms, leaderboards                                                                      | guest (ranked locked), queue closed        |
| `/(tabs)/shop` 商城    | Items by type and rarity, owned marker, wallet, quote → confirm, gem packs                                                                                      | price changed, owned, guest, loading/error |
| `/(tabs)/profile` 我的 | Level/XP and ratings, record (stats, achievements, milestones, collection); gear and buttons open 設定 and 編輯個人資料                                         | guest                                      |
| `/settings` 設定       | Switches grouped as 聲音與震動 / 畫面 / 隱私與流量, each with a line on what it changes; volume, text size; account linking, support, sign-out, delete account  | save fails (switch rolls back)             |
| `/profile-edit`        | Nickname                                                                                                                                                        | nickname cooldown                          |
| `/classic`             | Entry quote (credit cost), start or resume the active run                                                                                                       | insufficient credit, active run exists     |
| `/run/[runId]`         | Exam stamp, question sheet, timer (server-offset clock), lives, progress, Fever, judged result with explanation, checkpoint stickers, revive offer, report card | timeout, reconnect, pool exhausted         |
| `/credits`             | Free/reserve credits, regen, exchange offers (quote → confirm)                                                                                                  | daily limit, reserve cap                   |
| `/leaderboard`         | Ranked, classic and topic boards by answer mode; your own place on the board shown above the list                                                               | empty board                                |
| `/room`                | Create room (mode, count, time, combo/climax) or join by code                                                                                                   | room full, not found                       |
| `/match/[roomId]`      | Lobby (ready, host start, share link, per-player mute), rules sheet, live match (✓ 已作答, reveal, standings), emotes, result                                   | reconnect, host transfer, closed           |
| `/ranked`              | Queue by answer mode, wait time, keep-waiting prompt, match found                                                                                               | queue closed (schedule / content), cancel  |
| `/r/[code]`            | Deep link into a room (also served as a web page by `apps/invite-web` when the app is not installed)                                                            | expired room                               |

## Principles

- No server data is invented client-side: scores, balances, rewards and timers come from the server. The local timer
  only displays `deadline − serverNow`.
- Every effect (sound, haptics, the exam stamp) can be turned off and never blocks answering or changes timing.
- Prices are always shown with the current balance before any spend; nothing is charged automatically, including
  再來一局.
- Guests see clear prompts to sign in before purchases, formal runs, ranked and leaderboards.
- Guests (Owner decision 2026-12-11): play without signing in; tapping a gem pack opens the link buttons (Google,
  Facebook, and Apple on iOS) instead of an error; once per launch a reminder says unlinked progress is lost with the
  device, with the same buttons and 稍後再說. Linking keeps the same user id.
- Correct answers are not in the client until reveal, so the UI cannot leak them.

## Still to do

Owner-approved wireframes (T00-06); guest tutorial (KI-UX-01); audio assets (KI-UX-04); cosmetics art and mastery
badge (KI-UX-02/05); official offer-code entry (KI-REV-05); device and accessibility runs; store screenshots.
