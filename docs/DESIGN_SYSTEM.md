# QuizMan design system: the arena

Version 2026-12-24. The Owner chose two directions out of nine previews: **K** (cut corners and gold rims) for the
lobby, the shop and every page around the game, and **L** (a full-width question with keys from edge to edge) for
playing. This page replaces the campus and city looks of 2026-12-11 and the 2026 Q4 rebrand guide (git history keeps
them).

Code: shapes in `apps/mobile/src/components/block.tsx`, colours in `lib/stage-chrome.ts` and `theme.ts`, the baked plates
in `assets/block/` (`tools/art/block_ui.py`). Pages put these pieces together; they do not invent colours or shapes.

## Rules

1. It is a game, not a web page: thick pieces, one light from above, a solid edge underneath. No soft grey shadows, no
   outlined white cards, no rows of equal rounded boxes.
2. Pieces lean, words do not. `LeanFace` skews an empty face behind upright text, so a slanted key never costs its text
   any room.
3. No box behind words. A label stands on the stage or on its own piece; it never gets a dark plate of its own. The only
   exceptions are a `LeanTag` where two colours meet (the round number over the seam) and text over a player's own
   artwork.
4. Gold means one thing: the main action, the winner, or what can be claimed now. One gold key per page.
5. Pictures come from the Owner. Nothing is drawn in code except plain shapes; a missing picture goes on the art list.
6. The stage stays put. During a question nothing scrolls, moves or changes size when the answer is shown.

## Colour

`TONE` in `block.tsx` holds a lit top, a bottom, the edge under it and the ink that reads on it. White text on each
bottom colour has at least 4.5:1.

| Tone                     | Used for                                                               |
| ------------------------ | ---------------------------------------------------------------------- |
| `gold`                   | main action, winner, selected tab                                      |
| `blue`                   | other keys, answers                                                    |
| `panel` `deep`           | panels, and quiet panels or tables inside a page                       |
| `red`                    | me in a match, wrong, leaving                                          |
| `green`                  | right, ready                                                           |
| `teal` `purple` `orange` | item rarity (rare, epic, legendary; common is `blue`) and topic groups |
| `cream`                  | the sticker tray, paper                                                |

Page background: the Owner's stage picture under royal blue (`arena.webp`); `arena-battle.webp` darkens the middle for the
question. In a duel I am always red and on the left, the rival blue and on the right. Rooms of three or more use
`SEAT_COLOURS` by turn order, the same on every phone.

## Type

One face for everything: **QuizMan Block** (Chiron Hei HK Black, SIL OFL, 6,400 characters). Never set `fontWeight` beside
it. Characters outside the subset fall back to the system font. A player's name is never cut: `nameFont` gives a long one
smaller letters and two lines.

## Shapes

| Piece                  | For                                                                  |
| ---------------------- | -------------------------------------------------------------------- |
| `Button`, `LeanFace`   | keys, leaning 9°, 5–8 pt edge; pressed, the face sinks onto its edge |
| `CutPanel`             | panels with two cut corners; `gold` for what can be claimed          |
| `LeanTabs`, `LeanChip` | choices; the chosen one is gold (tabs) or white (chips)              |
| `LeanPoster`           | doors to other pages: a picture, a band of colour, a gold rim, 4°    |
| `LeanTag`, `RuleLines` | short marks; rules line by line behind a gold mark                   |
| `LeanBar`              | progress                                                             |

## Home

