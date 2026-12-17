# ADR 0016 — Brand icon, splash screen and display name

Status: proposed · Date: 2026-12-11 · Task: NEW-UI-01

## Context

The app shipped with no icon or splash image and the working name 知識競技場. On 2026-12-11 the Owner supplied the
QuizMan icon (a corgi in a bow tie pressing a red buzzer, 2048×2048 JPEG) and asked for it to be used as the app
icon. The handoff spec titles the product "QuizMan 考考你".

## Decision

- Keep the Owner's original file unchanged at `apps/mobile/assets/brand/quizman-icon-source.jpg` (moved to
  `art/brand/quizman-icon-source.jpg` in ASSET-12 so it is not bundled into the app) and derive every
  size from it with a reproducible script (see [ASSET_RIGHTS.md](../ASSET_RIGHTS.md)).
- iOS/Expo icon: `icon.png` 1024×1024, opaque (App Store rejects alpha in the marketing icon).
- Android adaptive icon: the full artwork scaled to 720 px with rounded corners, centred on a 1024 transparent canvas
  so launcher masks never cut the ears or buzzer; background `#FBF3DC` (the artwork's cream). A monochrome
  silhouette is provided for Android 13 themed icons.
- Splash: add `expo-splash-screen` (Expo SDK 58 first-party, MIT, `~58.0.15`) and configure it through its config
  plugin, which replaced the top-level `splash` key in recent SDKs. Light background `#FBF3DC`, dark `#2B1A0E`.
- Display name: `QuizMan 考考你`.

## Alternatives

- No splash package: prebuild would fall back to a blank launch screen. Rejected.
- Top-level `splash` key without the plugin: deprecated in current SDKs and not applied by prebuild without the
  package.

## Needs the Owner

- Confirm the display name shown under the icon (store listing name can differ).
- Confirm the artwork's rights: who made it and whether it may be used commercially in the stores (ASSET_RIGHTS row
  BR-01 stays "Owner to confirm" until then).
- Check the icon on real devices (iOS home screen, Android launchers with circle/squircle masks, themed icons).

## Rollback

Revert `apps/mobile/app.json` and remove `expo-splash-screen` from `apps/mobile/package.json`; the assets folder can
stay.
