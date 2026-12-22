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

## A. Level-up corgi, drawn again (first priority)

The delivered corgi holds the medal over its head, so its front legs came out as long as a person's arms. The app does
not use that pose; it shows the review corgi leaning on a medal put together from delivered parts.

| File             | Size                   | Content                                                                                   |
| ---------------- | ---------------------- | ----------------------------------------------------------------------------------------- |
| `level-up-corgi` | 1024×1280, transparent | Corgi leaning over the top edge of a big round gold medal, both paws hanging over the rim |

**Body rules, checked before anything else**

1. A corgi has short legs. A front leg, shoulder to paw, is at most **one head height** long, and as thick as a third of
   its length. Never straighten it above the head, never draw an elbow like a person's.
2. Head : body : legs is about 1 : 1.3 : 0.6. If the picture needs a high medal, move the medal or raise the whole dog;
   never stretch a limb.
3. No human pose: no arms overhead, no fists, no hands on hips. Paws rest on, lean on or push something.
4. The medal is in front of the body. Only the head, chest, both short forelegs and paws show above it.

**Layout**: head and ears in the top 42%, medal 640 px wide centred at x = 512, y = 900. The medal face is one flat gold,
at least 520 px wide, empty; the app writes the level in its exact middle. Same bow tie and outline as `recap-corgi`.

**Prompt to copy**

> A cute corgi leaning over the top edge of a huge round blank gold medal, front view. Only its head, chest and two very
> short stubby front legs show above the medal; both small paws hang over the rim. Real corgi proportions: big head,
> long body, very short thick legs, front legs no longer than its head is tall. Happy open mouth, red bow tie. The medal
> has a raised double rim and a completely plain flat gold centre. Warm painted cartoon style, dark brown outline,
> transparent background. No text, no human arms, no raised arms, no fingers.

## A2. Cats sit, drawn again (second priority)

A cat **never** stands or walks on two legs and never holds its paws out in the air. In the shop picture it simply sits,
like the delivered `tug_pet-cat-black`, `-orange`, `-tabby` and `-calico`: bottom on the ground, both front paws on the
ground, tail resting, looking to the right, no rope. While it pulls it stays seated and only the two front paws lift.

| File                        | Size                  | What is wrong now           | What we need                                                   |
| --------------------------- | --------------------- | --------------------------- | -------------------------------------------------------------- |
| `tug_pet-cat-ragdoll`       | 512×512, transparent  | Stands on two legs          | The sitting pose above                                         |
| `tug_pet-cat-siamese`       | 512×512, transparent  | Stands on two legs          | The sitting pose above                                         |
| `tug_pet-cat-sphynx`        | 512×512, transparent  | Stands on two legs          | The sitting pose above                                         |
| `tug_pet-cat-tuxedo`        | 512×512, transparent  | Stands on two legs          | The sitting pose above                                         |
| `tug_pet-cat-tuxedo.sprite` | 4096×512, transparent | Stands on two legs, 8 poses | All eight poses again, seated, like `tug_pet-cat-black.sprite` |

Until then these four stay drafts and are not sold or packed. For every cat the app skips poses 6 and 7, which lift it
off the ground, and shows a seated pose instead.

**Prompt to copy** (attach `tug_pet-cat-black.png` as the pose reference)

> A [ragdoll cat with blue eyes / Siamese cat with blue eyes / pink hairless sphynx cat / tuxedo cat, black with a white
>
> > chest and white paws] sitting on the ground in a natural cat pose, three-quarter side view facing right, exactly the
> > pose of the reference: bottom on the ground, both front paws on the ground, tail resting behind. Red bow tie. Warm
> > painted cartoon style, dark brown outline, transparent background. Not standing, no raised paws, no rope, no text.

## A3. Legendary frames with a bad cut-out

The live legendary frames were cut out by a tool, and dark ones kept a ragged black edge, which shows on every light
background. Of eight looked at, `frame-legendary-154`, `-158` and `-164` have the edge and `-157` sits off centre with a
quarter of the picture empty. Please check 160–163 and 165–200 the same way. Needed: 1024×1024, transparent, a clean soft
edge, glow fading to nothing, the ring centred, opening 800 px wide. They stay locked until then.

