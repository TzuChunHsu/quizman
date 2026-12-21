# Art requests (2026-12-21)

Owner decision: the code draws no icons. Where there is no commissioned art the screen shows words or nothing, and
every control keeps its label, so nothing below is blocking. To add a delivered icon, put the file in
`apps/mobile/assets/icons/` (and its origin in `scripts/bundled-manifest.mjs`), then map its name in `ART` in
`apps/mobile/src/components/icons.tsx`.

## Shared specification

- Format: PNG-24 with transparency, or lossless WebP. No SVG line art, no text in the picture, no background square.
- Icons: 512×512 master, subject at 80% with 10% clear space on each side, readable at 48×48.
- Style: matches the tab icons (`assets/r4/nav-*.webp`), 柯基幣 and 汪鑽: painted, dark brown outline, warm gold light.
- Size: icons up to 30 KB, wide art up to 120 KB (compressed again on import).
- Each file comes with its licence or origin for `docs/ASSET_RIGHTS.md`.

## A. First: seen every day

| #   | File               | Content                                                    | Where                           | Now               |
| --- | ------------------ | ---------------------------------------------------------- | ------------------------------- | ----------------- |
| 1   | `icon-spark.png`   | 靈感 currency: a glowing bulb or spark, same set as 柯基幣 | Lobby wallet, prices on buttons | gold token 「靈」 |
| 2   | `icon-mail.png`    | Envelope with a wax seal                                   | Lobby, mailbox                  | word              |
| 3   | `icon-gear.png`    | Settings gear                                              | Player page, settings           | word              |
| 4   | `icon-mission.png` | Mission board or checklist                                 | Lobby progress, missions        | none              |
| 5   | `icon-emote.png`   | Smiling corgi in a speech bubble                           | Emote key in battle             | text smiley       |
| 6   | `icon-friends.png` | Two corgis side by side                                    | Friends, empty room seats       | none              |
| 7   | `icon-search.png`  | Magnifying glass                                           | Topic search                    | word              |
| 8   | `icon-xp.png`      | Experience star                                            | Reward dialog, level rewards    | text 「XP」       |

## B. Next

| #   | File               | Content         | Where                         |
| --- | ------------------ | --------------- | ----------------------------- |
| 9   | `icon-lock.png`    | Padlock         | Locked achievements, looks    |
| 10  | `icon-clock.png`   | Stopwatch       | Countdowns, limited items     |
| 11  | `icon-mic.png`     | Microphone      | Voice input for typed answers |
| 12  | `icon-share.png`   | Paper plane     | Share a result, a room code   |
| 13  | `icon-history.png` | Scroll          | Match and mail history        |
| 14  | `icon-pencil.png`  | Pencil          | Rename                        |
| 15  | `icon-offline.png` | Unplugged cable | Offline screen                |
| 16  | `icon-wrench.png`  | Wrench          | Maintenance screen            |

## C. Battle and ranked

| #   | File                                | Content                                                    | Size and format                                             |
| --- | ----------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------- |
| 17  | `rank-step-1.png`, `-2`, `-3`       | Small plates for divisions I, II, III under the tier badge | 256×128, transparent                                        |
| 18  | `rank-up-burst.webp`                | Burst of light behind the badge on a promotion             | 1024×1024, transparent                                      |
| 19  | `chest-repeat-closed.png`, `-open`  | Own look for the repeating ranked chest                    | 1024×1024 each, transparent, same base position             |
| 20  | `season-frame-s2.png`, one a season | New season avatar frame                                    | 1024×1024, transparent, centred 640 px round opening        |
| 21  | `season-plate-s2.png`, one a season | New season nameplate; left 60% stays calm for the name     | 2048×512, opaque; a plain strip near 40% that can stretch   |
| 22  | `tug-pull.sprite.webp`              | One corgi pulling, facing right (the app mirrors it)       | 8 frames of 512×512 in a row, transparent, feet on one line |

## Already delivered

Five tab icons, 柯基幣, 汪鑽, the bronze, silver and gold chests, eight tier badges, the medal, the first season frame and
nameplate, four tug-of-war corgis, the VS stage and the win, loss and draw ribbons.
