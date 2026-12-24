# ADR 0018 — UI redesign toolkit: SVG icons, display font, web preview for screenshots

Status: proposed; item 3 replaced by [ADR 0045](0045-arena-ui-and-earned-titles.md) · Date: 2026-12-11 · Tasks: NEW-UI-01, NEW-UI-20 (full redesign), T08 UI evidence

## Context

The Owner asked for a full redesign of the app's UI with real screenshots as evidence (handoff spec §05–§12, §68).
The old UI used emoji as icons, system text only and identical white cards. The cloud container used for
development has no KVM, so no Android emulator, and no macOS for iOS. Without a way to render the app, no screen can
be checked visually before it reaches a device.

## Decision

1. **react-native-svg 15.16.0** (MIT, Expo SDK 58's pinned version) for an original icon set and the resource marks
   (`apps/mobile/src/components/icons.tsx`). No icon font or icon library: the set is drawn for this app.
2. **expo-font 58.0.12** (MIT, already a transitive dependency of `expo`) declared directly, to load one bundled
   display face.
3. **QuizMan Round**: a subset of jf open huninn 2.1 (SIL OFL 1.1). The OFL reserves the names "open huninn" and
   "huninn", so the subset is renamed. Built by `tools/brand/build_display_font.py` from the app's own strings
   (≈250 KiB instead of 4.9 MB). The licence text ships at `apps/mobile/assets/fonts/OFL-jf-openhuninn.txt`.
4. **Web preview, development only**: `react-native-web 0.21.4` and `@expo/metro-runtime 58.0.19` as
   **devDependencies** (MIT, Expo's pinned versions). `scripts/dev-linux.sh web` starts PostgreSQL, the synthetic
   release, the API on Node with the local auth stub, and Metro's web server; `scripts/screens.mjs` drives it with
   Playwright. Two small code paths exist for it:
   - `apps/mobile/src/lib/supabase.ts`: on `Platform.OS === 'web'` the auth session is kept in `localStorage`,
     because SecureStore has no web implementation. Native builds are unchanged (Keychain / Keystore).
   - `services/api/src/node-server.ts` (the local Node server only, never the Worker): answers CORS for exactly one
     loopback origin given in `DEV_WEB_ORIGIN`, and refuses to start if that origin is not loopback.

The web build is not a product and is never deployed. It shares the React Native screens, so it shows layout,
states and copy, but not native behaviour (IME composition, haptics, store sheets, notches).

## Alternatives

- Emoji or an icon font (e.g. a vector-icons package): emoji were the problem; generic icon fonts read as a template
  and add a large dependency.
- Bundling the full CJK font (4.9 MB) or a commercial font: size and licence cost. A system-only design loses the
  brand voice.
- Android emulator in CI: needs KVM and minutes of boot per run; not available here. Device runs stay in
  `docs/DEVICE_TEST_PLAN.md`.
- Storybook for React Native: another large toolchain for the same purpose.

## Consequences

- New dependency rows and scans in `docs/DEPENDENCY_REVIEW.md`; asset rows FONT-01, IC-01, TX-01 in
  `docs/ASSET_RIGHTS.md`.
- Re-run the font build after adding new UI text, or the new characters fall back to the system face.
- The preview needs the API and DB locally; it never talks to staging or production.

## Rollback

Remove the four packages from `apps/mobile/package.json`, delete `icons.tsx` usages (the components fall back to
text), drop the font from `app/_layout.tsx`, and remove the web branch in `supabase.ts` and `DEV_WEB_ORIGIN` in
`node-server.ts`.