## B. Achievement badges by difficulty (4 frames, 28 emblems)

All 120 goals share 28 subjects. The app puts one emblem into the frame of the goal's difficulty and prints the number
under it, so a harder goal is visibly richer without 120 separate drawings.

**Frames**, 768×768, transparent, empty round opening 400 px wide centred at (384, 360), plain ribbon at the bottom from
y = 600 to y = 700 for the number.

| File                    | Goals | Look                                                                                             |
| ----------------------- | ----- | ------------------------------------------------------------------------------------------------ |
| `badge-frame-common`    | 41    | Bronze coin edge, matt, one thin line. Flat and simple; nothing sticks out of the circle         |
| `badge-frame-rare`      | 40    | Polished silver with blue enamel, small leaves on both sides, two blue stones                    |
| `badge-frame-epic`      | 35    | Gold with a violet crystal crown, spread wings, inner glow; 15% wider than rare                  |
| `badge-frame-legendary` | 4     | Deep gold relief, corgi head on top, laurel, red gems, light rays behind; fills the whole canvas |
| `badge-shine.sprite`    | —     | 12 frames of 384×384 in a row: a sweep of light over the round face, for epic and legendary      |

**Emblems**, 512×512, transparent, one object, no frame, no text, readable at 32 px. The same light and outline as the
wallet icons.

| Emblem file                  | Subject                                | Used by                                                                                    |
| ---------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------ |
| `badge-emblem-first`         | red buzzer with a spark                | 初次登場, 漸入佳境                                                                         |
| `badge-emblem-solo`          | corgi pawprint on a starting block     | 獨立作答, 單人常客, 自成一派                                                               |
| `badge-emblem-right`         | open book with a tick rising from it   | 百題通, 千題達人, 人體百科, 知識王者, 題海入門, 學海無涯                                   |
| `badge-emblem-perfect`       | target with three arrows in the middle | 零失誤, 滴水不漏, 完美主義者                                                               |
| `badge-emblem-type`          | keyboard key with a quill              | 一字不差, 鍵盤神手, 落筆有據, 鍵盤快手, 下筆如神                                           |
| `badge-emblem-climb`         | staircase with a flag on top           | 五關過關, 十關不倒, 十五關達陣, 闖關鐵人                                                   |
| `badge-emblem-classic`       | stopwatch and a laurel                 | 經典常客, 經典老手, 初探賽道, 漸入佳境（經典）, 百場考驗                                   |
| `badge-emblem-chain`         | three burning links                    | 一鼓作氣, 勢如破竹, 連環正解, 切入重點, 熟門熟路, 專業領域                                 |
| `badge-emblem-classic-right` | shield with a tick                     | 穩紮穩打, 闖關熟手, 百戰成鋼                                                               |
| `badge-emblem-star`          | three stars on a ribbon                | 三星全對, 模範生, 三星收藏家                                                               |
| `badge-emblem-mastery`       | nine small stars round a jewel         | 九星精通, 五科精通                                                                         |
| `badge-emblem-topic`         | map with a compass                     | 主題探索者, 初選主題, 百場專研                                                             |
| `badge-emblem-topic-right`   | magnifying glass over a page           | 略知一二, 深入研究, 博學多聞, 刪去法, 精準判斷, 洞察先機                                   |
| `badge-emblem-topic-type`    | notebook and pencil                    | 手寫答案, 專題筆記, 寫出專業                                                               |
| `badge-emblem-ranked`        | crossed microphones over a stage       | 排位初登場, 排位百戰, 新秀登場, 競技常客, 久經沙場                                         |
| `badge-emblem-ranked-win`    | crown over a shield                    | 初嚐勝利, 排位常勝, 排位強者, 榮耀加冕                                                     |
| `badge-emblem-ranked-right`  | two lightning bolts and a tick         | 迎戰, 強敵環伺, 臨場不亂                                                                   |
| `badge-emblem-breaker`       | chain snapped by a paw                 | 終結者登場, 連勝終結, 攔截者, 逆風阻擊, 連勝剋星                                           |
| `badge-emblem-room`          | round table with four cups             | 好友開局, 班上風雲人物, 揪團達人, 再約一局, 固定班底, 百場之交                             |
| `badge-emblem-room-right`    | speech bubble with a star              | 好友切磋, 聚會焦點, 壓軸好手                                                               |
| `badge-emblem-garden`        | garden gate with vines                 | 逛三園新手, 逛三園常客, 逛三園達人, 走逛三園, 熟悉園路, 百回遊園                           |
| `badge-emblem-garden-win`    | last flower standing, crowned          | 留到最後, 園中常勝, 三園霸主                                                               |
| `badge-emblem-garden-words`  | string of paper tags                   | 接得上, 詞庫充足, 妙語連珠                                                                 |
| `badge-emblem-days`          | calendar with a sun                    | 三天打卡, 連戰七日, 三十日不缺席, 老朋友, 百日同行, 再度回訪, 日積月累, 長期投入, 身經百戰 |
| `badge-emblem-mission`       | scroll with a wax seal                 | 任務新手, 使命必達, 任務專家, 任務大師                                                     |
| `badge-emblem-week`          | seven beads on a cord                  | 週週有收穫, 每週起步, 按表操課, 持之以恆                                                   |
| `badge-emblem-chest`         | open chest with light                  | 開箱時刻, 七次收穫, 滿載而歸                                                               |
| `badge-emblem-wardrobe`      | coat hanger with a bow tie             | 第一件收藏, 小小收藏, 衣櫃滿滿, 收藏家, 衣櫃起步, 搭配達人, 收藏成列                       |

