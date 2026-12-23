# Art requests (updated 2026-12-22)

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

## A. Legendary frames with a ragged cut-out (15)

Round 6 replaced 44 legendary frames. These fifteen still carry pieces of the dark background around lanterns, sparks, smoke
and glow, or are cut flat at the bottom (`194`, `195`, `196`). None is on sale; the four that are (`153`, `155`, `156`,
`159`) are clean.

`frame-legendary-` 154, 165, 170, 172, 177, 181, 182, 184, 186, 189, 194, 195, 196, 197, 199

Needed: 1024×1024, transparent, painted on a transparent background instead of cut out of a dark one; glow and smoke fade to
nothing; nothing touches the edge of the picture.

## Not needed

逛三園 topics need no cover art: the page shows the topic name on the stage, and 145 pictures would add nothing a player
uses.

## Already delivered

Round 6 (2026-12-22): the level-up corgi with its medal, four seated cats, eight more tug-of-war animals, four achievement
frames with 28 emblems and a shine, the club crest (all in the app), and for the CMS 44 legendary frames, 10 answer
effects, 8 victory animations, 7 battle and 9 profile backgrounds, 8 VS banners and 7 emote packs.

Batch 6 (2026-12-22): 26 tug-of-war animals, three grounds, ribbon and dust, level medals, review corgi and paper,
microphone keys.

Batch 5 (2026-12-22): 16 icons, division plates, promotion burst, repeat chest, season 2 frame and nameplate, the corgi
tug sprite. The app removed the headset from the sprite and cut the drawn rope off at the mouth.

Before that: five tab icons, 柯基幣, 汪鑽, the bronze, silver and gold chests, eight tier badges, the medal, the first season frame and
nameplate, four tug-of-war corgis, the VS stage and the win, loss and draw ribbons.