`lobby.tsx` (Owner 2026-12-25). From the top: the game's name by itself on the stage, then the corgi on its buzzer before a wall
of four topic paintings between two gold lines (`home-band.webp`, washed with the stage's blue so the corgi leads). The name
never touches the corgi. There is no start key: the whole piece starts a classic run, and rings leave the buzzer to say so.
A small line 「拍下搶答鈕開始」 helps players below level 4 and then goes away. Under it three posters (topics, ranked, friends'
room), then the chest.

The corgi keeps the forward-facing `home-corgi-buzzer` pose with a small strike rebound and the flash
(`home-buzzer-burst`) behind it. It hits the buzzer when the page opens, every five seconds and at a touch. All of it moves
only while the page is looked at, and stands still with reduced motion. Counters show whole numbers. Rewards that wait are
counted on the missions icon, not on the page.

## Shop

Three shelves (day, week, permanent) with type and currency filters. The star item takes the full width; every other item
stands on a baked rarity plate and may stick out of it. 「看實際畫面」 opens the real page the item belongs to
(`item-scene.tsx`): a sticker pack in the match bubble, a banner on the VS page, an effect on the reveal. After a purchase:
購買成功 → 確認 → 現在穿上嗎？ → 穿好了. A preview never starts with the standard effect.

- A theme (a set with nothing worn on a plate) is shown as its battle scene with the VS banner across it and the win picture
  standing out over the edge; a set of worn things is shown on the player's plate.
- The permanent shelf holds a small base set. Everything else takes turns on the daily and weekly shelves; no type fills
  more than a quarter of a shelf (`shelf` in `services/experience.ts`).
- Titles are never sold. They come from achievements, levels, events and top-up packs (`TITLE_REWARDS`).

Background thumbnails and small try-on scenes use a portrait crop centred like the equipped stage; a custom stage stays
visible through the header. The full-size preview uses the same art and darkening as live questions. Nameplate shelf
windows use the safe inner scene to avoid legacy edge bands; the corrected CMS masters remain the preferred full plates.
Correct-answer cosmetics briefly appear on the revealed answer key or the duel score band, not over an unanswered
question. Head-to-head opponent effects use the existing public look lookup (respecting hide-others-effects and reduced
motion); larger rooms do not fetch the extra animation. Effects never change scoring, timing, or rewards.

## Battle

Red is me, blue is the rival, on every page of a match. A name plate is painted 5:1, so it is shown whole: as wide as the
screen wherever a player is presented (`PlateStrip`, `PlayerBanner bleed`). Only a page that sets two teams against each
other is cut on the slant.

- **VS page and queue** (`MatchIntro`, `QueueStage`, positions in `lib/versus-page.logic.ts`): the rival above on blue, me
  below on red, the player's VS banner turned 9 degrees onto the line between them, both faces breaking out of it. While
  the queue runs the rival's half is empty, so a found rival only steps in.
- **Quiz** (`ScoreStrip`, `ArenaFloor`): each half of the ground is that player's own plate, tinted in their colour down to
  the floor the animals stand on. The white line leans; `seamGap` and `seamShift` (`lib/seam.logic.ts`) keep the names off
  it.
- **極限攻防 and 逛三園** (`TurnBoard`, `lib/turn-belt.logic.ts`): two whole plates on a belt. The lower, larger one answers
  now, the upper one is next; when the turn passes they roll down by one. A room of three and more adds the order of turns
  in one row. With the keyboard open only the lower plate stays.

### Who gets how much of the page

Shares of the height between the safe areas (`arenaHeight`, `arenaFit`, `battleLayout`), on 390x844 and 360x640:

| Part                   | 390x844 | 360x640 | Why                                                              |
| ---------------------- | ------- | ------- | ---------------------------------------------------------------- |
| Progress row           | 42      | 42      | one touch target high                                            |
| Players and tug of war | 177     | 124     | about a quarter; a short phone gives the question room first     |
| Clock                  | 34      | 34      | the seconds stay readable at arm's length                        |
| Question               | 259     | 213     | takes what is left                                               |
| Four answers           | 251     | 203     | under half of the rest, one height for a whole match, 47 or more |

- 極限攻防 and 逛三園 need no tug of war: 72 for who answers, 50 for who is next, 13 for the clock; the question gets the rest.

- `StageBand`: one picture across the top with the progress, both players, the tug of war and the clock. The clock bar
  runs out from the right with the seconds on it.
- The question is as large as its room allows and wraps into lines of similar length. Four keys go from edge to edge and
  keep one height for a whole match; only their letters adapt.
- `lib/stage-fit.logic.ts` picks every size from the font's own widths. All 10,007 questions were measured in the browser
  at four screen sizes on 2026-12-24: the smallest question is 21 pt, the smallest answer 15 pt, nothing is cut.
- The rival's answer is shown only after the reveal, as their face on the key.
- Stickers: the tray opens over the scoreboard after a reveal; the bubble comes out of the sender's animal. A pack fills
  all six places whatever its stickers are called (`stickerTray`).
- With the keyboard open (`lib/use-keyboard-cover.ts`) the scoreboard gives way to the clock and the answer row sits right
  above the keys.
- Nothing is explained during a match. 復盤 (`match-recap.tsx`) opens from the result.

## Results

Two whole plates (`versus-review.tsx`): the winner on top and larger, the loser under it, each with the total at the right
end. The winner's own victory animation plays in their place first, then the winner steps in. The table below says whose
column is whose. Under the ribbon stands one line from the CMS copy deck. Ranked shows the rating right below. Rooms of three or more list everybody; 逛三園 shows no places.

A solo result runs in this order: what was won, today's chest (`today-chest.tsx`: how far it is, or that it can be opened),
the keys for the next game, 「回到大廳」 and sharing, the recap, the longer goals. A key does not carry its cost: the line under it
says what a game takes and what is left. The thing to do next is always on the first page.

## Leaderboard

`rank-board.tsx`. The first three places are whole plates that get smaller from one to the next, edged in gold, silver and
bronze, with the face breaking out of the plate; the champion has the light and the crown. Everybody after them stands on
one size of plate behind a large numeral. The player's own place never leaves the foot of the page: it says how many
points are missing to the place above, a tap goes to their row, and before the first ranked game it leads to one. The sizes
are in `leaderboard.logic.ts`; a small phone (under 380 pt wide or 700 pt tall) gets lower plates, so the list still shows.

## Badges

Every achievement has its own badge: the emblem of its family, the frame of its tier and its target on a small plate.
`badge.test.ts` fails when two achievements would look the same.

## Iconography

No icon is drawn in code. An icon is one of the Owner's pictures or a character of the font.

## Motion, touch and sound

- One staged moment per page: the VS page, the reveal, the result, a level-up. Everything else only answers a touch.
- A reveal says something back: a short line from the CMS copy deck, 「✓ 太神啦」 or 「✕ 差一點點」, never the same twice in a
  row.
- The free daily chest keeps its luck to itself until the lid is open, then the ×2 or ×5 stands beside the 柯基幣.
- Points: there is one 「+N」. It lands in the row under the score, flies up into the total and is gone; the total counts,
  and only then does a chest open. The reasons beside it (連對, 搶快) fade a moment later, so nothing earned stays behind.
- A set is shown worn: face in its frame at the left end of its name plate, the rest on the plate's edge.
- Pages slide in from the right and tabs shift sideways. A game is another scene: `scene-wipe.tsx` sweeps a leaning blue
  panel with a gold edge over the change in both directions. Reduced motion has none of the three.
- A row that goes on past the edge fades out there (`SideScroll`), so half a word never looks like a mistake.
- A background keeps its middle quiet for text, so a card shows its lower part, where the picture is.
- Animations sit on top of server state; they never delay a clock or a score. Reduced motion shows the last frame.
- Clocks are their own components, so a page is not drawn again ten times a second. Long lists are virtualized.

## Accessibility

- App text size (0.9–1.3) times the system size; a question shrinks to fit instead of being cut.
- Every key has a role and a Chinese label. Right and wrong also carry ✓ and ✕, a chosen tab is raised.
- Touch areas are at least 44 pt high.

## Checking a page

```sh
scripts/dev-linux.sh web          # PostgreSQL, synthetic questions, API, realtime and the web preview
node scripts/screens.mjs reports/screens/after --as=player2
```

Three local players exist (`player1`–`player3@local.test`), enough for a room of three. The web preview shows layout and
state only; input methods, haptics, store payments and safe areas need a phone (`docs/DEVICE_TEST_PLAN.md`).