Numbers are written by the app. `*-locked` versions are not needed; the app dims the badge.

## C. More paid cosmetics

### C1. Drafts already in the CMS, waiting only for art (30)

Sizes: answer effect 512×512 still plus a 1024×768 sprite (4×3 frames of 256); victory animation 768×768 still plus a
1536×1536 sprite (4×4 frames of 384); battle and profile background 1080×1920, calm between 30% and 70% of the height; VS
banner 1200×480 with two empty round places at (210, 240) and (990, 240), radius 150; emote pack 512×512 cover plus six
512×512 stickers.

| Kind               | File name                      | Product    | Content                   | Price        |
| ------------------ | ------------------------------ | ---------- | ------------------------- | ------------ |
| answer effect      | `answer-effect-ring-bloom`     | 光圈綻放   | 答對時展開一圈柔光。      | 600 柯基幣   |
| answer effect      | `answer-effect-paw-pop`        | 柯基爪印   | 三個爪印依序跳出。        | 2,400 柯基幣 |
| answer effect      | `answer-effect-electric-tick`  | 電光閃現   | 六道短電光向外展開。      | 350 汪鑽     |
| answer effect      | `answer-effect-paper-burst`    | 紙片綻放   | 十片紙片輕輕散開。        | 2,400 柯基幣 |
| answer effect      | `answer-effect-boba-bounce`    | 珍珠彈跳   | 珍珠彈起又落下。          | 2,400 柯基幣 |
| answer effect      | `answer-effect-star-glint`     | 星芒       | 幾顆星星輪流閃一下。      | 350 汪鑽     |
| victory animation  | `victory-spotlight-champion`   | 冠軍聚光   | 聚光燈亮起，獎盃升起。    | 380 汪鑽     |
| victory animation  | `victory-corgi-jump`           | 柯基跳跳   | 柯基開心跳兩下。          | 2,500 柯基幣 |
| victory animation  | `victory-night-fireworks`      | 煙火夜空   | 三朵柔和的煙火。          | 380 汪鑽     |
| victory animation  | `victory-curtain-reveal`       | 布幕揭曉   | 紅幕拉開，星星徽章登場。  | 380 汪鑽     |
| battle background  | `battle-bg-midnight-stage`     | 午夜舞台   | 三盞聚光燈的暗色主舞台。  | 2,200 柯基幣 |
| battle background  | `battle-bg-electric-arena`     | 電光競技場 | 藍色透視地板與燈柱。      | 320 汪鑽     |
| battle background  | `battle-bg-night-market-stage` | 夜市舞台   | 燈籠下的夜市擂台。        | 320 汪鑽     |
| battle background  | `battle-bg-star-studio`        | 星際演播室 | 行星弧線上的演播室。      | 320 汪鑽     |
| VS banner          | `vs-banner-classic-duel`       | 經典對決   | 紅藍斜切的經典對決。      | 400 柯基幣   |
| VS banner          | `vs-banner-spotlight-duel`     | 聚光對決   | 兩道聚光燈各照一方。      | 1,800 柯基幣 |
| VS banner          | `vs-banner-neon-duel`          | 霓虹對決   | 青色對上洋紅。            | 280 汪鑽     |
| VS banner          | `vs-banner-night-market-duel`  | 夜市對決   | 燈籠下的夜市擂台。        | 1,800 柯基幣 |
| VS banner          | `vs-banner-electric-duel`      | 電光對決   | 一道閃電劈開兩方。        | 280 汪鑽     |
| VS banner          | `vs-banner-galaxy-duel`        | 星河對決   | 兩顆行星隔著銀河對峙。    | 280 汪鑽     |
| profile background | `profile-bg-editorial-morning` | 暖白編輯   | 暖白水磨石與幾何色塊。    | 500 柯基幣   |
| profile background | `profile-bg-taipei-dusk`       | 台北黃昏   | 黃昏天色下的城市天際線。  | 2,000 柯基幣 |
| profile background | `profile-bg-library-afternoon` | 書頁午後   | 午後陽光灑進書架。        | 2,000 柯基幣 |
| profile background | `profile-bg-neon-alley`        | 霓虹巷弄   | 掛滿霓虹招牌的小巷。      | 300 汪鑽     |
| profile background | `profile-bg-star-route`        | 星際航道   | 繞著行星的航道。          | 300 汪鑽     |
| profile background | `profile-bg-corgi-meadow`      | 柯基草原   | 柯基在草原上散步的背影。  | 2,000 柯基幣 |
| emote pack         | `emote-pack-corgi-daily`       | 柯基日常   | 柯基日常表情包，共 6 張。 | 400 柯基幣   |
| emote pack         | `emote-pack-buzzer-moments`    | 搶答時刻   | 搶答時刻表情包，共 6 張。 | 1,800 柯基幣 |
| emote pack         | `emote-pack-taiwan-players`    | 台灣玩家   | 台灣玩家表情包，共 6 張。 | 1,800 柯基幣 |
| emote pack         | `emote-pack-stage-players`     | 舞台玩家   | 舞台玩家表情包，共 6 張。 | 260 汪鑽     |

