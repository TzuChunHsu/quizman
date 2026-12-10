# UI / UX

Implemented screens are in `apps/mobile/app` (expo-router). Copy is zh-TW. **Status:** functional screens with a
basic theme. They have not been run on a device, there are no designed wireframes or clickable prototype (T00-06),
and no accessibility audit yet.

## Screen map

| Route             | Screen                                                                                                                                                                | States handled                            |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `/welcome`        | First launch: play as guest, or sign in (Google / Apple via Supabase OAuth + PKCE; Facebook not wired yet)                                                            | offline, auth error                       |
| `/`               | Home: credits with regen timer, coins/gems, mode entry points, announcements                                                                                          | maintenance, client too old               |
| `/classic`        | Entry quote (credit cost), start or resume the active run                                                                                                             | insufficient credit, active run exists    |
| `/run/[runId]`    | Question, timer (server-offset clock), lives, combo, level/stage, judged result with explanation, checkpoint chest, revive offer with price and balance, final result | timeout, reconnect, pool exhausted        |
| `/topics`         | Topic list with stars per difficulty; starts a 10-question run                                                                                                        | locked/disabled tier                      |
| `/credits`        | Free/reserve credits, regen, exchange offers (quote → confirm)                                                                                                        | daily limit, reserve cap                  |
| `/shop`           | Items (quote → confirm), gem packs (RevenueCat), equipment                                                                                                            | price changed, owned, guest               |
| `/leaderboard`    | Ranked and classic boards by answer mode                                                                                                                              | empty board                               |
| `/profile`        | Nickname, tier/rating, XP level, settings (sound effects, haptics, reduced motion, privacy), sign-in upgrade, delete account                                          | nickname cooldown                         |
| `/room`           | Create room (mode, count, time, combo/climax) or join by code                                                                                                         | room full, not found                      |
| `/match/[roomId]` | Lobby (ready, host start, share link), live match (locked indicators, reveal, standings), emotes, result                                                              | reconnect, host transfer, closed          |
| `/ranked`         | Queue by answer mode, wait time, keep-waiting prompt, match found                                                                                                     | queue closed (schedule / content), cancel |
| `/r/[code]`       | Deep link into a room (also served as a web page by `apps/invite-web` when the app is not installed)                                                                  | expired room                              |

## Principles

- No server data is invented client-side: scores, balances and timers come from the server. The local timer only
  displays `deadline − serverNow`.
- Every effect (sound, haptics, animations) can be turned off and never blocks answering or changes timing.
- Prices are always shown with the current balance before any spend; nothing is charged automatically.
- Guests see clear prompts to sign in before purchases and leaderboards.
- Correct answers are not in the client until reveal, so the UI cannot leak them.

## Still to do (needs design and devices)

Wireframes and visual design, onboarding/tutorial flow and text-size setting (T03-10), Facebook login (T02B-01), topic leaderboard screen, audio assets (T03-08), cosmetics art (T06-04),
accessibility testing (VoiceOver/TalkBack, font scaling) and store screenshots.
