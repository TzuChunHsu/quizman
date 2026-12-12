# Game art catalog

Original launch art for QuizMan: the 84-item cosmetic catalog (spec section 8), the formal topic covers (section 12)
and the 逛三園 Category Survival art (section 23.9). Rights are in `docs/ASSET_RIGHTS.md` (rows ART-01 to ART-06).

Everything here is **draft art for Owner review**. Rarity values are suggestions taken from the spec's catalog list.
Prices, availability windows and which items appear in the shop are commercial settings and are not set here.

## How the art is made

- Every asset is hand-written SVG built by the Python scripts in `tools/art/`, rendered locally with CairoSVG and
  saved with Pillow. No third-party images, no stock art, no image-generation model, no remote SVG.
- The corgi is a new geometric drawing (layered ellipses and paths on a 1024 grid). It keeps the brand's corgi host
  but is not traced from the Owner's icon file (BR-01).
- Baked labels (emote captions, title chips, the FINAL DUEL banner) are rendered with jf open 粉圓 2.1 (SIL OFL 1.1),
  the same font the app's display face is subset from. The font is a build tool only; it is not added to the repo.
- Randomness is seeded from each asset's ID, so a rebuild gives byte-identical files.
- Palette: the `UI_REBRAND_GUIDE.md` tokens (floor `#F6F4EF`, ink `#16181D`, buzzer `#C8401F`, chalk `#F5C451`,
  board `#141824`, navy `#1F2A44`) plus a small set of art-only accents defined in `tools/art/lib.py`.
- Style rules followed: editorial-minimal surfaces with quiz-show stage lighting; no heavy emboss, casino gold glare,
  gradient text, glassmorphism, red-dot badges, fake discount marks or loot-box imagery.

## Regenerating

```sh
python3 -m pip install cairosvg pillow      # local build tools, not app dependencies
# install the jf open 粉圓 2.1 TTF (family "jf-openhuninn-2.1") so fontconfig can find it
python3 tools/art/build.py                  # rebuilds art/source, art/output and art/manifest.json (about 2 minutes)
python3 tools/art/make_catalog.py           # refreshes the tables below from the manifest
```

## Folder layout

| Path                                       | What it holds                                                                |
| ------------------------------------------ | ---------------------------------------------------------------------------- |
| `tools/art/*.py`                           | Source code for every asset, one module per family                           |
| `art/source/<family>/<id>.svg`             | SVG master per asset (source art, kept apart from app builds)                |
| `art/output/<family>/<id>.<variant>.<ext>` | Rendered WebP / PNG files the app or CDN uses                                |
| `art/manifest.json`                        | Every item with version, sha256, width, height, bytes, delivery and fallback |

The output folder is `art/output`, not `art/dist`, because the root `.gitignore` ignores every `dist/` folder.

## Specs per family

| Family             | Master     | Variants                                                   | Format          | Notes                                                                                     |
| ------------------ | ---------- | ---------------------------------------------------------- | --------------- | ----------------------------------------------------------------------------------------- |
| Avatar             | 1024×1024  | full 1024, thumb 256, icon 96                              | WebP            | Square, own background, circle-safe within r=480                                          |
| Frame              | 1024×1024  | full, thumb 256, icon 96                                   | WebP with alpha | Clear centre; `hole_radius_ratio` 0.39 (400/1024)                                         |
| Nameplate          | 1200×240   | full, three slices (left 280, middle 8 px tile, right 160) | PNG             | Middle is uniform along x; nickname starts at x=300 as live text; `name_colour` per plate |
| Title              | 128 emblem | icon 128, icon_small 48, chip preview                      | PNG             | The title text is live text in the app; only the emblem is art                            |
| Emote              | 512×512    | full 512, thumb 128                                        | PNG with alpha  | Readable at 64 px; pack cover 512 + 256                                                   |
| Profile background | 1080×1920  | full, thumb 270×480                                        | WebP            | Safe area x 100–980, y 200–1720                                                           |
| Battle background  | 1080×1920  | full, thumb 270×480                                        | WebP            | Same safe area; quiet, darker band y 520–1400 behind the question card                    |
| VS banner          | 1200×480   | full, thumb 400×160                                        | WebP            | Avatar slots (210, 240, r150) and (990, 240, r150)                                        |
| Answer effect      | 256 frames | sprite 4×3, static                                         | WebP with alpha | 12 frames at 30 fps = 400 ms; static frame for Reduce Motion                              |
| Victory animation  | 384 frames | sprite 4×4, static                                         | WebP with alpha | 16 frames at 12 fps ≈ 1.3 s, skippable; static frame for Reduce Motion                    |
| Bundle             | 1024×1024  | full, thumb 256                                            | WebP            | Composed from the real item art it contains                                               |
| Topic cover        | 1280×720   | cover, thumb 480×270                                       | WebP            | 16:9, textless so titles stay live text; `alt_en` for alt text                            |
| Category cover     | 1280×720   | cover, thumb 480×270, icon 256 PNG                         | WebP            | Shared garden-gate motif; textless so the category list can change in the CMS             |

