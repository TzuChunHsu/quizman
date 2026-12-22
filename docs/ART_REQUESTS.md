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

## D. Tug-of-war animals (26 animals, two files each)

Owner decision (2026-12-22): other breeds and species, no recoloured corgis. Each animal is a product
(`packages/shared/src/cosmetics/tug-pets.ts`) that stays a draft, and cannot be published, until its art is imported.
Draw order: 柴犬, 石虎 and 台灣黑熊 first (they are the level 10, 20 and 30 gifts), then any order.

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

| #   | Name                     | Product    | [LOOK]                                          | [HOW IT PULLS]                                              |
| --- | ------------------------ | ---------- | ----------------------------------------------- | ----------------------------------------------------------- |
| 1   | `tug_pet-shiba`          | 柴犬       | red Shiba Inu, curled tail                      | bites the rope, hindquarters low                            |
| 2   | `tug_pet-formosan`       | 台灣犬     | black-brindle Taiwan Dog, lean, sickle tail     | bites the rope, hindquarters low                            |
| 3   | `tug_pet-golden`         | 黃金獵犬   | Golden Retriever, feathered tail                | bites the rope, hindquarters low                            |
| 4   | `tug_pet-husky`          | 哈士奇     | grey and white Siberian Husky, blue eyes        | bites the rope, hindquarters low                            |
| 5   | `tug_pet-border-collie`  | 邊境牧羊犬 | black and white Border Collie                   | bites the rope, hindquarters low                            |
| 6   | `tug_pet-poodle`         | 貴賓犬     | apricot Toy Poodle, teddy cut                   | bites the rope, hindquarters low                            |
| 7   | `tug_pet-french-bulldog` | 法國鬥牛犬 | fawn French Bulldog, bat ears                   | bites the rope, hindquarters low                            |
| 8   | `tug_pet-dachshund`      | 臘腸犬     | red smooth Dachshund, very long body            | bites the rope, hindquarters low                            |
| 9   | `tug_pet-chihuahua`      | 吉娃娃     | tan Chihuahua, big ears                         | bites the rope, hindquarters low                            |
| 10  | `tug_pet-schnauzer`      | 雪納瑞     | salt-and-pepper Miniature Schnauzer, long beard | bites the rope, hindquarters low                            |
| 11  | `tug_pet-dalmatian`      | 大麥町     | Dalmatian, black spots                          | bites the rope, hindquarters low                            |
| 12  | `tug_pet-samoyed`        | 薩摩耶     | white fluffy Samoyed, smiling                   | bites the rope, hindquarters low                            |
| 13  | `tug_pet-cat-orange`     | 橘貓       | orange tabby cat                                | hugs the rope with both front paws, leaning far back        |
| 14  | `tug_pet-cat-tabby`      | 虎斑貓     | brown mackerel tabby cat                        | hooks the rope with both front paws, hind legs braced       |
| 15  | `tug_pet-cat-black`      | 黑貓       | black cat, yellow eyes                          | claws hooked in the rope, body low                          |
| 16  | `tug_pet-cat-calico`     | 三花貓     | calico cat                                      | hugs the rope to her chest with both front paws             |
| 17  | `tug_pet-cat-tuxedo`     | 賓士貓     | tuxedo cat                                      | stands on the hind legs, one paw in front of the other      |
| 18  | `tug_pet-cat-ragdoll`    | 布偶貓     | seal-point Ragdoll, blue eyes                   | hangs its whole weight on the rope with both front paws     |
| 19  | `tug_pet-cat-siamese`    | 暹羅貓     | Siamese cat, dark points                        | rope wrapped once round a forearm, mouth open               |
| 20  | `tug_pet-cat-sphynx`     | 無毛貓     | pink-grey Sphynx cat                            | grips with both front paws, shoulders tense                 |
| 21  | `tug_pet-black-bear`     | 台灣黑熊   | Formosan black bear, white V on the chest       | stands on the hind legs, grips with both front paws         |
| 22  | `tug_pet-leopard-cat`    | 石虎       | leopard cat, spotted coat, white ear spots      | hooks the rope with both front paws, body low               |
| 23  | `tug_pet-capybara`       | 水豚       | capybara, calm face                             | sits back, holds the rope with both front paws              |
| 24  | `tug_pet-red-panda`      | 小熊貓     | red panda, ringed tail                          | stands on the hind legs, grips with both front paws         |
| 25  | `tug_pet-rabbit`         | 兔子       | white and brown rabbit, tall ears               | stands up, grips with both front paws, big hind feet braced |
| 26  | `tug_pet-otter`          | 水獺       | river otter, long tail                          | stands up, hugs the rope to its belly                       |

**Check before sending**: put pose 1 of two animals 700 px apart, one mirrored, and draw a straight line between the two
rope pieces. If the line meets both pieces without a step, it will join in the game.

## E. Battle, level-up and review

None of these block anything; the app shows its current art until they arrive.

| #   | File                                              | Content                                                                                              | Size and format                                                                        |
| --- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 1   | `tug-pit-night`, `tug-pit-market`, `tug-pit-dojo` | Backdrop of the tug pit. Floor line at 74% of the height, calm middle, no characters                 | 1400×420, opaque                                                                       |
| 2   | `tug-ribbon`                                      | Red ribbon tied round the middle of the rope: knot on top, two tails hanging down                    | 160×320, transparent, knot centred at y = 40                                           |
| 3   | `tug-dust.sprite`                                 | Dust kicked up by the paws, 6 frames                                                                 | 6 × 256×256 in a row, transparent                                                      |
| 4   | `level-up-corgi`                                  | Corgi on two legs cheering with a big blank round medal in both paws; the app writes the level on it | 1024×1024, transparent, medal face at least 260 px wide, flat gold, no text            |
| 5   | `level-node-{now,next,big}`                       | Three round badges for the level road: reached, ahead, big reward; blank centre                      | 256×256 each, transparent                                                              |
| 6   | `recap-corgi`                                     | Corgi with round glasses leaning over the top edge of a sheet of paper, both paws on it              | 640×560, transparent, lower edge cut flat                                              |
| 7   | `recap-paper`                                     | Notebook page with torn or taped corners, empty middle                                               | 1200×1200, transparent, the outer 120 px hold all decoration so the middle can stretch |
| 8   | `survival-<topic>`                                | One wide picture for each 逛三園 category, dark calm centre for the title                            | 1200×400, opaque, no text                                                              |
| 9   | `mic-key`, `mic-key-on`                           | Microphone button: resting, and listening                                                            | 256×256 each, transparent                                                              |

## Already delivered

Batch 5 (2026-12-22): 16 icons, division plates, promotion burst, repeat chest, season 2 frame and nameplate, the corgi
tug sprite. The app removed the headset from the sprite and cut the drawn rope off at the mouth.

Before that: five tab icons, 柯基幣, 汪鑽, the bronze, silver and gold chests, eight tier badges, the medal, the first season frame and
nameplate, four tug-of-war corgis, the VS stage and the win, loss and draw ribbons.
