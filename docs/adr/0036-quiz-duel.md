# ADR 0036: 極限攻防 (Quiz Duel) replaces typing ranked; CMS V2 editor improvements

Status: accepted (Owner request and update, 2026-12-18). `flags.quizDuel` defaults to **on** by the Owner's word
("新模式開關預設開啟"). A release stored before this change keeps the duel off (`FLAGS_ADDED_OFF`), so the hosted
game changes only when the Owner publishes a new release. Every number is a draft for the Owner (`quizDuel` group).

## Context

Typing ranked asked both players the same question at the same time, like the multiple-choice mode. The Owner asked
for a turn-based typing duel on chess clocks instead, also in friend rooms, and said the old typing-ranked records do
not need to be kept (the game has not opened to players). The same request asked for CMS improvements.

## Decision

1. **Rules (server-authoritative, pure engine in `packages/game-engine/src/quiz-duel.ts`).** Two players, typed
   answers, alternating turns. Each player has their own clock (default 60 s) that runs only during their turn.
   - Wrong answer: −2 s, keep the question and the turn. Skip: −4 s, new question, keep the turn. Three wrong answers on
     one question: the server replaces it at no extra cost.
   - Correct answer: the turn passes after a short paused hand-over (1.5 s by default).
   - A player whose clock reaches zero loses the leg. Best of three by default. Random opener, reversed in leg two.
     Stop at 2–0. At 1–1 reset both clocks to deciderSeconds (30). An independent server bit pinned at
     creation assigns heads to the opening starter and tails to the other player. Reveal only at the break.
     The pause lasts max(legBreakMs, coinFlipMs). Zero coinFlipMs skips animation. Existing one and two leg
     releases keep their rules. Publish legs=3 to switch an existing two-leg release.
   - Leaving, or a reconnect grace that runs out, forfeits the remaining legs. A disconnect does not pause the clock.
   - The clock is computed from the Durable Object's own timestamps and alarms. Loading and network latency outside a
     turn (hand-over, leg break, countdown) cost nothing.
   - No paid time, hints or revives exist in the mode.
2. **Questions.** One plan per match from the existing planner, TEXT_ENTRY only, difficulty quota 50/40/10 by default,
   up to `planQuestions` (default 60, minimum 20 after the planner's fallback). The plan is read in windows of eight and
   paired by difficulty and answer length, so the two players get comparable questions in the same order. Text, image
   and image-text prompts all work because the duel uses the existing public question payload.
3. **Settlement.** The room reports each player's legs won as the total, so the existing settlement makes equal legs a
   draw. The question count is the number of questions shown; exposure is the highest plan position shown plus one, a
   conservative bound for the answer-exposure record. Settlement limits rose from 30 to 120 questions.
4. **Where it appears.** Ranked TEXT_ENTRY becomes 極限攻防 (same queue, rating track and leaderboard; the app relabels
   it). Friend rooms get a 1-on-1 極限攻防 option (`quizDuel.friendRooms`); multi-player typing rooms keep the existing
   simultaneous format.
5. **CMS V2 (repeatable startup setup, drafts only).**
   - The question tables get editor-only relations (no database foreign key, so existing rows and the publish order
     are untouched): a question lists its prompts and variants, a variant lists its options, and each child shows a
     picker instead of a raw id.
   - Setup now also aligns `interface`, `display`, `display_options`, `width` and `hidden`, plus `special` on relation
     fields, and fills a collection's `display_template` only when the CMS has none.
   - Access migration 0017 adds Owner bookmarks: a cosmetic gallery (cards with the source image), assets still
     processing or failed, shop items not linked to an asset version, and one settings view per mode.

## Not adopted

- **A typing indicator for the opponent.** Not in this change; each keystroke would need a realtime message and rate
  limit. Players see the opponent's question and clock.
- **A chest drop-pool editor.** Chests give fixed rewards today; a random drop pool is a new economy rule that needs
  Owner sign-off and a model first.
- **A custom cosmetic preview renderer, server pagination and a new publish flow.** The cards layout shows the source
  image; Directus already pages lists on the server; the existing release approval flow stays.
- **Linking the 76 shop items to asset versions.** No assets are uploaded yet; the importer needs the Owner's CMS token.
  The new bookmark lists the items that still need a link.

## Consequences

Old app builds do not understand `DUEL_UPDATE`; the mode needs the new app build before a release turns it on for
players. The staging game database had no typing-ranked matches or ratings to remove (read-only check, 2026-12-18);
any other game database must be checked, with a backup, before anything is removed.
