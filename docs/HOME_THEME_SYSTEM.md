# Home Theme System & Asset Delivery (V5 Parts B & C)

## Declarative Architecture (B01, C01)

- Single shared React Native layout driven by validated `ThemeManifestZ` (`packages/shared/src/theme-manifest.ts`) and design tokens (`apps/mobile/src/theme.ts`). No per-theme screen forks.
- **Security**: `ThemeManifestZ` rejects any remote JavaScript, HTML `<script>`, `javascript:` URLs, `eval(`, `data:text/html`, or path traversal (`..`). Only declarative color/component tokens and verified asset references are allowed.
- Compatibility is gated by `schema_version` and semver `min_app_version` (`isThemeCompatible`); incompatible or failed downloads fall back safely to `classic-light` or `minimal-dark`.

## 14 Planned Launch Themes (B03)

| Theme ID             | Name (ZH-TW) | Rarity    | Acquisition           | Dynamic | Publish Status       |
| -------------------- | ------------ | --------- | --------------------- | ------- | -------------------- |
| `classic-light`      | 經典亮白     | COMMON    | FREE_DEFAULT          | No      | PUBLISHED (Built-in) |
| `minimal-dark`       | 極簡深邃     | COMMON    | FREE_DEFAULT          | No      | PUBLISHED (Built-in) |
| `matcha-kyoto`       | 京都抹茶     | RARE      | COINS (CMS)           | No      | DRAFT (Art pending)  |
| `ocean-story`        | 海洋物語     | RARE      | COINS (CMS)           | No      | DRAFT (Art pending)  |
| `warm-corgi`         | 暖暖柯基     | RARE      | COINS (CMS)           | No      | DRAFT (Art pending)  |
| `midnight-sky`       | 午夜星空     | EPIC      | GEMS (CMS)            | Yes     | DRAFT (Art pending)  |
| `sakura-garden`      | 櫻花庭園     | EPIC      | GEMS (CMS)            | Yes     | DRAFT (Art pending)  |
| `cyber-future`       | 賽博未來     | EPIC      | GEMS (CMS)            | Yes     | DRAFT (Art pending)  |
| `aurora`             | 極光幻境     | EPIC      | GEMS (CMS)            | Yes     | DRAFT (Art pending)  |
| `vintage-library`    | 復古書房     | EPIC      | GEMS (CMS)            | No      | DRAFT (Art pending)  |
| `golden-palace`      | 金輝殿堂     | LEGENDARY | GEMS (CMS)            | Yes     | DRAFT (Art pending)  |
| `starry-traveler`    | 星際旅人     | LEGENDARY | GEMS (CMS)            | Yes     | DRAFT (Art pending)  |
| `knowledge-champion` | 知識王者     | COLLECTOR | ACHIEVEMENT           | Yes     | DRAFT (Art pending)  |
| `founders-edition`   | 初代紀念版   | COLLECTOR | FOUNDER_COMMEMORATIVE | Yes     | DRAFT (Art pending)  |

Unapproved themes remain strictly `DRAFT` and are excluded from player shop listings until formal art and CMS pricing approval.

## On-Demand Asset Caching & Budgets (C02, C03)

- Enforced manifest budgets: **<= 3 MB** for static themes, **<= 10 MB** for dynamic themes.
- `apps/mobile/src/lib/theme-cache.ts` (`ThemeAssetCache`) keys assets by immutable SHA-256 content hash (deduplicating shared assets across themes), supports ETag conditional requests, enforces a 64 MiB default LRU cap while strictly protecting the equipped theme and built-in defaults, respects Wi-Fi-preferred downloads for >3 MB packs, and supports user-triggered cache clearing.
