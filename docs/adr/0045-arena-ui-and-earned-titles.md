# ADR 0045 — Arena UI, one display face, earned titles

Status: accepted (Owner 2026-12-24) · Date: 2026-12-24

## Context

The Owner rejected the look of the first Android build ("uglier than the last version, looks like a web page") and asked
for a modern, solid game look, a smaller permanent shop, real item names, and titles that cannot be bought. Nine previews
were shown; the Owner chose K (cut corners, gold rims) for the lobby, shop and pages, and L (full-width, large type) for
playing.

## Decision

1. The design system is rewritten ([DESIGN_SYSTEM.md](../DESIGN_SYSTEM.md)). Shapes are plain views and
   `react-native-svg` paths (already a dependency); busy plates are baked to WebP by `tools/art/block_ui.py`. No new
   package.
2. **QuizMan Block** replaces QuizMan Round: a 6,400-character subset of Chiron Hei HK Black (SIL OFL 1.1), one face for
   all text. This replaces item 3 of ADR 0018.
3. Titles are never sold. The server leaves them out of the shop, quotes and rotation whatever price a row carries; the
   13 former shop titles are achievement rewards (`TITLE_REWARDS`). Players who bought one keep it.
4. The shop sends one type and one currency at a time (`type`, `currency`, `sale` on `GET /v1/shop/catalog`). The daily
   and weekly shelves hold 12 items each and four are featured; no type fills more than a quarter of a shelf.
5. `GET /v1/friends` carries what the first 16 friends wear, by item id only, like the leaderboard.

## Consequences

- Older apps keep working: every new query parameter and response field is optional.
- Which items stay on the permanent shelf and their names are CMS data; they change with the next content release.
