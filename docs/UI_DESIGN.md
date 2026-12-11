# UI design — campus exam theme

For designers and app developers. Implements the v1.5 campus direction (plan §05, §19.5) in code. It is a working
design in the app, not an Owner-approved visual design: T00-06 (wireframes / clickable prototype) and device review
([DEVICE_TEST_PLAN.md](DEVICE_TEST_PLAN.md)) are still open, and final art (avatars, frames, nameplates, sounds) comes
from the Owner.

## Idea

A Taiwanese classroom: content sits on **exam paper** (cream, ruled lines, red margin), headers are a **chalkboard**,
grading is done in **red pen**, and progress is **stickers** on an honour card. The theme only dresses server data:
scores, balances, prices, rewards and timers always come from the API. No animation awards anything, and every
effect can be skipped or turned off without changing timing or scoring.

## Tokens (`apps/mobile/src/theme.ts`)

| Token                       | Value                           | Use                                               | Contrast (WCAG)                     |
| --------------------------- | ------------------------------- | ------------------------------------------------- | ----------------------------------- |
| `paper` / `paperDeep`       | `#FBF8F1` / `#F3EEDF`           | Screen and sheet backgrounds                      | —                                   |
| `ink` / `inkMuted`          | `#1F2933` / `#52606D`           | Body text / secondary text                        | 13.9:1 / 6.1:1 on paper             |
| `chalk` / `chalkDeep`       | `#2F4F3E` / `#233D30`           | Chalkboard headers                                | —                                   |
| `chalkText` / `chalkYellow` | `#F4F1E8` / `#F6E27A`           | Text on the board / highlights                    | 8.0:1 / 7.0:1 on chalk              |
| `red` / `redSoft`           | `#C62828` / `#FDECEA`           | Red pen: stamps, wrong answers, active tab, CTA   | 5.3:1 on paper; white on red 5.6:1  |
| `green` / `greenSoft`       | `#2E7D32` / `#E8F5E9`           | Correct answers                                   | 4.8:1 on paper; 4.6:1 on greenSoft  |
| `blue` / `blueSoft`         | `#1565C0` / `#E3F2FD`           | Selected option, info                             | 5.4:1 on paper                      |
| `gold` / `goldSoft`         | `#8F5E0A` / `#FFF6DB`           | Stars, Fever, announcements                       | 5.3:1 on paper; white on gold 5.6:1 |
| `line`, `margin`, `wood`    | `#DCE6F0`, `#EFB7B3`, `#8D6E63` | Ruled lines, red margin, board frame (decorative) | —                                   |
| `sticker[]`                 | 5 sticker colours               | Filled cells on the honour card (with a ★ glyph)  | decorative                          |

Spacing 4/8/12/16/24/32; radius 6/10/16/pill; type 13/16/22/30, all scaled by the in-app text size setting and
capped. Minimum touch target 48 (`touch`); small pills and chips reach it with `hitSlop`.

Colour is never the only signal: correct/wrong answers carry ◯ 正解 / ✕ 你的答案, selection a filled letter bubble,
chips a ✓, locked players ✓ 已作答.

## Components (`apps/mobile/src/components/campus.tsx`)

