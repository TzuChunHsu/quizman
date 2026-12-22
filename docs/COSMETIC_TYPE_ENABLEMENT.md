# Cosmetic type enablement checklist (ASSET-15)

A cosmetic type whose registry entry has `renderedByClient: false` can be uploaded, rendered and approved in the CMS,
but the API sends no `art` for it and a release that puts one of its items on sale is refused
(`cosmetic-release.ts`, "unsupported type on sale"). Turning a type on is a code change plus an app build, because the
app has to know how to draw the art. Use this checklist for every type, one task per type (see the ASSET section of
[TASKS.md](TASKS.md)). Design: [ADR 0029](adr/0029-cosmetic-asset-delivery.md); operation:
[COSMETIC_ASSETS.md](COSMETIC_ASSETS.md).

## Checklist

1. **Registry.** In `packages/shared/src/cosmetics/registry-data.ts`, confirm the master size, the variants, their `use`
   tags and budgets against real renders of the type. Set `renderedByClient: true` and set `minAppVersion` to the
   first app build that draws the type, so older builds receive no bytes they would ignore. Run
   `node tools/cosmetics/sync-registry.mjs` and commit the CMS and app copies; `--check` must pass.
2. **Render parameters.** If the type has `render` keys (`COSMETIC_RENDER_SCHEMAS`), the app must honour every key and
   fall back to `COSMETIC_RENDER_DEFAULTS` when a key is missing.
3. **App renderer.** Draw the art through `CosmeticImage` and `pickArt(type, use)` only, so the host allowlist, the
   download policy (no requests for invisible list items, no prefetch when 在行動網路下預先載入 is off) and the bundled
   fallback all apply. Every place that shows the type keeps its icon or text fallback when art is missing, revoked or
   still loading.
4. **Bundled defaults.** If the type has a starter or default item, add it to `BUNDLED_MANIFEST.json`
   (`apps/mobile/scripts/bundled-manifest.mjs`, `--check` in CI) and to the bundled lookup.
5. **API payloads.** Check that each endpoint carries only the variants its `use` tag names (catalog `list`, item detail
   `detail` + `equipped`, equipment `equipped`, match `match`), and that the ETag tests still cover the type.
6. **Tests.** Add mobile tests for the resolution order (server art, bundled, fallback) and for each new screen;
   extend the API payload test with an item of the type; extend the release test so an on-sale item of the type now
   passes.
7. **Budgets and capacity.** Record measured file sizes in the size report of a real version and, if the type adds
   noticeable traffic (backgrounds, animations), a line in [CAPACITY_AND_COST_MODEL.md](CAPACITY_AND_COST_MODEL.md).
8. **Device check.** Draw the type on one small Android and one iPhone build. Record the result in the task row, or
   "not run" with the reason.
9. **Owner sign-off.** Enabling a type changes what players see for items they own, so the Owner signs off per type
   before the build ships and before any item of the type goes on sale.

## Status by type

| Type                 | Drawn by the app | Task      | Notes                                                                                                                      |
| -------------------- | ---------------- | --------- | -------------------------------------------------------------------------------------------------------------------------- |
| `avatar`             | yes              | ASSET-12  | shop, wardrobe, profile, match                                                                                             |
| `frame`              | yes              | ASSET-12  | layered over the avatar, hole ratio from `render.holeRadiusRatio`                                                          |
| `nameplate`          | yes              | ASSET-12  | nine-slice from `render.nineSlice`                                                                                         |
| `title`              | yes              | ASSET-15  | icon before the title text in the nameplate, wardrobe tag and shop preview; text stays                                     |
| `emote_pack`         | no               | ASSET-15a | stickers stay bundled in matches until enabled                                                                             |
| `profile_background` | no               | ASSET-15b | full-screen; respect `render.safeArea`                                                                                     |
| `battle_background`  | no               | ASSET-15c | keep `render.quietBandY` free of busy art behind the question                                                              |
| `vs_banner`          | no               | ASSET-15d | avatar slots from `render.avatarSlots`; the import tool's slot sizes are inferred                                          |
| `answer_effect`      | no               | ASSET-15e | sprite sheet; needs an animation player and a reduced-motion fallback                                                      |
| `victory_animation`  | no               | ASSET-15f | sprite sheet, skippable; same player as `answer_effect`                                                                    |
| `tug_pet`            | yes              | -         | an 8-pose strip in 1v1 battles, rope ends from `render.rope`; the corgi is bundled, every other animal needs delivered art |
| `bundle`             | no               | ASSET-15g | thumbnail and detail only; contents come from the bundle's items                                                           |

## `title` (first enabled type)

- The icon is drawn at 16 pt by default (`CosmeticTitleIcon`), 12 pt inside nameplates, from the `icon_small`
  variant (`list`, `equipped`); the shop detail preview draws the 128 px `icon` variant at 96 pt.
- The title text is unchanged; the icon is an addition. A title with no art, revoked art or a non-allowlisted CDN shows
  the text alone, as before.
- `minAppVersion` stays `0.1.0`: no build of the app has shipped to players yet, so every build draws titles.
- Device check: not run (no device in this environment). Owner sign-off: pending.
