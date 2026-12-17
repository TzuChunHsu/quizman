# ADR 0029: Cosmetic asset delivery from the CMS

Status: accepted (Owner, 2026-12-17: "全部核准", together with the §10.3 and §10.4 sign-offs and ASSET-17). Proposed the
same day in the Owner's "Cosmetic Asset Management — Implementation Specification v2". Code is merged behind
`flags.cosmeticAssets=false`; the remaining hosted gates in docs/COSMETIC_ASSETS.md §12 still come before the flag is
turned on.

## Context

Shop cosmetics are SVG masters rendered by `tools/art/*.py` into `art/output/` (682 files, 7.6 MB) and committed. A
shop item only stores a free-text `asset_id`; the app builds `${EXPO_PUBLIC_COSMETIC_CDN_URL}/${type}/${id}.thumb.webp`
at build time and can draw only avatars, frames and nameplates. New art needs a commit and an app build, there is no
version or hash for a piece of art in the game database, and retiring an item removes it from its owners (KI-SHOP-04).

## Decision

- Public cosmetic art lives in a separate R2 bucket `quizman-cosmetics` on the custom domain `quizman-cdn.codegi.org`
  (r2.dev disabled). Object key `<sha256>.webp`, `Cache-Control: public, max-age=31536000, immutable`.
- Private question media is unchanged (`MEDIA_BUCKET`, signed `/v1/media` links).
- Only the API Worker writes to the public bucket, through the binding `COSMETIC_BUCKET`. The CMS sends files over
  the signed `POST /internal/media` call and never holds a bucket credential.
- An asset version is immutable and content addressed (`content.cosmetic_asset_versions`, migration 0056). A release
  points a shop item at a version; release rollback restores the previous art.
- The API builds every art reference from server data: `{cdn, f: {variant: sha256}}`. The app accepts only the hosts
  in `COSMETIC_CDN_HOSTS` and only 64-character hex hashes.
- The type registry (`packages/shared/src/cosmetics/registry.ts`) is the single source for sizes, size limits and
  which payload carries which variant. The hard byte limit is code; target and warning sizes are the CMS-editable
  config `cosmetics.budgets`, which can never exceed the hard limit.
- An item of a type the app cannot draw (`renderedByClient: false`) cannot go on sale; the release validator rejects it.
- Revocation is an append-only `content.cosmetic_revocations` log. Revoking deletes unshared files from the public
  bucket after copying them to `MEDIA_BUCKET/cosmetic-archive/`, purges their URLs when a purge-only token exists, and
  never changes ownership. Unrevoking copies them back.
- No new paid service and no new dependency. R2 storage and operations stay within the free tier at expected volume.
  The app does not add `expo-network`: it treats every connection as metered and prefetches only when the player turns
  on 「在行動網路下預先載入」.

## Consequences

- New art of a supported type goes live through Directus and a release, without a commit or an app build.
- Everything is off until the Owner creates the bucket, domain and Cache Rule, applies migration 0056 and turns on
  `flags.cosmeticAssets` (docs/COSMETIC_ASSETS.md). Server code works on a database without 0056.
- A new item type still needs app code and a `minAppVersion` (ASSET-15).
- Removing `art/output/` from `main` (ASSET-17) waits for a verified backup and restore drill (ASSET-16) and an Owner
  decision.