Motion stays gentle: no strobe, no full-screen shake, a dozen small particles at most, everything fades out.

## Delivery and caching

`art/manifest.json` marks each file:

- `bundle`: thumbs, icons, static fallbacks and nameplate slices (about 1.6 MB in total). Ship these in the binary so
  the shop, profile and match screens paint without the network.
- `cdn`: full-size art, sprite sheets, covers and backgrounds (about 4.7 MB). Upload to R2 under the file's sha256
  (`<sha256>.<ext>`, the existing `ka_media` pattern) and serve with `Cache-Control: public, max-age=31536000,
  immutable`. A new version gets a new hash, so no cache purge is needed.
- `docs_only`: nameplate and title chip previews for review.

Each item has a `fallback`: the item the app shows when a file fails to load (for example
`avatar-corgi-classic`, or `survival-mode-entry` for a missing category cover). `null` means show nothing extra.

## What the integration task needs to wire in

1. Add the 84 cosmetics to `content.release_shop_items` through the CMS release flow (no schema change is needed).
   Every `type` in the manifest matches an existing `item_type`, every `rarity` an existing value, and every ID fits
   `^[a-z0-9_-]{1,64}$`. Use the manifest ID as `asset_id`, and a bundle's `contents` as `bundle_items`.
2. Keep `frame-geo-neon-corgi` as the first top-up exclusive; it must not appear in the shop.
3. The 8 achievement titles (`sellable: false`) unlock only through real achievements. Their conditions here are
   drafts to map to `docs/ACHIEVEMENTS.md`.
4. Prices, shop rotation and bundle discounts stay Owner decisions.
5. Upload the `cdn` files through `ka_media` / R2 and set topic covers through the Directus topic cover field.
6. Render nameplates with the three slices and live nickname text; render title text live beside the emblem.
7. Play sprite sheets with the frame data in `animation`, and show `static` when Reduce Motion or low-power mode is on.
8. Category Survival covers, mode art and achievement badges are drafts for the Owner along with the mode itself.

## Catalog

<!-- CATALOG:START -->

Manifest version `2026.12.12-1`: 154 items, 6575.7 kB of rendered files (1594.3 kB suggested for the app bundle, 4685.2 kB for the CDN), plus 636.4 kB of SVG masters.

| Type                                             | Items | Rendered size |
| ------------------------------------------------ | ----- | ------------- |
| Avatars (18)                                     | 18    | 741.5 kB      |
| Avatar frames (12)                               | 12    | 694.1 kB      |
| Nameplates (10)                                  | 10    | 332.8 kB      |
| Titles (12)                                      | 12    | 241.2 kB      |
| Emote packs (4 packs, 24 stickers)               | 4     | 1540.1 kB     |
| Bundles (2)                                      | 2     | 122.9 kB      |
| Profile backgrounds (6)                          | 6     | 180.1 kB      |
| Battle backgrounds (4)                           | 4     | 113.7 kB      |
| VS banners (6)                                   | 6     | 138.3 kB      |
| Answer effects (6)                               | 6     | 210.6 kB      |
| Victory animations (4)                           | 4     | 367.6 kB      |
| Topic covers (15)                                | 15    | 332.4 kB      |
| Category Survival mode art (7)                   | 7     | 210.4 kB      |
| Category Survival category covers (40, drafts)   | 40    | 1131.2 kB     |
| Category Survival achievement badges (8, drafts) | 8     | 218.8 kB      |

### Avatars (18)

