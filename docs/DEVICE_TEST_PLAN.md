# Device test plan

For the tester who runs the app on phones before beta (T01-02, T03-03, T03-10, T04-06, T08-01, T08-05,
T01-V14-01). Unit tests, the Android emulator and a web preview do **not** count as device verification. A case is
PASS only when it was run on a physical phone and the evidence below was saved.

## Current status (2026-12-10; cases added 2026-12-11 not run)

| Evidence                                               | Status                                                                                                                                                                  |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Android emulator (`QuizMan_Pixel_8`, x86_64 debug APK) | Built, installed, signed in with a dev player (Codex, [local report][win]). Campus UI walked through on 2026-12-10: see the emulator results below.                     |
| Physical Android phone                                 | NOT RUN                                                                                                                                                                 |
| Physical iPhone                                        | NOT RUN (needs macOS/EAS and an Apple developer account)                                                                                                                |
| OAuth (Google, Apple, Facebook) on device              | NOT RUN (needs provider apps and redirect allowlists)                                                                                                                   |
| Guest link to an account that already exists           | NOT RUN: link a guest to a provider account that already has QuizMan progress; expect the choice, a second confirmation, no merge, and 切回訪客進度 in settings working |
| IAP sandbox                                            | NOT RUN (needs store products and RevenueCat project)                                                                                                                   |

### Emulator results (2026-12-10, not device evidence)

Run on `emulator-5554` (1080 × 2400) against the local stack, signed in as a development player. These results show
the flows work end to end; they do not make any case PASS.

| Case     | Emulator result                                                                                                                    |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| D-SOL-01 | Cost shown, exam stamp, credits 5 → 4                                                                                              |
| D-SOL-02 | Judging, explanation after judging, level clear and score 0 → 100 seen; Fever and checkpoint not reached                           |
| D-SOL-03 | Two lives lost to timeouts ("時間到" banner); revive offer showed the server price; report card correct after 交卷結算             |
| D-SOL-08 | Rematch label showed the cost and the credits held before the charge; the 0-credit path was not run                                |
| D-ROM-03 | One player only: lobby and chalkboard rendered; starting alone showed "至少需要 2 位玩家才能開始。" A two-player match was not run |
| D-ROM-04 | Simulated by stopping realtime for about 8 s: the app renewed its ticket and the lobby came back. Screen lock was not tested       |

Defects the walkthrough found are KI-EMU-01…04 in [KNOWN_ISSUES.md](KNOWN_ISSUES.md); 01–03 are fixed. Not run on
the emulator: account linking, OAuth, topic runs, IME, ranked, shop, accessibility settings.

## Devices

Minimum matrix. Record the exact model, OS version, keyboard app and build id for every run.

| ID  | Device class                                  | Why                                              |
| --- | --------------------------------------------- | ------------------------------------------------ |
| A1  | Low-end Android (≤ 3 GB RAM, Android 11–12)   | Performance, image loading, keyboard covering UI |
| A2  | Current Android (Pixel or Samsung, latest OS) | Baseline, TalkBack, App Links                    |
| I1  | Older iPhone (SE 2nd/3rd gen, iOS 17+)        | Small screen, Touch ID era layout                |
| I2  | Current iPhone (latest iOS)                   | VoiceOver, Universal Links, Apple sign-in        |

Keyboards: Gboard 注音 and 拼音 (Android), Samsung Keyboard 注音 (A1 if Samsung), iOS 注音 and 拼音, plus one
handwriting input.

## Setup

1. Start the local stack (`scripts/start-dev.ps1 -Mobile -LanAddress <PC IPv4>`, see
   [LOCAL_SETUP_WINDOWS.md](LOCAL_SETUP_WINDOWS.md)) or use staging when it exists.
2. Install a development build (ADR 0011): `npx expo run:android` for Android; EAS `development` profile for iOS.
3. Use test accounts only. Never test purchases with a real card.

## Evidence to save per case

Build id, device, OS, keyboard, date, tester, result (PASS / FAIL / BLOCKED), a screen recording or screenshots,
and for FAIL the steps and any API `requestId` from the error banner.

## Cases

### Start and account

| ID       | Steps                                              | Expected                                                                                           |
| -------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| D-ACC-01 | Fresh install → welcome                            | Chalkboard welcome with 開考！ stamp; guest copy says guests can play friend rooms without rewards |
| D-ACC-02 | Play as guest → try classic, shop purchase, ranked | Each is refused with a clear sign-in prompt; nothing is charged                                    |
| D-ACC-03 | Sign in with Google / Apple (iOS) / Facebook       | Returns to home with the same player; token refresh after 1 h works; sign-out returns to welcome   |
| D-ACC-04 | Guest → link an account                            | Progress kept; no wallet merge with another existing account                                       |
| D-ACC-05 | Delete account in profile                          | Confirmation, then signed out; signing in again does not restore the deleted player                |

