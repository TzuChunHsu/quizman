# ADR 0047 — Opt-in adaptive ranked opponents

Implementation for T05-01, T05-03, T05-04, T05-05 and T05-07. Rated play remains pending separate ranking and economy approval.

## Matching and consent

The queue defaults to human-only play. Players on either open track can opt into practice. The existing release resolver fills missing keys from the versioned defaults and respects explicit release settings. Typed duels still require a ready published topic pool and the scheduled queue window. With `matchmaking.rivals.enabled` and the corresponding track switch on, the mobile selection screen explains the terms before queue entry, including quick entry and rematches. The checkbox starts unchecked. Older clients and clients that omit consent continue to wait for a person. No ticket, user identifier, rating or answer is accepted in the URL. Only the opt-in bit travels in the queue query string.

The queue uses its existing schedule, season, release, availability and RTT checks. Each tick pairs eligible humans first. A remaining opted-in ticket gets one random wait window from the current tier. Its existing handoff deadline and the API's lock recheck still apply. Only the human has a real reservation. The rival has a match-local identifier, an unprefixed nickname, and no login, profile, wallet, socket or leaderboard seat. Each mode retains the last 20 role IDs for the most recent 1,000 users.

## Shop appearances

The opt-in explicitly identifies the computer fallback before entry. The review and history indicate a fill-in match. No player profile is invented. Once a single human reservation commits, the API samples item IDs from the active shop, including only the current rotation when the shop uses it. Positive prices, sale dates, item visibility, revocations and the existing purchase and cosmetics switches apply. A failed lookup leaves the seat undecorated. Room initialization pins the outfit, and only the usual public looks endpoint resolves art. This issues no inventory, quote or entitlement.

Both tracks can show avatars, frames, nameplates and victory animations. Choice matches can also show a tug pet and stickers. A voluntary frame preview links to the shop after settlement. Closing the shop or disabling opponent cosmetics stops new outfits. Older clients ignore new slots. Reverting to the previous Workers after draining typed practice matches restores choice-only defaults.

## Difficulty

The signed track rating determines the distribution of opponents. The default absolute gap bands 0–10, 11–40, 41–80 and 81–120 have weights 20/40/30/10 percent with a random direction. A lower maximum scales all bands. Skills interpolate continuously through 18 anchors between 600 and 2100, clamping outside the curve. Each row gives rating, three accuracy percentages, response, recall and character times in milliseconds, and skip percentage when unsure. Images add recognition time within their parent track.

The room keeps the selected profile, form, calculated skills and pending action in private durable storage. It commits the action before sending the question. Opening a new question or turn can schedule a new action. Reconnection and human submissions cannot reroll a pending action. Alarm processing runs clock expiry first and uses real server time. Late moves lose to the deadline. Normal option validation, text judgment, skips, wrong-answer penalties and scoring apply. The two players' blind choices meet only in the plan. Live decisions use Web Crypto. The synthetic benchmark uses a seeded source.

## Settlement and rollout

The API binds the human, opponent and rating to the existing private plan. The signed settlement uses the usual inbox, activity locks, caps and transaction. The only persisted player row belongs to the human. A rival game never increments placement count, qualification games, win streak, medals or human mission progress. A ranked human's updated rating can affect their existing leaderboard position and peak tier. AI-only games do not qualify anyone for a leaderboard or a new-season carryover.

The default dailyRated value is zero. If rated play is approved later, the limits are at most five rated games per Taipei day across tracks and a net gain of 100 per track and season. A loss or forfeit consumes a game. The ceiling is the lower of 1499 and one point below Diamond. At a cap, practice gives no rating, XP or coins. Rated play uses 50% of base K, no placement multiplier or performance bonus. Positive gains and the reduced coins and XP require submissions on at least half the human prompts. Season totals use two non-date counters per participating account and track per season. The daily cleanup retains these counters. There is no migration or new runtime dependency.

The first deployment shipped with the switch off. Practice is opt-in and carries no rating or rewards. Before activating rated play, test both tracks on devices, check the worker rollback versions, get ranking and reward sign-off and validate a practice-only release with dailyRated set to zero. Disabling the switch in a new release stops new AI handoffs. Drain pinned matches before rolling back code that understands their signed settlements.

## Timing

The room budgets separate time for the prompt, each option, image recognition, negative wording, deliberation and typed input. It estimates scan time from visible code points, with distinct weights for Latin letters, numbers, punctuation and other characters. Each profile has a stable reading pace with per-question variation. Time pressure only shortens deliberation. Reattempting the same duel question incurs a partial rescan. When no plausible typed guess is available, the rival passes instead of submitting filler. Neither an approaching deadline nor the other seat's submission can force a faster move.

## Calibration

Run `pnpm --filter @ka/shared exec node --import tsx ../../services/realtime/bench/rivals.ts`. The fixture plays 100,000 ten-question matches per rating at ten ratings, with equal seats, four easy, four normal and two hard questions, and no network delay. On the initial curve, the first seat's result with half credit per draw ranged from 49.6235% to 50.111%. Accuracy rose from 44.56% at 700 to 91.83% at 1900. Mean times fell from 6,244 ms to 2,378 ms. This checks seat symmetry and the direction of the curve. Human win rates, real network timing and device interaction still need measurement. No live self-tuning or forced wins.