| ID                          | Name                            | Rarity / unlock / status | Files                                     | Size    |
| --------------------------- | ------------------------------- | ------------------------ | ----------------------------------------- | ------- |
| `avatar-corgi-classic`      | 經典柯基 / Classic Corgi        | common                   | full 1024×1024, thumb 256×256, icon 96×96 | 43.3 kB |
| `avatar-corgi-smile`        | 微笑柯基 / Smiling Corgi        | common                   | full 1024×1024, thumb 256×256, icon 96×96 | 41.4 kB |
| `avatar-corgi-calm`         | 冷靜柯基 / Calm Corgi           | common                   | full 1024×1024, thumb 256×256, icon 96×96 | 41.2 kB |
| `avatar-corgi-commuter`     | 通勤柯基 / Commuter Corgi       | rare                     | full 1024×1024, thumb 256×256, icon 96×96 | 46.3 kB |
| `avatar-corgi-coffee`       | 咖啡柯基 / Coffee Corgi         | rare                     | full 1024×1024, thumb 256×256, icon 96×96 | 35.8 kB |
| `avatar-corgi-suit`         | 西裝柯基 / Suited Corgi         | epic                     | full 1024×1024, thumb 256×256, icon 96×96 | 29.2 kB |
| `avatar-corgi-boba`         | 珍奶柯基 / Bubble Tea Corgi     | rare                     | full 1024×1024, thumb 256×256, icon 96×96 | 40.9 kB |
| `avatar-corgi-night-market` | 夜市柯基 / Night Market Corgi   | rare                     | full 1024×1024, thumb 256×256, icon 96×96 | 46.5 kB |
| `avatar-corgi-scooter`      | 機車柯基 / Scooter Corgi        | epic                     | full 1024×1024, thumb 256×256, icon 96×96 | 43.8 kB |
| `avatar-corgi-detective`    | 偵探柯基 / Detective Corgi      | rare                     | full 1024×1024, thumb 256×256, icon 96×96 | 35.9 kB |
| `avatar-corgi-scientist`    | 科學家柯基 / Scientist Corgi    | rare                     | full 1024×1024, thumb 256×256, icon 96×96 | 39.7 kB |
| `avatar-corgi-bookstore`    | 書店柯基 / Bookshop Corgi       | epic                     | full 1024×1024, thumb 256×256, icon 96×96 | 41.1 kB |
| `avatar-corgi-host`         | 主持人柯基 / Host Corgi         | epic                     | full 1024×1024, thumb 256×256, icon 96×96 | 42.7 kB |
| `avatar-corgi-neon`         | 霓虹柯基 / Neon Corgi           | epic                     | full 1024×1024, thumb 256×256, icon 96×96 | 69.0 kB |
| `avatar-corgi-champion`     | 冠軍柯基 / Champion Corgi       | legendary                | full 1024×1024, thumb 256×256, icon 96×96 | 47.5 kB |
| `avatar-corgi-space`        | 太空柯基 / Space Corgi          | epic                     | full 1024×1024, thumb 256×256, icon 96×96 | 52.5 kB |
| `avatar-corgi-pixel`        | 像素柯基 / Pixel Corgi          | rare                     | full 1024×1024, thumb 256×256, icon 96×96 | 10.1 kB |
| `avatar-corgi-mono`         | 黑白極簡柯基 / Monochrome Corgi | epic                     | full 1024×1024, thumb 256×256, icon 96×96 | 34.6 kB |

### Avatar frames (12)

| ID                          | Name                                | Rarity / unlock / status                      | Files                                     | Size    |
| --------------------------- | ----------------------------------- | --------------------------------------------- | ----------------------------------------- | ------- |
| `frame-classic-silver`      | 經典銀環 / Classic Silver Ring      | common                                        | full 1024×1024, thumb 256×256, icon 96×96 | 47.7 kB |
| `frame-matte-black`         | 霧黑圓環 / Matte Black Ring         | common                                        | full 1024×1024, thumb 256×256, icon 96×96 | 26.4 kB |
| `frame-warm-geometric`      | 暖白幾何 / Warm Geometric           | rare                                          | full 1024×1024, thumb 256×256, icon 96×96 | 34.5 kB |
| `frame-city-night`          | 都會夜景 / City Night               | rare                                          | full 1024×1024, thumb 256×256, icon 96×96 | 39.2 kB |
| `frame-taipei-streetlight`  | 台北街燈 / Taipei Streetlights      | rare                                          | full 1024×1024, thumb 256×256, icon 96×96 | 55.5 kB |
| `frame-amber-glow`          | 琥珀微光 / Amber Glow               | rare                                          | full 1024×1024, thumb 256×256, icon 96×96 | 93.4 kB |
| `frame-spotlight-ring`      | 聚光之環 / Spotlight Ring           | epic                                          | full 1024×1024, thumb 256×256, icon 96×96 | 46.2 kB |
| `frame-electric-pulse`      | 電光脈衝 / Electric Pulse           | epic                                          | full 1024×1024, thumb 256×256, icon 96×96 | 64.4 kB |
| `frame-arena-blue`          | 競技藍光 / Arena Blue               | epic                                          | full 1024×1024, thumb 256×256, icon 96×96 | 67.9 kB |
| `frame-midnight-black-gold` | 午夜黑金 / Midnight Black and Gold  | epic                                          | full 1024×1024, thumb 256×256, icon 96×96 | 77.8 kB |
| `frame-geo-neon-corgi`      | 幾何霓虹柯基 / Geometric Neon Corgi | legendary; first top-up exclusive, never sold | full 1024×1024, thumb 256×256, icon 96×96 | 77.5 kB |
| `frame-glory-crown`         | 榮耀冠冕 / Crown of Glory           | legendary                                     | full 1024×1024, thumb 256×256, icon 96×96 | 63.4 kB |