### Solo

| ID       | Steps                                                 | Expected                                                                                                        |
| -------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| D-SOL-01 | Classic MC: start with 5 credits                      | Cost shown before start; exam stamp shows before the first question and can be tapped away; balance 4           |
| D-SOL-02 | Answer 15 questions                                   | Lives, progress dots, score from the server; Fever badge at 3 and 5 in a row; checkpoint stickers auto-credited |
| D-SOL-03 | Lose 3 lives                                          | Revive sheet shows price and balance; declining finishes; report card stamp shows levels cleared                |
| D-SOL-04 | Finish mid-level                                      | Report card notes the unfinished level's correct answers as not counted                                         |
| D-SOL-05 | Topic TEXT mode, 10 questions                         | Stars on the report card match the server result; first-clear stickers once                                     |
| D-SOL-06 | Kill the app mid-question, reopen within the deadline | Same question and deadline; no second charge                                                                    |
| D-SOL-07 | Airplane mode during an answer, then back             | Error banner; retry succeeds once; no duplicate answer                                                          |
| D-SOL-08 | Play again from the report card with 0 credits        | Button shows the real cost and balance; leads to 補充 instead of charging                                       |

### Typed answers and IME (T01-V14-01)

| ID       | Steps                                                             | Expected                                                                                        |
| -------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| D-IME-01 | 注音: type a 4-character answer; press return to pick a candidate | The first return commits the candidate and does **not** submit; a second return or 交卷 submits |
| D-IME-02 | 拼音: same as D-IME-01                                            | Same                                                                                            |
| D-IME-03 | Handwriting input                                                 | Text appears; submit works; no lost characters                                                  |
| D-IME-04 | Small screen (I1/A1) with keyboard open                           | Prompt, timer and 交卷/跳過 stay visible or scroll into view                                    |

If D-IME-01 fails on any keyboard, the app needs a submit-button-only mode for TEXT (record which keyboard).

### Rooms and ranked

| ID       | Steps                                                                                               | Expected                                                                                                  |
| -------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| D-ROM-01 | Create a room, share link to a second phone with the app installed                                  | Link opens the same lobby                                                                                 |
| D-ROM-02 | Same link on a phone without the app                                                                | Invite web page shows the room code to copy                                                               |
| D-ROM-03 | Start a 2-player MC match                                                                           | 本局規則 sheet before Q1; ✓ 已作答 appears for the opponent without revealing the answer; final standings |
| D-ROM-04 | Lock the screen for 20 s mid-match, unlock                                                          | Reconnects to the current question (the server-side part of KI-REV-03 may still fail this)                |
| D-ROM-05 | Mute an opponent, receive emotes                                                                    | No emote shown from the muted player; game unaffected                                                     |
| D-ROM-06 | 12 players (mix of devices/emulators)                                                               | Lobby full at 12; no lag spikes at reveal                                                                 |
| D-ROM-07 | Open an invite link after the room's link lifetime (`room.inviteTtlMs`) but before the lobby closes | 「這個邀請連結已過期…」 banner; joining with the room code still works                                    |
| D-RNK-01 | Ranked MC queue, then ranked TEXT outside 20:00–23:00 Taipei                                        | MC queues; TEXT card shows the schedule and the queue is closed                                           |
| D-RNK-02 | Two phones queue ranked MC                                                                          | Match found; Elo change shown on both; draw on equal score                                                |

### Profile record and history (handoff D, added 2026-12-11)

| ID       | Steps                                                 | Expected                                                                                                 |
| -------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| D-REC-01 | New player opens 我的                                 | 我的戰績 shows the empty card; 成就 shows 0/15 with locked and hidden (❔) entries; 里程碑 at 0          |
| D-REC-02 | Finish one classic run, return to 我的                | Games, questions, accuracy and 單局最高連對 match the report card; achievements unlocked once            |
| D-REC-03 | 我的 → 查看對局紀錄 → 單人 / 對戰, scroll to 載入更多 | Newest first, Taipei times, no duplicate rows across pages; ranked seasons listed with rating and record |
| D-REC-04 | Same account on a second phone                        | Same numbers on both phones (server values only)                                                         |

### Shop and payments (sandbox only)

| ID       | Steps                      | Expected                                                                 |
| -------- | -------------------------- | ------------------------------------------------------------------------ |
| D-SHP-01 | Buy an item with stickers  | Quote shows price and balance; confirm charges once; ✓ 已擁有 afterwards |
| D-SHP-02 | Buy a 汪鑽 pack in sandbox | Balance updates after the webhook; cancelling the sheet charges nothing  |
| D-SHP-03 | Refund in sandbox          | Debt shown; paid spending blocked until settled                          |

### Accessibility and settings (T03-10)

