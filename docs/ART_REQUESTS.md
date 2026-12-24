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

No screen is missing a picture. Before the store release:

1. **Nameplate masters** (200 files, no new drawing). 172 plates still carry a number instead of a name, because a name
   has to match the picture. Six of the eleven plates checked were cut off-centre and show a black band or the edge of
   the next plate: `amber-moment`, `city-nightwalk`, `common-013`, `014`, `017`, `018`.
2. **20 avatar frames** with dark patches left by the cut-out: `legendary-170`, `172`; `epic-107`, `111`, `121`, `128`,
   `131`, `133`, `135`, `136`, `141`, `150`; `rare-050`, `052`, `061`, `063`, `069`, `071`, `074`, `098`. The masters are
   enough; redraw only where the master is gone. 1024×1024, transparent, a perfectly round centred hole of about 70%.
3. **Google Play feature graphic**, 1024×500, no transparency.

Optional: a host corgi for 逛三園 (listening, cheering, puzzled) and more achievement emblems (120 achievements share 28).

## Not needed

極限攻防 pictures are real PD or CC0 photos from the question bank, not commissioned art. 逛三園 topics need no cover art: the page shows the topic name on the stage, and 145 pictures would add nothing a player
uses.

## Already delivered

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