### Nameplates (10)

| ID                            | Name                          | Rarity / unlock / status | Files                                                                   | Size    |
| ----------------------------- | ----------------------------- | ------------------------ | ----------------------------------------------------------------------- | ------- |
| `nameplate-classic-editorial` | 經典編輯 / Classic Editorial  | common                   | slice_left 280×240, slice_mid 8×240, slice_right 160×240, full 1200×240 | 14.7 kB |
| `nameplate-midnight-stage`    | 午夜舞台 / Midnight Stage     | epic                     | slice_left 280×240, slice_mid 8×240, slice_right 160×240, full 1200×240 | 66.3 kB |
| `nameplate-city-nightwalk`    | 都會夜行 / City Night Walk    | rare                     | slice_left 280×240, slice_mid 8×240, slice_right 160×240, full 1200×240 | 26.5 kB |
| `nameplate-electric-arena`    | 電光競技 / Electric Arena     | epic                     | slice_left 280×240, slice_mid 8×240, slice_right 160×240, full 1200×240 | 39.2 kB |
| `nameplate-knowledge-light`   | 知識之光 / Light of Knowledge | rare                     | slice_left 280×240, slice_mid 8×240, slice_right 160×240, full 1200×240 | 34.2 kB |
| `nameplate-taipei-neon`       | 台北霓虹 / Taipei Neon        | epic                     | slice_left 280×240, slice_mid 8×240, slice_right 160×240, full 1200×240 | 29.6 kB |
| `nameplate-amber-moment`      | 琥珀時刻 / Amber Moment       | rare                     | slice_left 280×240, slice_mid 8×240, slice_right 160×240, full 1200×240 | 35.6 kB |
| `nameplate-star-signal`       | 星際訊號 / Star Signal        | epic                     | slice_left 280×240, slice_mid 8×240, slice_right 160×240, full 1200×240 | 37.3 kB |
| `nameplate-streak-breaker`    | 連勝終結 / Streak Breaker     | legendary                | slice_left 280×240, slice_mid 8×240, slice_right 160×240, full 1200×240 | 29.5 kB |
| `nameplate-minimal-mono`      | 極簡黑白 / Minimal Mono       | common                   | slice_left 280×240, slice_mid 8×240, slice_right 160×240, full 1200×240 | 20.0 kB |

### Titles (12)

