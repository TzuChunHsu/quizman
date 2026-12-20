# Stage art handoff

## Delivered on 2026-12-20

All 18 P0 and P1 production WebPs from Owner Drive folders 25–32 are bundled under `apps/mobile/assets/stage` (942,416 bytes). The two bronze closed files were byte-identical and are bundled once. The tiles ship at 384 × 512 and the chests at 256 × 256. The table below describes the requested masters. PNG originals stay in Drive.

Light ink appears on the home stage, welcome and share cards. Settings chooses the mark by theme. Maintenance uses its own set and stagehand. The ranked hub changes from the placement stage and silver shield to the season art when a player has a rated game. Each score threshold switches its chest illustration and the final report displays the server-awarded tier. Profile and result share cards use separate portrait backgrounds.

Only the optional rival, VS replacement and individual badges remain open. Device layout review is pending.

## Delivery

Supply an editable layered master and sRGB WebP exports. Use straight alpha for cutouts, lossless alpha edges and no white matte. Preview on #102039 and #F6ECD9. Keep layered effects separate from faces and badges. Leave copy, scores, price, timers, buttons and account details to the app. Target 350 KB per background, 120 KB per tile and 50 KB per icon, subject to visual review. Provide source and commercial usage rights with delivery.

| Priority | Proposed stem                            | Export size in pixels               | Art direction and safe area                                                                                                                                  |
| -------- | ---------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1        | wordmark-light, wordmark-dark            | SVG and transparent 1200 × 400 each | 考考你 only. Bold hand lettering, slight lift on final glyph, warm brass edge and a buzzer accent. 6% inset. Check at 108 px wide.                           |
| 1        | arena-main                               | 1080 × 1920                         | Midnight blue television quiz set with warm lights from both sides. Low detail in central 70% width. Keep outer 14% on each side expendable for tall phones. |
| 1        | arena-maintenance                        | 1080 × 1920                         | Same stage during rehearsal, dim footlights and side curtains. Keep middle 70% empty for the message and action.                                             |
| 1        | corgi-stagehand                          | transparent 640 × 640               | Red bow tie, coiled cable and headset, full paws in frame with 8% inset.                                                                                     |
| 1        | tile-ranked, tile-leaderboard            | 768 × 1024 each                     | Two illuminated buzzers facing off and an illuminated podium respectively. Keep focal point near 50% x, 40% y. Dark lower 27% for labels.                    |
| 2        | season-placement                         | 1600 × 680                          | Unranked entrance with a single spotlight on the right. Left 45% quiet. No trophy.                                                                           |
| 2        | emblem-unranked                          | transparent 256 × 256               | Empty brushed silver shield, 10% inset.                                                                                                                      |
| 2        | wardrobe-entry                           | 1440 × 480                          | Backstage dressing mirror and costume rack on right. Leave left half clear.                                                                                  |
| 2        | share-player, share-result               | 1080 × 1920 each                    | Portrait invitation and victory stage. Detail near top and bottom only. Keep middle 65% clear for live identity, friend code or results.                     |
| 2        | chest-{bronze,silver,gold}-{closed,open} | six transparent 512 × 512           | Identical perspective and baseline at 85%. Distinct lock silhouettes and light intensity. Leave 10% around effects.                                          |
| 3        | preview-rival                            | transparent 512 × 512               | Alternate corgi competitor, centred face safe inside circular crop of diameter 80%.                                                                          |
| 3        | vs-stage                                 | 1200 × 480                          | Optional replacement. Avatar slots centred at (210,240) and (990,240), radius 150. Leave apertures clear. No baked avatars.                                  |

## Badges

See [the 120-item manifest](STAGE_BADGES.csv). Four dedicated pairs exist. Other achievements use category art and can receive individual pairs later. Export each requested pair at 256 × 256 transparent WebP from a 1024 × 1024 layered master. Keep the full silhouette within the central 84%, centre by optical weight, and check readability at 36 px. Locked art should preserve the silhouette with muted metal and no glow. Do not add a solid circular backing. The inspiration bulb is drawn in the app and needs no raster file.

## Follow-up optional art

No missing raster is required to build the follow-up layout. The bulletin uses existing backstage art, the new loading plate uses the bundled loading scenes, all achievement IDs have a category fallback, and the matchup preview places existing avatars and frames. Replace these fallbacks only to improve art variety.

| Asset                                       | Export and weight                                                    | Composition                                                                                                                                                                                                                                                                 |
| ------------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Announcement marquee (optional)             | 1600 × 720 sRGB WebP, ≤ 180 KB                                       | Backstage broadcast booth; key props on the right, left 55% dark/quiet for live UI. No baked letters, gradients layered over copy, or decorative text. Keep critical art in the middle 80% for narrow cropping.                                                             |
| Default rival (optional)                    | 512 × 512 transparent WebP, ≤ 80 KB                                  | Distinct corgi competitor; centred face inside the inner 80% circle, no baked frame. Supply editable 1024 × 1024 master.                                                                                                                                                    |
| Alternate VS stage (optional)               | 1200 × 480 sRGB WebP, ≤ 180 KB                                       | Empty avatar slots centred at (210, 240), (990, 240), radius 150. No baked avatars, nameplates, titles, or text.                                                                                                                                                            |
| 116 individual achievement pairs (optional) | 256 × 256 transparent WebP, ≤ 50 KB each; 1024 × 1024 layered master | The exact 116 rows are marked `optional` in `STAGE_BADGES.csv`; the remaining four have individual pairs. Same optical centre and silhouette in locked/unlocked versions. Straight alpha, no white matte/backplate, central 84%; test at 36 px against #102039 and #F6ECD9. |