| Component                               | Purpose                                                                                                                                                                                                                             |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Chalkboard`, `Chalk`                   | Header board with wooden frame and chalk text                                                                                                                                                                                       |
| `PaperSheet`                            | Exam sheet with ruled lines and red margin for questions, confirmations and report cards                                                                                                                                            |
| `RedStamp`                              | Rotated red stamp for objective results only: 三星/二星/一星/再挑戰, 過 N 關/交卷, match rank                                                                                                                                       |
| `ExamStartOverlay`                      | 開考！ stamp before the first question. Shown **before** `/next`, so it never uses answer time; tap to skip; with reduce motion (system or in-app 減少動態效果) it appears without animation for 0.7 s; `ui.examStamp` turns it off |
| `StickerCard`                           | 榮譽集點卡: today's milestone stickers vs the shared daily cap; whole cells only (1 cell = 10 stickers); `ui.stickerGridPerRow` per row                                                                                             |
| `Pill`, `Chip`                          | Wallet amounts; category filters                                                                                                                                                                                                    |
| `LivesBar`, `ProgressDots`              | Lives (❤️/🤍) and level progress (◉ answered, ◎ current, ○ upcoming)                                                                                                                                                                |
| `FeverBadge`, `MultiplierBadge`         | Fever from the server streak (`presentation.feverTiers`); final-question multiplier from the match rules                                                                                                                            |
| `ProgressBar`                           | XP bar from the server level projection                                                                                                                                                                                             |
| `LoadingView`, `EmptyView`, `ErrorView` | Consistent states with retry                                                                                                                                                                                                        |

Formatting rules live in `src/lib/campus.logic.ts` and are unit-tested (`campus.test.ts`).

## Navigation

Bottom tabs (`app/(tabs)`): 🏫 首頁, 📚 主題, ⚔️ 對戰, 🛍️ 商城, 🎒 我的. Runs, matches, ranked queue, rooms, credits,
leaderboards and invite links are stack screens above the tabs with a 返回 back button.

| Screen      | Layout                                                                                                                                                                                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 首頁        | Board with nickname, level/XP and wallet pills; red 經典闖關 開考 card; honour card; mode tiles; hot topics; announcements                                                                                                                                               |
| 主題        | Search, category chips, topic cards with stars/best/plays per tier, 題庫準備中 for tiers without a pool, cost confirmation on a sheet                                                                                                                                    |
| 對戰        | Board with ranked ratings; one card per answer mode with opening hours (`ranked.schedule`, Taipei time); friend room; leaderboards; guests see why ranked is locked                                                                                                      |
| Run         | Status strip (progress, lives, score, Fever); exam-sheet question with lettered bubbles; red-pen ○/✕ and explanation after judging; "⏰ 時間到" banner when the timer runs out; revive offer and report card on sheets; header 作答中 → 已交卷                           |
| Report card | Red stamp, big score, stars, unfinished-level progress marked as not counted, reward list; 再來一局 shows the real cost and balance and never charges by itself                                                                                                          |
| Match       | Lobby board with per-player mute; 本局規則 sheet before Q1 (fixed rules: time, base score, speed bonus, final multipliers, ties are draws); scoreboard; standings sheet with rank stamp; 離開 leaves the room; if the connection cannot be restored, a banner and 回首頁 |
| 商城        | Wallet strip, type and rarity labels, ✓ 已擁有, note that nothing is a random draw                                                                                                                                                                                       |
| 我的        | Board with level/XP and ratings (W/L/D); settings (sound, haptics, reduce motion, text size, privacy); account                                                                                                                                                           |

## Motion and sound

- The only animation (the exam stamp) respects the system and in-app reduce-motion settings and can be skipped by a tap.
- No animation blocks answering or delays a request; the exam stamp runs before the question is opened.
- Sound needs licensed assets (KI-UX-04); haptics follow the same cue rules.

## Copy

Errors are shown as fixed zh-TW sentences chosen by error code (`src/lib/errors.logic.ts` for the API,
`src/lib/ws.logic.ts` for rooms), never as the server's English message. Examples: "至少需要 2 位玩家才能開始。",
"你已經在其他房間、排位佇列或對戰中，請先離開再試。". Unknown codes fall back to a generic sentence with the code.

zh-TW. Resource names come from config (`resources.displayNames`): 愛的小手, 好寶寶貼紙, 滿分考卷. The retired names
(入場券, 金幣, 鑽石, 寶箱) are tested never to appear in the display config fallback. The 愛的小手 icon is a friendly high-five, never a punishment.

## Open

- Owner review of this direction and of the tab structure (T00-06).
- Real art for cosmetics and the 9-star mastery badge (KI-UX-02, KI-UX-05).
- Device runs: layout on small screens, IME, TalkBack/VoiceOver, large text (DEVICE_TEST_PLAN). The Android emulator
  walkthrough (IMPLEMENTATION_AUDIT §7.1) does not replace them.
- Guest tutorial screen (KI-UX-01).
