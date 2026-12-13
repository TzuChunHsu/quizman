# Screen inventory

Every Expo Router route in `apps/mobile/app` and every screen named in the Owner's final spec (§4, §23.7), with what
exists in code, which states it handles, and what evidence exists. Kept by the integration task; update it in the same
PR as any screen change.

Status values:

- **Implemented**: the screen exists in code and is reachable in the app.
- **Partial**: exists, but a part the spec names is missing (listed in Notes).
- **Missing**: no screen yet.
- **Behind flag**: implemented, hidden until a feature flag is on.

Device evidence: as of 2026-12-13 **no screen has been run on a native Android or iOS device or emulator from this
integration task**, and no native screenshots exist. Every row below is therefore "not device-verified". Logic is
covered by `apps/mobile` unit tests (vitest, 28 files) and `tsc`. Native runs and screenshots are a §17 item in
`docs/FINAL_COMPLETION_TRACKER.md`.

## Routes

| Route                 | Purpose                                                                     | States handled in code                     |
| --------------------- | --------------------------------------------------------------------------- | ------------------------------------------ |
| `_layout.tsx`         | Root stack, fonts, splash hold, audio, data-saver query policy, offline bar | splash, offline banner                     |
| `(tabs)/_layout.tsx`  | Bottom tabs 首頁／主題／對戰／造型館／我的                                  | —                                          |
| `welcome.tsx`         | First launch: brand, guest play, Google / Facebook / Apple                  | sign-in error                              |
| `tutorial.tsx`        | Free practice on the real answer sheet, no server calls                     | warn banner                                |
| `(tabs)/index.tsx`    | Lobby: HUD, buzzer start, mode tiles, 今日進度／每週補給／月卡, milestones  | loading, error, info, warn                 |
| `classic.tsx`         | 經典闖關 entry: answer mode, rules, bests, cost confirmation                | error                                      |
| `run/[runId].tsx`     | Solo run: question, lives, score, combo, Fever, checkpoint, revive, results | loading, error, warn, success, reconnect   |
| `(tabs)/topics.tsx`   | Topic list with covers, search, filters, sort                               | empty, error                               |
| `topic/[topicId].tsx` | Topic detail: modes, stars, mastery, rewards, entry cost                    | empty, error, warn                         |
| `(tabs)/battle.tsx`   | Ranked standing, queues with hours, friend rooms, leaderboards              | info                                       |
| `ranked.tsx`          | Ranked queue: waiting, match found, handoff to the match                    | error                                      |
| `room.tsx`            | Friend room: join by code, create quiz room, create 逛三園 room (flag)      | error                                      |
| `match/[roomId].tsx`  | Lobby, shared entry payment, live quiz match, 逛三園 stage, results         | loading, error, warn, reconnecting, closed |
| `r/[code].tsx`        | Invite deep link → join                                                     | loading, error                             |
| `(tabs)/shop.tsx`     | 造型館: wallet, ad tiles, store entry, shelves, quote + confirm, equip      | empty, error, info                         |
| `store.tsx`           | 儲值與禮包: 破冰首儲包, 月卡, 汪鑽 packs (blocked until store products)     | empty, error, info                         |
| `credits.tsx`         | 靈感: free slots, reserve, countdown, exchanges                             | empty, error                               |
| `(tabs)/profile.tsx`  | 我的: ID card, report card, badges, milestones, links                       | info                                       |
| `profile-edit.tsx`    | Nickname edit                                                               | —                                          |
| `achievements.tsx`    | Achievements and showcase                                                   | empty, error                               |
| `history.tsx`         | Play history and ranked season summary                                      | empty, error                               |
| `leaderboard.tsx`     | Ranked and classic PURE boards per answer mode                              | empty, error                               |
| `mail.tsx`            | Official mailbox, reward letters, claim with idempotency                    | empty, error, info                         |
| `settings.tsx`        | Sound, haptics, volume, reduce motion, text size, data saver, account       | —                                          |

## Spec §4 screens