### C2. New products (19), also CMS drafts with their price

| Kind               | File name                     | Product    | Content                     | Price        |
| ------------------ | ----------------------------- | ---------- | --------------------------- | ------------ |
| answer effect      | `answer-effect-sky-lantern`   | 天燈升空   | 答對時一盞天燈往上飄。      | 350 汪鑽     |
| answer effect      | `answer-effect-firecracker`   | 鞭炮開花   | 一串紅紙屑炸開來。          | 2,400 柯基幣 |
| answer effect      | `answer-effect-stamp`         | 蓋章過關   | 一枚大紅印章蓋下去。        | 600 柯基幣   |
| answer effect      | `answer-effect-ribbon-cannon` | 彩帶砲     | 兩邊噴出彩帶。              | 2,400 柯基幣 |
| victory animation  | `victory-podium-lift`         | 眾人抬轎   | 動物們把冠軍抬起來。        | 380 汪鑽     |
| victory animation  | `victory-lantern-release`     | 千燈祈福   | 滿天天燈一起升起。          | 380 汪鑽     |
| victory animation  | `victory-drum-roll`           | 擂鼓慶功   | 大鼓敲三下，金光散開。      | 2,500 柯基幣 |
| victory animation  | `victory-parade-float`        | 遊行花車   | 花車載著獎盃開過舞台。      | 380 汪鑽     |
| battle background  | `battle-bg-temple-plaza`      | 廟埕擂台   | 石獅、紅燈籠和戲台。        | 320 汪鑽     |
| battle background  | `battle-bg-tea-mountain`      | 茶山晨霧   | 一層一層的茶園和晨霧。      | 2,200 柯基幣 |
| battle background  | `battle-bg-snow-peak`         | 玉山日出   | 雪線上的第一道光。          | 320 汪鑽     |
| VS banner          | `vs-banner-lion-dance`        | 舞獅對決   | 紅獅對藍獅，彩球在中間。    | 280 汪鑽     |
| VS banner          | `vs-banner-ink-duel`          | 水墨對決   | 兩筆濃墨迎面撞上。          | 1,800 柯基幣 |
| profile background | `profile-bg-old-street`       | 老街午後   | 紅磚拱廊和木頭招牌。        | 2,000 柯基幣 |
| profile background | `profile-bg-seaside-station`  | 海邊小站   | 月台外面就是海。            | 300 汪鑽     |
| profile background | `profile-bg-lantern-sky`      | 天燈夜空   | 山谷上空飄滿天燈。          | 300 汪鑽     |
| emote pack         | `emote-pack-cat-moods`        | 貓貓心情   | 貓貓心情表情包，共 6 張。   | 1,800 柯基幣 |
| emote pack         | `emote-pack-animal-cheer`     | 動物啦啦隊 | 動物啦啦隊表情包，共 6 張。 | 260 汪鑽     |
| emote pack         | `emote-pack-snack-order`      | 夜市點餐   | 夜市點餐表情包，共 6 張。   | 400 柯基幣   |