| ID                            | Name                                  | Rarity / unlock / status                                                              | Files                          | Size    |
| ----------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------ | ------- |
| `title-quiz-you`              | 我來考考你 / Let Me Quiz You          | shop                                                                                  | icon 128×128, icon_small 48×48 | 17.8 kB |
| `title-studied-today`         | 今天有讀書 / Studied Today            | shop                                                                                  | icon 128×128, icon_small 48×48 | 18.5 kB |
| `title-almost-there`          | 差一點就會了 / Almost Had It          | shop                                                                                  | icon 128×128, icon_small 48×48 | 16.8 kB |
| `title-i-know-this`           | 這題我真的會 / I Really Know This One | shop                                                                                  | icon 128×128, icon_small 48×48 | 28.0 kB |
| `title-knowledge-collector`   | 知識收藏家 / Knowledge Collector      | achievement only, draft condition: own 30 cosmetics, or earn 3 stars on 10 topics     | icon 128×128, icon_small 48×48 | 19.1 kB |
| `title-encyclopedia`          | 百科全書 / Walking Encyclopedia       | achievement only, draft condition: earn the 9-star mastery badge on 5 topics          | icon 128×128, icon_small 48×48 | 13.2 kB |
| `title-buzzer-ace`            | 搶答高手 / Buzzer Ace                 | achievement only, draft condition: 200 correct answers under 2 seconds in ranked play | icon 128×128, icon_small 48×48 | 19.3 kB |
| `title-lightning-reflex`      | 反應神速 / Lightning Reflexes         | achievement only, draft condition: 20 fast-correct answers in a row in one run        | icon 128×128, icon_small 48×48 | 22.0 kB |
| `title-stage-spotlight`       | 舞台焦點 / In the Spotlight           | achievement only, draft condition: win 10 friend-room matches as top scorer           | icon 128×128, icon_small 48×48 | 17.8 kB |
| `title-streak-breaker`        | 連勝終結者 / Streak Breaker           | achievement only, draft condition: beat a ranked opponent on a 5-win streak, 10 times | icon 128×128, icon_small 48×48 | 23.9 kB |
| `title-omniscient-challenger` | 全知挑戰者 / All-Knowing Challenger   | achievement only, draft condition: 3 stars on every launch topic                      | icon 128×128, icon_small 48×48 | 26.8 kB |
| `title-knowledge-king`        | 知識王者 / Knowledge Monarch          | achievement only, draft condition: finish a ranked season in the top tier             | icon 128×128, icon_small 48×48 | 18.0 kB |

### Emote packs (4 packs, 24 stickers)

| ID                          | Name                      | Rarity / unlock / status | Files                       | Size     |
| --------------------------- | ------------------------- | ------------------------ | --------------------------- | -------- |
| `emote-pack-corgi-daily`    | 柯基日常 / Corgi Daily    | common                   | full 512×512, thumb 256×256 | 394.0 kB |
| `emote-pack-buzzer-moments` | 搶答時刻 / Buzzer Moments | rare                     | full 512×512, thumb 256×256 | 368.0 kB |
| `emote-pack-taiwan-players` | 台灣玩家 / Taiwan Players | rare                     | full 512×512, thumb 256×256 | 384.6 kB |
| `emote-pack-stage-players`  | 舞台玩家 / Stage Players  | epic                     | full 512×512, thumb 256×256 | 393.5 kB |

Stickers: 柯基日常: 開心, 疑惑, 震驚, 傻眼, 無奈, 思考; 搶答時刻: 我會, 太快了, 可惜, 再來, 漂亮, GG; 台灣玩家: 真的假的, 母湯, 笑死, 懂了, 水啦, 好扯; 舞台玩家: 掌聲, 勝利, 致敬, 接受挑戰, 冷靜, 讚.

### Bundles (2)

| ID                                 | Name                                                | Rarity / unlock / status                                                                                                | Files                         | Size    |
| ---------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ------- |
| `bundle-midnight-stage-black-gold` | 午夜舞台黑金套組 / Midnight Stage Black-Gold Bundle | epic; contains `avatar-corgi-host`, `frame-midnight-black-gold`, `nameplate-midnight-stage`, `emote-pack-stage-players` | full 1024×1024, thumb 256×256 | 66.8 kB |
| `bundle-urban-corgi-premium`       | 都會柯基精選套組 / Urban Corgi Premium Bundle       | epic; contains `avatar-corgi-suit`, `avatar-corgi-commuter`, `frame-city-night`, `nameplate-city-nightwalk`             | full 1024×1024, thumb 256×256 | 56.1 kB |

### Profile backgrounds (6)

| ID                             | Name                         | Rarity / unlock / status | Files                         | Size    |
| ------------------------------ | ---------------------------- | ------------------------ | ----------------------------- | ------- |
| `profile-bg-editorial-morning` | 暖白編輯 / Editorial Morning | common                   | full 1080×1920, thumb 270×480 | 23.1 kB |
| `profile-bg-taipei-dusk`       | 台北黃昏 / Taipei Dusk       | rare                     | full 1080×1920, thumb 270×480 | 30.0 kB |
| `profile-bg-library-afternoon` | 書頁午後 / Library Afternoon | rare                     | full 1080×1920, thumb 270×480 | 39.4 kB |
| `profile-bg-neon-alley`        | 霓虹巷弄 / Neon Alley        | epic                     | full 1080×1920, thumb 270×480 | 25.9 kB |
| `profile-bg-star-route`        | 星際航道 / Star Route        | epic                     | full 1080×1920, thumb 270×480 | 38.5 kB |
| `profile-bg-corgi-meadow`      | 柯基草原 / Corgi Meadow      | rare                     | full 1080×1920, thumb 270×480 | 23.2 kB |

