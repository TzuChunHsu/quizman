# Art requests (updated 2026-12-24)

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

## Open requests

Nothing is open before the store release.

Optional: more achievement emblems (120 achievements share 28).

## Not needed

極限攻防 pictures are real PD or CC0 photos from the question bank, not commissioned art. 逛三園 topics need no cover art: the page shows the topic name on the stage, and 145 pictures would add nothing a player
uses.

## Already delivered

Round 8 (2026-12-24): the 逛三園 host corgi in three poses (`apps/mobile/assets/r8/`) and the Google Play feature graphic
(`art/store/play-feature.png`, 1024×500). The 200 nameplates and 20 avatar frames were cut again from the masters in the
Drive folder, so no plate shows a black band and no frame a dark patch. They ship as CMS import packs, not in git.

Round 9 (2026-12-25): three layers for the home page, six shop themes (25 items: battle and profile backgrounds, VS banners,
victory animations, answer effects), two legendary tug-of-war animals and eight redrawn name plates. The home layers and the
animals ship with the app; the rest is one CMS import pack (`tools/cosmetics/art_pack.py`). Asked for next: an emblem of its
own for each of the 92 achievements that share one today.

Round 7 (2026-12-23): 15 topic covers, 45 title emblems (four new), the referral banner, ten legendary frames and the
starter-pack frame 「汪掌桂冠」.

Pre-launch pass (2026-12-23): all 200 avatars and 200 frames cut again from the delivered masters (round, centred, no gap);
28 topic paintings and 41 title emblems from the Drive folder went into the app.

Round 6 (2026-12-22): the level-up corgi with its medal, four seated cats, eight more tug-of-war animals, four achievement
frames with 28 emblems and a shine, the club crest (all in the app), and for the CMS 44 legendary frames, 10 answer
effects, 8 victory animations, 7 battle and 9 profile backgrounds, 8 VS banners and 7 emote packs.

Batch 6 (2026-12-22): 26 tug-of-war animals, three grounds, ribbon and dust, level medals, review corgi and paper,
microphone keys.

Batch 5 (2026-12-22): 16 icons, division plates, promotion burst, repeat chest, season 2 frame and nameplate, the corgi
tug sprite. The app removed the headset from the sprite and cut the drawn rope off at the mouth.

Before that: five tab icons, 柯基幣, 汪鑽, the bronze, silver and gold chests, eight tier badges, the medal, the first season frame and
nameplate, four tug-of-war corgis, the VS stage and the win, loss and draw ribbons.