### C3. Store page

The seven 汪鑽 piles and five pack covers from `11_shop_visual` and the club corgi with its card are in the app.

| File         | Size                 | Content                                               |
| ------------ | -------------------- | ----------------------------------------------------- |
| `club-badge` | 256×256, transparent | Small club crest with a corgi head, readable at 24 px |

## D. Tug-of-war animals, second series (8 animals, two files each)

The first 26 are delivered and ship with the app. These eight already exist as CMS drafts
(`packages/shared/src/planned-items.ts`); upload both files as an 外觀素材 of type `tug_pet`, approve it and link it.

**Files per animal**

- `tug_pet-<name>.sprite.png`: 4096×512, transparent, eight poses of 512×512 in one row, no gaps.
- `tug_pet-<name>.png`: 512×512, transparent, pose 1 alone **without any rope**, for the shop and the wardrobe.

**Template**: `docs/art/tug-template.png` (4096×512) goes on the bottom layer: grey is one pose, blue is where the animal
stays, red is the ground, green is where the rope leaves. The pale corgi shows the size and the pose. Hide it on export.

**How the rope joins.** The app draws one single rope from mouth to mouth (or paw to paw), behind both animals. The
piece in the picture only marks where the animal holds it; `tools/cosmetics/tug_sprite.py` cuts it off there and
records the point. So:

1. Draw a short, straight, level piece of rope from the mouth or paws to the right, at least 60 px long, about 29 px
   thick (never over 40), ending before the edge of its own pose. One piece only.
2. It leaves between y = 245 and y = 345, and to the right of everything else at that height: no paw, whisker, ear or
   tail may cross or touch it once it has left the mouth.
3. The teeth or paws lie **over** the rope. The front of the mouth or paw is a clean edge, because that is where the
   app's rope comes out from behind it.
4. A loose end may hang down from the other side of the mouth or paws, up to 60 px. It stays in the picture.
5. From pose to pose the rope may rise or drop, but stays inside the green box; 1, 7 and 8 have it at the same height.
6. Rope colour: sand `#C9A062` with dark brown `#6B4423` strand lines, the same as the corgi's.

**Every pose**

- Side view, facing right; the app mirrors the rival's side, so no lettering and no one-sided marks that matter.
- Feet stand on y = 462 in every pose. The animal stays between x = 65 and x = 480 and below y = 92, ears included.
- Same animal, same size in every pose: draw head and body at one scale and move only the joints. A small breed fills the
  same height as the corgi (about 330 px), or it looks weaker than its rival.
- Painted, dark brown outline 5 to 6 px, warm light from the upper left. Red bow tie only; the app does not recolour it.
- No headset, hat, prop, text, ground, shadow, dust or speed lines. Clean transparent edge, no white fringe.
- Dogs hold the rope in the mouth. Cats and every other animal never bite it: they use the front paws.
- Cats sit in every pose and never stand on two legs (part A2).