### Battle backgrounds (4)

| ID                             | Name                          | Rarity / unlock / status | Files                         | Size    |
| ------------------------------ | ----------------------------- | ------------------------ | ----------------------------- | ------- |
| `battle-bg-midnight-stage`     | 午夜舞台 / Midnight Stage     | rare                     | full 1080×1920, thumb 270×480 | 25.4 kB |
| `battle-bg-electric-arena`     | 電光競技場 / Electric Arena   | epic                     | full 1080×1920, thumb 270×480 | 38.3 kB |
| `battle-bg-night-market-stage` | 夜市舞台 / Night Market Stage | epic                     | full 1080×1920, thumb 270×480 | 28.4 kB |
| `battle-bg-star-studio`        | 星際演播室 / Star Studio      | epic                     | full 1080×1920, thumb 270×480 | 21.7 kB |

### VS banners (6)

| ID                            | Name                         | Rarity / unlock / status | Files                        | Size    |
| ----------------------------- | ---------------------------- | ------------------------ | ---------------------------- | ------- |
| `vs-banner-classic-duel`      | 經典對決 / Classic Duel      | common                   | full 1200×480, thumb 400×160 | 22.1 kB |
| `vs-banner-spotlight-duel`    | 聚光對決 / Spotlight Duel    | rare                     | full 1200×480, thumb 400×160 | 24.7 kB |
| `vs-banner-neon-duel`         | 霓虹對決 / Neon Duel         | epic                     | full 1200×480, thumb 400×160 | 15.0 kB |
| `vs-banner-night-market-duel` | 夜市對決 / Night Market Duel | rare                     | full 1200×480, thumb 400×160 | 27.6 kB |
| `vs-banner-electric-duel`     | 電光對決 / Electric Duel     | epic                     | full 1200×480, thumb 400×160 | 21.0 kB |
| `vs-banner-galaxy-duel`       | 星河對決 / Galaxy Duel       | epic                     | full 1200×480, thumb 400×160 | 27.9 kB |

### Answer effects (6)

| ID                            | Name                     | Rarity / unlock / status | Files                           | Size    |
| ----------------------------- | ------------------------ | ------------------------ | ------------------------------- | ------- |
| `answer-effect-ring-bloom`    | 光圈綻放 / Ring Bloom    | common                   | sprite 1024×768, static 256×256 | 78.7 kB |
| `answer-effect-paw-pop`       | 柯基爪印 / Paw Pop       | rare                     | sprite 1024×768, static 256×256 | 36.9 kB |
| `answer-effect-electric-tick` | 電光閃現 / Electric Tick | epic                     | sprite 1024×768, static 256×256 | 39.6 kB |
| `answer-effect-paper-burst`   | 紙片綻放 / Paper Burst   | rare                     | sprite 1024×768, static 256×256 | 23.6 kB |
| `answer-effect-boba-bounce`   | 珍珠彈跳 / Boba Bounce   | rare                     | sprite 1024×768, static 256×256 | 18.3 kB |
| `answer-effect-star-glint`    | 星芒 / Star Glint        | epic                     | sprite 1024×768, static 256×256 | 13.5 kB |

### Victory animations (4)

| ID                           | Name                          | Rarity / unlock / status | Files                            | Size     |
| ---------------------------- | ----------------------------- | ------------------------ | -------------------------------- | -------- |
| `victory-spotlight-champion` | 冠軍聚光 / Champion Spotlight | epic                     | sprite 1536×1536, static 384×384 | 129.4 kB |
| `victory-corgi-jump`         | 柯基跳跳 / Corgi Hop          | rare                     | sprite 1536×1536, static 384×384 | 122.7 kB |
| `victory-night-fireworks`    | 煙火夜空 / Night Fireworks    | epic                     | sprite 1536×1536, static 384×384 | 64.1 kB  |
| `victory-curtain-reveal`     | 布幕揭曉 / Curtain Reveal     | epic                     | sprite 1536×1536, static 384×384 | 51.4 kB  |

### Topic covers (15)