| Area    | Screen (spec)                     | Where                                                       | Status      | Notes                                                                                                                                       |
| ------- | --------------------------------- | ----------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Account | Splash                            | `app.json` splash + `_layout.tsx` hold                      | Implemented | Brand splash image from `assets/brand`.                                                                                                     |
| Account | Welcome / sign-in / guest         | `welcome.tsx`                                               | Implemented | Google, Facebook, Apple buttons; guest play per Owner rule.                                                                                 |
| Account | Nickname                          | `profile-edit.tsx`                                          | Implemented | Not part of a first-run flow; reachable from 我的.                                                                                          |
| Account | Avatar choice                     | `(tabs)/shop.tsx` equip                                     | Partial     | Avatar is equipped from the collection; no first-run picker.                                                                                |
| Account | Interactive tutorial + done       | `tutorial.tsx`                                              | Implemented | Practice only, nothing recorded.                                                                                                            |
| Account | Guest → linked account            | `LinkAccountButtons` in settings / shop                     | Implemented | Bind reminder on launch for unbound guests.                                                                                                 |
| Account | Error and reconnect               | match/run banners, `_layout` offline bar                    | Implemented |                                                                                                                                             |
| Home    | HUD, start, modes, bento, notices | `(tabs)/index.tsx`                                          | Implemented | 三種貨幣, 今日進度, 每週補給, 月卡, milestones, popular topics, news.                                                                       |
| Classic | Mode, cost confirm, run, results  | `classic.tsx`, `run/[runId].tsx`                            | Implemented | Lives, score, combo, Fever, checkpoint, revive, report card, play again.                                                                    |
| Classic | Personal best moment              | `run/[runId].tsx`                                           | Partial     | Bests shown on entry; no dedicated "new personal best" moment found.                                                                        |
| Topics  | List, cover, search, filter, sort | `(tabs)/topics.tsx`                                         | Implemented |                                                                                                                                             |
| Topics  | Detail, stars, mastery, retry     | `topic/[topicId].tsx`                                       | Implemented | No public topic board (Owner decision).                                                                                                     |
| Ranked  | Home, queue, match found          | `(tabs)/battle.tsx`, `ranked.tsx`                           | Implemented |                                                                                                                                             |
| Ranked  | VS intro, stage, reveal, results  | `match/[roomId].tsx`                                        | Implemented | VsBanner, scoreboard, lock marks, reveal, certificate.                                                                                      |
| Ranked  | Rank change and promotion moment  | —                                                           | Missing     | No promotion animation; rating shown on battle tab and history.                                                                             |
| Ranked  | History, streaks, win rate        | `history.tsx`                                               | Partial     | Season lines and rows; streak and win-rate display not confirmed.                                                                           |
| Rooms   | Create, join, invite, lobby       | `room.tsx`, `match/[roomId].tsx`, `r/[code].tsx`            | Implemented | Shared entry payment (「任一人支付一次」).                                                                                                  |
| Rooms   | Play again                        | —                                                           | Missing     | Results go back to 對戰／首頁; no rematch in the same room.                                                                                 |
| Rooms   | 逛三園 settings, stage, results   | `room.tsx`, `match/[roomId].tsx`, `components/survival.tsx` | Behind flag | PR #29. No share card, no rematch, no outside spectators (KI-CS-04).                                                                        |
| Shop    | Shelf, categories, cards, buy     | `(tabs)/shop.tsx`                                           | Implemented | Quote then confirm; insufficient balance message.                                                                                           |
| Shop    | Item detail and try-on preview    | `(tabs)/shop.tsx`, `components/game.tsx`                    | Partial     | Card preview only; no full-screen try-on of backgrounds, banners, effects.                                                                  |
| Shop    | Rendering of all 11 types         | `components/game.tsx`                                       | Partial     | Avatar, frame, title rendered; nameplate slices, backgrounds, VS banner, answer effect, victory animation not yet drawn from the art files. |
| Profile | Card, badges, showcase, records   | `(tabs)/profile.tsx`, `achievements.tsx`                    | Implemented |                                                                                                                                             |
| Other   | Leaderboards                      | `leaderboard.tsx`                                           | Implemented | Ranked + classic PURE.                                                                                                                      |
| Other   | Mail, claim all                   | `mail.tsx`                                                  | Implemented |                                                                                                                                             |
| Other   | Settings: sound, haptics, volume  | `settings.tsx`                                              | Implemented |                                                                                                                                             |
| Other   | Dark mode                         | system colour scheme (`theme.ts`)                           | Implemented | Follows the system; no in-app switch.                                                                                                       |
| Other   | Reduce motion, text size          | `settings.tsx`                                              | Implemented |                                                                                                                                             |
| Other   | Low-power mode                    | —                                                           | Missing     | Data saver exists; no separate low-power visual mode.                                                                                       |
| Other   | Account deletion, support         | `settings.tsx`                                              | Implemented |                                                                                                                                             |
| Other   | Report                            | `PlayerRecord`, run report                                  | Partial     | Question report in runs; player report entry not confirmed.                                                                                 |
| Other   | Loading / empty / error / offline | shared `LoadingView`, `EmptyView`, `ErrorView`, offline bar | Implemented | `profile-edit`, `settings` have no loading state of their own.                                                                              |

## How to update

1. Add or change a route: add or edit its row in **Routes** and the matching **Spec** rows.
2. Device evidence: when a native run is done, add a column link to the screenshot folder and the device, and change
   the device-evidence paragraph above.