**The eight poses, in order**

| Pose | Used for            | Body                                                           |
| ---- | ------------------- | -------------------------------------------------------------- |
| 1    | waiting             | steady stance, eyes on the rival                               |
| 2    | about to pull       | crouch, weight on the hind legs                                |
| 3    | dragged a little    | front leg reaches forward, body stretched toward the rope      |
| 4    | pulling             | leaning back hard, eyes shut, head turned up a little          |
| 5    | pulling the hardest | as 4, body lower, front legs braced                            |
| 6    | losing the pull     | pulled forward, eyes wide, front feet sliding, hindquarters up |
| 7    | recovering          | small step back                                                |
| 8    | back to waiting     | the same as 1                                                  |

**Prompt to copy** (fill the two brackets, attach the template and the corgi sprite as references):

> Sprite sheet for a 2D mobile game, 8 frames in one horizontal row, each frame 512×512, transparent background. A
> [LOOK] playing tug of war, side view facing right, it [HOW IT PULLS]. In every frame one short, straight, perfectly
> level piece of sand-coloured rope, 29 px thick and 60 px long, leaves the mouth or paws toward the right and stops
> before the frame edge; nothing else touches it. Frames: steady stance; crouch; dragged forward a little; hard pull
> with eyes shut; hard pull lower; dragged forward and startled; small step back; steady stance. Same animal, same
> size, feet on the same ground line in every frame. Warm painted cartoon style with a dark brown outline, matching the
> reference image. Red bow tie. No headset, no hat, no text, no shadow, no ground, no dust.

| #   | Name                | Product  | [LOOK]                                         | [HOW IT PULLS]                                               |
| --- | ------------------- | -------- | ---------------------------------------------- | ------------------------------------------------------------ |
| 1   | `tug_pet-panda`     | 貓熊     | giant panda                                    | sits, holds the rope with both front paws                    |
| 2   | `tug_pet-macaque`   | 台灣獼猴 | Formosan macaque, pink face                    | stands, one hand in front of the other, one foot on the rope |
| 3   | `tug_pet-sika-deer` | 梅花鹿   | Formosan sika deer, small antlers, white spots | bites the rope, head low                                     |
| 4   | `tug_pet-pangolin`  | 穿山甲   | Formosan pangolin, brown scales                | stands on the hind legs and tail, grips with both claws      |
| 5   | `tug_pet-penguin`   | 企鵝     | round penguin                                  | leans back on its heels, rope clamped between both flippers  |
| 6   | `tug_pet-fox`       | 狐狸     | red fox, white tail tip                        | bites the rope, hindquarters low                             |
| 7   | `tug_pet-raccoon`   | 浣熊     | raccoon, black mask, ringed tail               | stands up, grips with both front paws                        |
| 8   | `tug_pet-sloth`     | 樹懶     | brown sloth, long arms                         | sits back, hooks the rope with its long claws                |

**Check before sending**: put pose 1 of two animals 700 px apart, one mirrored, and draw a straight line between the two
rope pieces. If the line meets both pieces without a step, it will join in the game.

## E. Still open from batch 6

| File               | Content                                                                   | Size and format           |
| ------------------ | ------------------------------------------------------------------------- | ------------------------- |
| `survival-<topic>` | One wide picture for each 逛三園 category, dark calm centre for the title | 1200×400, opaque, no text |

## Already delivered

Batch 6 (2026-12-22): 26 tug-of-war animals, three grounds, ribbon and dust, level medals, review corgi and paper,
microphone keys. All in the app except the level-up corgi's pose (part A).

Batch 5 (2026-12-22): 16 icons, division plates, promotion burst, repeat chest, season 2 frame and nameplate, the corgi
tug sprite. The app removed the headset from the sprite and cut the drawn rope off at the mouth.

Before that: five tab icons, 柯基幣, 汪鑽, the bronze, silver and gold chests, eight tier badges, the medal, the first season frame and
nameplate, four tug-of-war corgis, the VS stage and the win, loss and draw ribbons.