| ID                     | Name                                       | Rarity / unlock / status | Files                         | Size    |
| ---------------------- | ------------------------------------------ | ------------------------ | ----------------------------- | ------- |
| `topic-daily-life`     | 生活常識 / Everyday Knowledge              |                          | cover 1280×720, thumb 480×270 | 18.9 kB |
| `topic-taiwan-food`    | 台灣美食 / Taiwanese Food                  |                          | cover 1280×720, thumb 480×270 | 28.1 kB |
| `topic-taiwan-culture` | 你有多懂台灣 / How Well Do You Know Taiwan |                          | cover 1280×720, thumb 480×270 | 16.2 kB |
| `topic-geography`      | 地理 / Geography                           |                          | cover 1280×720, thumb 480×270 | 22.3 kB |
| `topic-science`        | 科學冷知識 / Science Trivia                |                          | cover 1280×720, thumb 480×270 | 32.6 kB |
| `topic-history`        | 歷史 / History                             |                          | cover 1280×720, thumb 480×270 | 12.8 kB |
| `topic-entertainment`  | 影視娛樂 / Film and TV                     |                          | cover 1280×720, thumb 480×270 | 22.5 kB |
| `topic-music`          | 音樂 / Music                               |                          | cover 1280×720, thumb 480×270 | 31.1 kB |
| `topic-sports`         | 運動 / Sports                              |                          | cover 1280×720, thumb 480×270 | 25.8 kB |
| `topic-technology`     | 科技 / Technology                          |                          | cover 1280×720, thumb 480×270 | 20.8 kB |
| `topic-brands`         | 品牌 / Brands                              |                          | cover 1280×720, thumb 480×270 | 22.8 kB |
| `topic-trivia`         | 冷知識 / Trivia                            |                          | cover 1280×720, thumb 480×270 | 23.3 kB |
| `topic-language`       | 語言文字 / Language                        |                          | cover 1280×720, thumb 480×270 | 19.2 kB |
| `topic-arts`           | 藝術 / Arts                                |                          | cover 1280×720, thumb 480×270 | 15.2 kB |
| `topic-animals`        | 動物辨識 / Animals                         |                          | cover 1280×720, thumb 480×270 | 21.0 kB |

### Category Survival mode art (7)

| ID                             | Name                                                  | Rarity / unlock / status | Files                           | Size    |
| ------------------------------ | ----------------------------------------------------- | ------------------------ | ------------------------------- | ------- |
| `survival-mode-entry`          | 逛三園模式入口 / Category Survival entry art          | draft                    | cover 1280×720, thumb 480×270   | 33.0 kB |
| `survival-icon-mode`           | 生存模式圖示 / Survival mode icon                     | draft                    | icon 256×256, small 64×64       | 9.2 kB  |
| `survival-icon-first-out`      | 一命定勝負圖示 / First-out mode icon                  | draft                    | icon 256×256, small 64×64       | 15.4 kB |
| `survival-champion-badge`      | 生存冠軍徽章 / Survival champion badge                | draft                    | full 512×512, thumb 128×128     | 45.4 kB |
| `survival-final-duel-banner`   | 最後對決橫幅 / FINAL DUEL banner                      | draft                    | full 1200×480, thumb 400×160    | 22.5 kB |
| `survival-champion-share-card` | 生存冠軍分享卡底圖 / Survival champion share card art | draft                    | full 1080×1920, thumb 270×480   | 33.9 kB |
| `survival-elimination-effect`  | 淘汰特效 / Elimination effect                         | draft                    | sprite 1280×512, static 256×256 | 51.0 kB |

### Category Survival category covers (40, drafts)

