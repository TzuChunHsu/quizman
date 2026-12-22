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

## D. Tug-of-war animals (20 animals, two files each)

Parts A, B and C were delivered on 2026-12-22 (batch 5) and are in the app. These 20 animals are shop products
(`packages/shared/src/cosmetics/tug-pets.ts`); each stays a draft, and cannot be published, until its art is imported.

**Files per animal**

- `tug_pet-<name>.sprite.png`: 4096×512, transparent, eight poses of 512×512 in one row, no gaps.
- `tug_pet-<name>.png`: 512×512, transparent, pose 4 alone, for the shop and the wardrobe.

**Every pose**

- Side view, facing right; the app mirrors the rival's side. Painted, dark brown outline, the same light as the corgi.
- Feet stand on the line y = 462. The animal stays between x = 65 and x = 480 and below y = 92.
- The rope is about 29 px thick, ends at x ≈ 475 and leaves toward the right at a height between y = 245 and y = 345.
  Send the exact rope end (x, y) of each pose with the file; it goes into `render.rope` and joins the two animals.
- **No headset, hat or other prop.** Only the red bow tie is allowed. No text, no ground, no shadow.
- Dogs hold the rope in the mouth. Cats never bite it: they hug, hook or wrap it with the front paws.

**The eight poses, in order**: 1 steady stance; 2 crouch, weight back; 3 lunge; 4 hard pull, eyes shut; 5 hard pull,
body lower; 6 dragged forward, startled, front feet sliding; 7 small step back; 8 steady stance again (matches 1).

**Prompt to copy** (replace the two brackets from the table, and attach the delivered `tug-pull.sprite` as the style and
position reference):

> Sprite sheet for a 2D mobile game, 8 frames in one horizontal row, each frame 512×512, transparent background. A
> [LOOK] playing tug of war, side view facing right, it [HOW IT PULLS]. A short piece of thick brown rope leaves
> toward the right edge of every frame at mid height. Frames: steady stance; crouch; lunge; hard pull with eyes shut;
> hard pull lower; dragged forward and startled; small step back; steady stance. Same animal, same size and same
> ground line in every frame. Warm painted cartoon style with a dark brown outline, matching the reference image. Red
> bow tie. No headset, no hat, no text, no shadow, no ground.

| #   | Name                     | Product    | [LOOK]                                          | [HOW IT PULLS]                                                   |
| --- | ------------------------ | ---------- | ----------------------------------------------- | ---------------------------------------------------------------- |
| 1   | `tug_pet-shiba`          | 柴犬       | red Shiba Inu, curled tail                      | bites the rope, hindquarters low                                 |
| 2   | `tug_pet-formosan`       | 台灣犬     | black-brindle Taiwan Dog, lean, sickle tail     | bites the rope, hindquarters low                                 |
| 3   | `tug_pet-golden`         | 黃金獵犬   | Golden Retriever, feathered tail                | bites the rope, hindquarters low                                 |
| 4   | `tug_pet-husky`          | 哈士奇     | grey and white Siberian Husky, blue eyes        | bites the rope, hindquarters low                                 |
| 5   | `tug_pet-border-collie`  | 邊境牧羊犬 | black and white Border Collie                   | bites the rope, hindquarters low                                 |
| 6   | `tug_pet-poodle`         | 貴賓犬     | apricot Toy Poodle, teddy cut                   | bites the rope, hindquarters low                                 |
| 7   | `tug_pet-french-bulldog` | 法國鬥牛犬 | fawn French Bulldog, bat ears                   | bites the rope, hindquarters low                                 |
| 8   | `tug_pet-dachshund`      | 臘腸犬     | red smooth Dachshund, very long body            | bites the rope, hindquarters low                                 |
| 9   | `tug_pet-chihuahua`      | 吉娃娃     | tan Chihuahua, big ears                         | bites the rope, hindquarters low                                 |
| 10  | `tug_pet-schnauzer`      | 雪納瑞     | salt-and-pepper Miniature Schnauzer, long beard | bites the rope, hindquarters low                                 |
| 11  | `tug_pet-dalmatian`      | 大麥町     | Dalmatian, black spots                          | bites the rope, hindquarters low                                 |
| 12  | `tug_pet-samoyed`        | 薩摩耶     | white fluffy Samoyed, smiling                   | bites the rope, hindquarters low                                 |
| 13  | `tug_pet-cat-orange`     | 橘貓       | orange tabby cat                                | hugs the rope with both front paws and leans right back          |
| 14  | `tug_pet-cat-tabby`      | 虎斑貓     | brown mackerel tabby cat                        | hooks the rope with both front paws and kicks with the hind legs |
| 15  | `tug_pet-cat-black`      | 黑貓       | black cat, yellow eyes                          | claws hooked in the rope, body low, backing away                 |
| 16  | `tug_pet-cat-calico`     | 三花貓     | calico cat                                      | hugs the rope to her chest with both front paws                  |
| 17  | `tug_pet-cat-tuxedo`     | 賓士貓     | tuxedo cat                                      | stands on the hind legs and pulls hand over hand                 |
| 18  | `tug_pet-cat-ragdoll`    | 布偶貓     | seal-point Ragdoll, blue eyes                   | hangs its whole limp weight on the rope with both front paws     |
| 19  | `tug_pet-cat-siamese`    | 暹羅貓     | Siamese cat, dark points                        | has the rope wrapped once round a forearm and pulls, mouth open  |
| 20  | `tug_pet-cat-sphynx`     | 無毛貓     | pink-grey Sphynx cat                            | grips the rope with both front paws, shoulders tense             |

## E. Would strengthen the battle next

| #   | File                               | Content                                                                | Size and format                         |
| --- | ---------------------------------- | ---------------------------------------------------------------------- | --------------------------------------- |
| 1   | `tug-pit-{night,market,dojo}.webp` | Ground and backdrop for the tug pit; calm in the middle, no characters | 1400×420, opaque                        |
| 2   | `tug-dust.sprite.webp`             | Dust kicked up by the paws, 6 frames                                   | 6 × 256×256 in a row, transparent       |
| 3   | `level-up-medal.webp`              | Medal behind the level number                                          | 768×768, transparent, calm round centre |
| 4   | `survival-{topic}.webp`            | One picture for each 逛三園 category                                   | 1200×600, opaque, no text               |

## Already delivered

Batch 5 (2026-12-22): 16 icons, division plates, promotion burst, repeat chest, season 2 frame and nameplate, the corgi
tug sprite. The app removed the headset from the sprite and made six coats from it.

Before that: five tab icons, 柯基幣, 汪鑽, the bronze, silver and gold chests, eight tier badges, the medal, the first season frame and
nameplate, four tug-of-war corgis, the VS stage and the win, loss and draw ribbons.
