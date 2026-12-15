# UI redesign screenshots (2026-12-11)

> Historical screenshots are archived in the [December 15, 2026 repository snapshot](https://github.com/TzuChunHsu/quizman/tree/b9c908c836ba9dd0ae615011d22e27efa1e200d1/reports/screens). Generated PNGs are no longer tracked on main; rerun the screenshot script for current evidence. The automated tests remain tracked and required by CI.

`before/` is the previous UI and `after/` is the 「搶答鈴 × 台灣校園」 redesign ([DESIGN_SYSTEM.md](../../docs/DESIGN_SYSTEM.md)).
`before-after.png` puts the 15 screens that exist in both side by side (`python3 tools/brand/compare_screens.py
reports/screens/before reports/screens/after reports/screens/before-after.png`). Both sets were captured on the same
local stack: PostgreSQL, the synthetic test release (test questions, not real content), the Node API, realtime through
wrangler local, and the Expo web preview at iPhone 13 size (`scripts/dev-linux.sh web`, `node scripts/screens.mjs`).

**How `before/` was captured.** It is commit `40e8324` (the last commit before the redesign) checked out in a separate
worktree, with only the web storage adapter from `apps/mobile/src/lib/supabase.ts` copied in so the session survives a
browser reload. No screen code was changed. That build sends every cold deep link back to Home (its auth gate redirects
before the stored session loads), so the old screens were reached by in-app navigation after signing in, not by
opening each URL. An earlier `before/` set that opened URLs directly was all Home screens and has been replaced. The
same local account (player2) appears in both sets at different times, so its balances and records differ. The old
build had no tutorial route, so `14-tutorial` has no "before".

**What these prove, and what they do not.** They show layout, copy and state handling as rendered by
react-native-web against the real API. They do not show native behaviour: IME composition, haptics, safe-area
notches, App Store / Google Play sheets, OAuth linking and push. Those stay on the device plan
([DEVICE_TEST_PLAN.md](../../docs/DEVICE_TEST_PLAN.md)). No screen is marked device-verified here.

| Screen                     | Files                                    | Web preview                                                    | Device |
| -------------------------- | ---------------------------------------- | -------------------------------------------------------------- | ------ |
| Welcome                    | `00-welcome`                             | Captured (local-login variant; store sign-in buttons need device) | Not yet |
| Home                       | `01-home`                                | Captured, live data                                            | Not yet |
| Topics + difficulty sheet  | `02-topics`                              | Captured                                                       | Not yet |
| Battle tab                 | `03-battle`                              | Captured                                                       | Not yet |
| Shop (福利社)               | `04-shop`                                | Captured; purchase sheet not opened in the run                 | Not yet |
| Profile (我的)              | `05-profile`                             | Captured                                                       | Not yet |
| Settings                   | `06-settings`                            | Captured                                                       | Not yet |
| Classic entry + confirm    | `07-classic`, `20-classic-confirm`       | Captured, real quote                                           | Not yet |
| Achievements               | `08-achievements`                        | Captured                                                       | Not yet |
| History                    | `09-history`                             | Captured                                                       | Not yet |
| Leaderboard                | `10-leaderboard`                         | Captured (empty season board; podium not exercised)            | Not yet |
| Play credits (愛的小手)     | `11-credits`                             | Captured, live countdown                                       | Not yet |
| Ranked queue               | `12-ranked`                              | Captured idle state; searching state needs a second queued player | Not yet |
| Friend room setup          | `13-room`, `30-room-setup`               | Captured                                                       | Not yet |
| Tutorial                   | `14`, `16`–`19b`                         | Played through: correct, wrong, typed answer, certificate       | Not yet |
| Profile edit               | `15-profile-edit`                        | Captured                                                       | Not yet |
| Classic run                | `21`–`26`                                | Played: ready, question, correct, wrong, revive offer, report card | Not yet |
| Room lobby (host / guest)  | `31-room-lobby-guest`, `32-room-lobby-host` | Two accounts, real realtime service                         | Not yet |
| Match play + reveal        | `33`–`35`                                | Two accounts answering                                         | Not yet |
| Match result               | `36-match-end`, `37-match-end-guest`     | Both players' certificates                                     | Not yet |
| Maintenance (停課公告)      | `40-maintenance`                         | Forced in the browser by rewriting the config response         | Not yet |
| Update required            | `41-update-required`                     | Forced in the browser (`minClientVersion` 99.0.0)              | Not yet |
| Offline                    | `42-offline`                             | Forced in the browser by aborting `/v1/me`                     | Not yet |

Not captured: the ranked lobby (VS banner) and searching state, the shop and credit confirmation sheets, invite
deep links (`/r/CODE`), the guest home and guest link prompts (the local accounts are registered) and large text.
`small/` repeats the tour and the tutorial and classic flows at iPhone SE size (375×667), the smallest supported
screen.