| ID                                        | Name                             | Rarity / unlock / status | Files                                       | Size    |
| ----------------------------------------- | -------------------------------- | ------------------------ | ------------------------------------------- | ------- |
| `survival-category-animals`               | 動物 / animals                   | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 32.5 kB |
| `survival-category-fruits`                | 水果 / fruits                    | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 30.7 kB |
| `survival-category-vegetables`            | 蔬菜 / vegetables                | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 28.8 kB |
| `survival-category-countries`             | 國家 / countries                 | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 26.6 kB |
| `survival-category-taiwan-cities`         | 台灣縣市 / taiwan-cities         | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 29.7 kB |
| `survival-category-japan-cities`          | 日本城市 / japan-cities          | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 27.8 kB |
| `survival-category-us-states`             | 美國州 / us-states               | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 25.1 kB |
| `survival-category-world-capitals`        | 世界首都 / world-capitals        | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 21.3 kB |
| `survival-category-taiwan-snacks`         | 台灣小吃 / taiwan-snacks         | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 26.6 kB |
| `survival-category-drinks`                | 飲料 / drinks                    | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 25.1 kB |
| `survival-category-breakfast`             | 早餐 / breakfast                 | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 24.7 kB |
| `survival-category-desserts`              | 甜點 / desserts                  | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 23.1 kB |
| `survival-category-hotpot`                | 火鍋料 / hotpot                  | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 27.9 kB |
| `survival-category-ice-desserts`          | 冰品 / ice-desserts              | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 28.0 kB |
| `survival-category-sea-life`              | 海洋生物 / sea-life              | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 24.6 kB |
| `survival-category-insects`               | 昆蟲 / insects                   | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 37.7 kB |
| `survival-category-birds`                 | 鳥類 / birds                     | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 28.6 kB |
| `survival-category-flowers`               | 花卉 / flowers                   | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 24.3 kB |
| `survival-category-trees`                 | 樹木 / trees                     | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 25.3 kB |
| `survival-category-furniture`             | 家具 / furniture                 | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 23.9 kB |
| `survival-category-stationery`            | 文具 / stationery                | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 22.8 kB |
| `survival-category-appliances`            | 家電 / appliances                | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 25.2 kB |
| `survival-category-clothing`              | 服裝 / clothing                  | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 23.3 kB |
| `survival-category-vehicles`              | 交通工具 / vehicles              | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 29.1 kB |
| `survival-category-jobs`                  | 職業 / jobs                      | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 23.5 kB |
| `survival-category-animation`             | 動畫 / animation                 | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 24.9 kB |
| `survival-category-movies`                | 電影 / movies                    | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 34.0 kB |
| `survival-category-singers`               | 歌手 / singers                   | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 23.0 kB |
| `survival-category-instruments`           | 樂器 / instruments               | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 29.7 kB |
| `survival-category-sports`                | 運動 / sports                    | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 41.7 kB |
| `survival-category-board-games`           | 桌遊 / board-games               | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 32.9 kB |
| `survival-category-body-organs`           | 人體器官 / body-organs           | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 27.6 kB |
| `survival-category-chemical-elements`     | 化學元素 / chemical-elements     | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 48.9 kB |
| `survival-category-dinosaurs`             | 恐龍 / dinosaurs                 | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 26.2 kB |
| `survival-category-gems`                  | 寶石 / gems                      | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 25.1 kB |
| `survival-category-programming-languages` | 程式語言 / programming-languages | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 33.1 kB |
| `survival-category-night-market-food`     | 夜市美食 / night-market-food     | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 32.5 kB |
| `survival-category-mrt-stations`          | 捷運站 / mrt-stations            | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 25.0 kB |
| `survival-category-convenience-store`     | 便利商店商品 / convenience-store | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 34.8 kB |
| `survival-category-taiwan-sights`         | 台灣景點 / taiwan-sights         | draft                    | cover 1280×720, thumb 480×270, icon 256×256 | 25.5 kB |

### Category Survival achievement badges (8, drafts)

| ID                          | Name                            | Rarity / unlock / status                                      | Files                       | Size    |
| --------------------------- | ------------------------------- | ------------------------------------------------------------- | --------------------------- | ------- |
| `badge-word-collector`      | 詞彙收藏家 / Word Collector     | draft: Name many valid words across Category Survival rounds. | full 512×512, thumb 128×128 | 24.2 kB |
| `badge-garden-wanderer`     | 逛園達人 / Garden Wanderer      | draft: Play Category Survival in many different categories.   | full 512×512, thumb 128×128 | 26.3 kB |
| `badge-last-survivor`       | 最後生存者 / Last Survivor      | draft: Win a Category Survival room.                          | full 512×512, thumb 128×128 | 25.5 kB |
| `badge-fruit-expert`        | 水果專家 / Fruit Expert         | draft: Survive long in the fruit category.                    | full 512×512, thumb 128×128 | 29.1 kB |
| `badge-animal-encyclopedia` | 動物百科 / Animal Encyclopedia  | draft: Survive long in the animal category.                   | full 512×512, thumb 128×128 | 30.8 kB |
| `badge-taiwan-foodie`       | 台灣美食通 / Taiwan Food Expert | draft: Survive long in Taiwanese food categories.             | full 512×512, thumb 128×128 | 25.1 kB |
| `badge-quick-reflex`        | 反應神速 / Quick Reflex         | draft: Give many valid answers within two seconds.            | full 512×512, thumb 128×128 | 32.4 kB |
| `badge-word-rescue`         | 詞窮救星 / Word Rescue          | draft: Answer correctly with only seconds left on your turn.  | full 512×512, thumb 128×128 | 25.4 kB |

<!-- CATALOG:END -->