| ID       | Steps                                                                                          | Expected                                                                                                                                                        |
| -------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D-A11-01 | TalkBack / VoiceOver through home, a classic run and the report card                           | Every control has a label; options read as "選項 A：…" and, after reveal, "…，正確答案"; the timer (progressbar "剩餘 N 秒") must not be announced every second |
| D-A11-02 | System font size at maximum + in-app text size largest                                         | No clipped buttons; tab labels readable; answer cards wrap                                                                                                      |
| D-A11-03 | Reduce motion on (system and in-app)                                                           | Exam stamp skipped; no animations block answering                                                                                                               |
| D-A11-04 | Sound and haptics off                                                                          | No sound or vibration; scoring and timing unchanged                                                                                                             |
| D-A11-05 | Touch targets                                                                                  | All tappable controls ≥ 44 pt (iOS) / 48 dp (Android)                                                                                                           |
| D-SET-01 | 我的 → gear → 設定; turn each switch off and on, then restart the app                          | Each switch keeps its value after restart (saved on the server); airplane mode while switching shows an error and the switch flips back                         |
| D-SET-02 | Haptics off, then on, in a classic run                                                         | No vibration on lock, correct, wrong or Fever while off; vibration again when on                                                                                |
| D-SET-03 | 隱藏他人特效 / 關閉表情 in a two-phone friend room                                             | Opponent's lock gives no sound or vibration and their emotes are hidden; your own emotes still show                                                             |
| D-SET-04 | 省流量模式 on, open 靈感 and leave the app in the background                                   | No requests every 30 s on that screen; leaving and reopening a screen within 2 minutes sends no new request                                                     |
| D-SET-05 | 排行榜使用匿名代號 on                                                                          | Your entries on every leaderboard show your public alias, not your nickname                                                                                     |
| D-ACH-01 | 我的 → 查看全部成就與展示; pick three unlocked achievements, save, go back                     | 我的 shows the three under 展示中 in the order picked                                                                                                           |
| D-ACH-02 | Try to pick a fourth; tap a category chip                                                      | The fourth button reads 展示已滿 and is disabled; the list shows only that category with its unlocked/total                                                     |
| D-ACH-03 | A hidden achievement that is still locked                                                      | Shows ??? with no progress and no 展示 button                                                                                                                   |
| D-UPD-01 | Publish a staging release with `minClientVersion` above the build's version, then open the app | A full-screen 請更新 App with the current and required versions and no way past it; the same screen appears if a request returns `CLIENT_TOO_OLD`               |
| D-GST-01 | Start as a guest, close the app fully, open it again                                           | The link reminder shows once on each launch; 稍後再說 hides it until the next launch                                                                            |
| D-GST-02 | As a guest tap a gem pack in 商城, then link Google                                            | The link buttons show instead of the store sheet; after linking the reminder stops, the same progress is there and the gem pack opens the store                 |
| D-GST-03 | Sign in as account A, open 商城, sign out, sign in as B, buy a sandbox gem pack                | The gems arrive on B, not A                                                                                                                                     |

### Performance

| ID       | Steps                            | Expected                                                                                        |
| -------- | -------------------------------- | ----------------------------------------------------------------------------------------------- |
| D-PRF-01 | Cold start on A1                 | Home usable within 4 s on Wi-Fi; record the time                                                |
| D-PRF-02 | Image questions on 3G throttling | Image loads before the question opens or the question is not shown; no deadline lost to loading |
| D-PRF-03 | 30-minute session                | No crash; memory stable (Android profiler / Xcode)                                              |

## Automating later

Maestro flows for D-ACC-01/02, D-SOL-01..05, D-ROM-01/03 and D-SHP-01 once builds are stable (T08-01).

## Native smoke flows (Phase 2)

The flows are in `apps/mobile/.maestro`. Use an installed development or closed-test build pointed at the isolated API. Use a disposable, signed-in test account for the settings flow, and keep production purchases and ads out of the test suite. Test the guest tutorial independently on both platforms.

```sh
maestro test -e APP_ID=<installed-bundle-or-package-id> apps/mobile/.maestro/guest-tutorial.yaml
maestro test -e APP_ID=<installed-bundle-or-package-id> apps/mobile/.maestro/low-power-settings.yaml
```

Record the OS, device, build, release, app text scale and system accessibility settings. Verify the long text plus 16:9 fixture, four visible answer targets, reduced motion, short countdown, Traditional Chinese IME input, SFX, haptics and the system's privacy settings. The low-power toggle makes gameplay effects static and pauses background music, while the usual countdown and input remain interactive. No native-device test, frame-pacing benchmark or power measurement is recorded for these flows yet.

[win]: https://github.com/TzuChunHsu/quizman/blob/8bbf48bab6aec2c45471ec06aa3a68f943f75103/reports/windows-local-verification.md
