# Art requests (updated 2026-12-23)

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

## A. Starter-pack frame (1, first)

The first pack a player sees. Today 「冰晶之翼」 borrows the ice-wing frame `frame-legendary-195`.

- `frame-starter-exclusive`: 1024×1024, transparent, round hole in the exact centre, 716 px across (70%).
- Gold laurel with paw-shaped ruby at the top, the mascot's red bow tie at the bottom, small sparks. It must read at 56 px.
- Painted on a transparent background, not cut out of a dark one; nothing touches the edge of the picture.

## B. Topic covers (15)

These topics share or borrow a painting. 1280×720, no text, no logo, main subject in the middle 60% (the list crops to 16:9
and the topic page covers the lower third with the name).

| File                       | Topic      | Now shows            | Idea                                        |
| -------------------------- | ---------- | -------------------- | ------------------------------------------- |
| `topic-internet-evolution` | 網際演進   | technology           | old modem, cables turning into light        |
| `topic-ai-frontier`        | AI 前線    | technology           | a robot and a corgi at a chess board        |
| `topic-inventions`         | 發明里程碑 | technology           | workshop bench: light bulb, telephone, gear |
| `topic-digital-tips`       | 數位攻略   | technology           | desk with a padlock, phone, backup drive    |
| `topic-basketball`         | 籃壇風雲   | sports               | hardwood court, ball at the rim             |
| `topic-football`           | 綠茵足壇   | sports               | night stadium, ball on the grass            |
| `topic-olympics`           | 五環戰史   | sports               | torch and laurel, no rings                  |
| `topic-sports-records`     | 體壇全紀錄 | sports               | stopwatch, racket, running shoe             |
| `topic-border-stories`     | 疆界奇聞   | world map (世界版圖) | a border line crossing a café table         |
| `topic-lost-civilizations` | 失落古文明 | history (歷史轉捩點) | jungle pyramid at dawn                      |
| `topic-museum-treasures`   | 鎮館之寶   | arts (造物設計)      | glass case with a jade carving              |
| `topic-human-body`         | 人體解密   | science (物理法則)   | anatomy model and stethoscope               |
| `topic-anime-hall`         | 動漫殿堂   | a meadow             | drawing desk, manga pages with no character |
| `topic-tea-coffee`         | 茶咖鑑賞   | a daily-life room    | teapot, hand drip, beans                    |
| `topic-living-planet`      | 行星脈動   | constellations       | earth cut open: core, volcano, storm        |

## C. Title emblems (4 new, 41 larger)

- Four pairs share an emblem. New ones: `title-early-bird` 早起考生 (rising sun over a desk), `title-stage-regular` 舞台常客
  (microphone with a ribbon), `title-mrt-map` 捷運活地圖 (metro map folded into a paw), `title-daily-diligent` 每日勤學
  (calendar with a paw stamp).
- The 41 delivered emblems are 128 px, small for the new title ribbon. Same pictures at 512×512, transparent.

## D. Legendary frames to redraw (10, none on sale)

`frame-legendary-` 154, 165, 177, 181, 182, 184, 186, 194, 196, 197: dark leftovers around lanterns, moon or smoke, or
decorations cut flat at the edge. 1024×1024, transparent; glow and smoke fade to nothing.

## E. Referral banner (1, optional)

`referral-hero`: 1200×900, no text. The mascot holding an invitation and two other breeds arriving, calm left half for words.

## Not needed

極限攻防 pictures are real PD or CC0 photos from the question bank, not commissioned art. 逛三園 topics need no cover art: the page shows the topic name on the stage, and 145 pictures would add nothing a player
uses.

## Already delivered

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
