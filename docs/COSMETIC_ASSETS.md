# Cosmetic asset management (Owner guide)

Shop art (avatars, frames, nameplates, titles and the later types) is managed in the CMS and delivered from a public,
content-addressed CDN, so new art reaches existing app builds without a store release. Design:
[ADR 0029](adr/0029-cosmetic-asset-delivery.md). Tasks: ASSET-01 to ASSET-17 in [TASKS.md](TASKS.md). Section numbers
follow the Owner's specification v2 (2026-12-17), so code comments that cite a section point here.

## 1. Status

- Everything is behind `flags.cosmeticAssets` (default **off**). With the flag off, players see exactly what they saw
  before: bundled art and icon or text fallbacks.
- Code, CMS schema and tests are done for ASSET-01 to ASSET-16. The Owner accepted ADR 0029, signed off §10.3 and §10.4
  and approved ASSET-17 on 2026-12-17. ASSET-17 is partly done: the audio masters are gone; removing `art/output/`
  still waits for the art import and the restore drill (§17).
- Nothing outside the repository has been created or changed: no R2 bucket, DNS record, Cache Rule, secret or hosted
  migration. Those are the Owner steps in §12.

## 3. Owner workflow (CMS labels in 繁體中文)

1. **外觀素材** (`ka_cosmetic_assets`): create a row, pick the type, enter the 素材代碼 (`<type>-<name>`, for example
   `avatar-corgi-classic`) and upload the 原圖 at the registry master size (§4). Animated types also need their sprite
   sheet in `extra_sources`; emote packs need one source per sticker.
2. The rendering queue makes every WebP size within about a minute. 處理狀態 moves 排隊中 → 處理中 → 完成, and
   大小報告 compares each file with its target, warning size and hard limit. A failure explains itself in 處理結果
   (zh-TW). To render again after a fix, tick 重新處理 and save.
3. Fill in 授權紀錄 (`rights_ref`, a row of [ASSET_RIGHTS.md](ASSET_RIGHTS.md) or a licence reference) and set the
   status to approved. Approval needs a finished render, no file over its hard limit and a rights record. An approved
   version can no longer change; to change the art, press 建立新版本.
4. **造型館外觀物品** (`ka_shop_items`): pick the approved 外觀素材版本 of the same type. The asset code fills in by
   itself.
5. Publish a release as usual. The **發布預覽** lists new asset versions, art swaps on items players already own (with
   owner counts), items going on or off sale, total bytes, and items of types the app cannot draw yet (§10.4). A swap
   on an owned item makes the release high-risk (§10.4).

**Many pictures at once:** open **題目匯入**, upload one zip in 「圖檔包或逛三園題庫包」 and save. The zip holds `manifest.json`
(`{ rights_ref, items: [{ asset_id, type, name, source, extras?: [{ id, file }], render? }] }`) and the WebP or PNG masters
it names. Every item becomes a draft version and is rendered by the queue; the same zip again adds nothing. When the queue is
done, tick 「全部商品與玩法上架」: finished versions are approved and put on their shop items (`src/art-pack.js`).

## 4. Type registry

One source of truth: `packages/shared/src/cosmetics/registry-data.ts`. It lists the 11 types, master sizes, the WebP
variants each type gets, hard byte limits, which payload uses which variant, render parameters and whether the app
draws the type yet (`renderedByClient`). `tools/cosmetics/sync-registry.mjs` writes the CMS and app copies; tests fail
when they differ. Master sizes: avatar, frame and bundle 1024×1024; nameplate 1200×240; title and emote pack 512×512;
profile and battle backgrounds 1080×1920; VS banner 1200×480; answer effect 512×512 plus a sprite sheet; victory
animation 768×768 plus a sprite sheet.

## 5. Storage

- **Public art**: R2 bucket `quizman-cosmetics` behind `https://quizman-cdn.codegi.org` (binding `COSMETIC_BUCKET`).
  Object key `<sha256>.webp`, `Cache-Control: public, max-age=31536000, immutable`. The API checks size, dimensions and
  the hard limit on upload; question media never goes to this bucket and cosmetic art never goes to the media bucket.
- **Masters** stay in the CMS bucket `quizman-cms-media`.
- **Archive** of revoked files: `cosmetic-archive/<sha256>.webp` in the private media bucket (§7).

## 6. Delivery to the app

- A response that carries cosmetics names the CDN base once (`cdn`), and each item carries
  `art: { av, f: { <variant>: <sha256> }, render? }`. The app builds `${cdn}/${sha}.webp` and accepts only an https base
  on an allowlisted host.
- Variants per endpoint: `/v1/shop/catalog` and `/v1/shop/rotation` carry `list`; `/v1/shop/items/:itemId/art` carries
  `detail` and `equipped` with render parameters; `/v1/me/equipment` and `/v1/me/wardrobe` carry `equipped` (and
  `list` for the wardrobe grid). Realtime match messages never carry art.
- Opponent cosmetics (`flags.opponentCosmetics`, default off): room and queue tickets carry the player's equipped
  look item ids (`avatar`, `frame`, `nameplate`, `title`, `emote_pack`) of the active release; the room keeps them per
  player and lists them in `LOBBY` as `looks`. The app resolves the other players' ids through
  `GET /v1/cosmetics/looks?items=<id,...>` (at most 64 ids, look types of the active release only; `equipped` and
  `match` variants, plus `detail` for emote packs). Ids only travel over the socket, never URLs or art. While the flag
  is off the tickets carry nothing and the route answers `FEATURE_UNAVAILABLE`, so opponents keep the plain look.
- An animated type sends its still next to its sheet for `equipped`: the app plays a worn effect only when it has both.
- `art` is left out when the flag is off, the item has no asset version, the version is revoked, the type is not drawn
  by the app yet, or the app did not send `X-Client-Version` or is older than the version's minimum.
- Download policy in the app: nothing is fetched for items that are not on screen; the next shop page is prefetched
  only when 在行動網路下預先載入 is on and 省流量模式 is off (the app cannot tell Wi-Fi from mobile data without a new dependency, so every
  connection is treated as metered).

## 7. Revocation (rights complaint)

Use this when someone complains that an asset infringes their rights. Players keep the item; only the art disappears.

1. In **後台操作申請** (`ops_admin_requests`) create a request with action `cosmetic_revoke`, the asset row as target
   and the reason (for example the complaint reference). Only the Owner can do this.
2. The server preview (影響預覽) shows the version, the items that use it in the active release, how many live
   accounts own and equip them, how many files it has and how many are shared with other versions. Confirm in
   **Owner 確認** with the code shown (single-owner confirmation level).
3. After confirmation the art is gone from every API response at once in the worker that ran it and within 60 seconds
   everywhere else. Then the files are handled: each file no other active version uses is copied to the archive,
   checked, and deleted from the public bucket; shared files stay. If `CF_CACHE_PURGE_TOKEN` and `CF_ZONE_ID` are set,
   the CDN cache is purged for exactly those URLs on `quizman-cdn.codegi.org`; otherwise the URLs are listed so the
   Owner can purge them by hand. The outcome is written to the asset row (`revoke_storage`, shown as 最近一次下架或恢復時的檔案處理) and to the audit log.
4. If the storage step could not finish (bucket not bound, a copy failed), nothing is deleted and it can be run again
   with `POST /internal/admin/cosmetics/storage-sync` (Owner only, from the CMS). It is safe to repeat.
5. To undo, request `cosmetic_unrevoke`: the archived files are copied back with the immutable cache header and the art
   returns. Ownership and equipment were never touched.

## 9. Bundled assets

Only free default items are bundled in the app (`apps/mobile/assets/cosmetics-default/`, listed with sha256 and size in
`apps/mobile/assets/BUNDLED_MANIFEST.json`; `node apps/mobile/scripts/bundled-manifest.mjs --check` runs in CI). Bundled
art is the first fallback when server art is missing or revoked.

## 10. Behaviour

- **10.1 Versioning.** Each row is one immutable version; a new version gets the next number.
- **10.2 On sale.** Only approved versions of a type the app draws can go on sale.
- **10.3 Retiring** (**Owner sign-off pending**). A retired item stays with its owners and stays equippable after later
  releases; nobody can buy it.
- **10.4 Changing the art of an owned item** (**Owner sign-off pending**). The release preview lists every swap with
  its owner count, and such a release takes the high-risk path. In single-owner mode that is an authenticator code with
  no waiting period; with several approvers it needs two approvals.
- **10.5 Deleting.** Approved or retired versions are never deleted; a draft only when no shop item uses it.
- **10.6 Rendering queue.** One job at a time, a 2-minute lease renewed every 30 seconds, up to 3 attempts with
  back-off for errors that may pass, an immediate failure with a zh-TW note for a wrong size or an over-limit file, and
  a stale run can never overwrite a newer job.

## 12. Owner gates and setup

Status: on 2026-12-17 the Owner reported that the main bucket and the CDN domain exist, stored the purge token as a
Cloudflare secret, set `CF_ZONE_ID` and enabled the main `COSMETIC_BUCKET` binding (commit `2926469`). The Cache Rule
and the test bucket were not confirmed, and this session could not reach `quizman-cdn.codegi.org` to check. Every other
step below is still open. Steps in order:

1. Accept ADR 0029 and sign off §10.3 and §10.4. Done by the Owner on 2026-12-17.
2. Cloudflare dashboard, without touching zone-wide settings or any Songla record:
   - create the R2 bucket `quizman-cosmetics` (and `quizman-cosmetics-test` for the drill);
   - connect the custom domain `quizman-cdn.codegi.org` to it and keep the r2.dev URL disabled;
   - add a Cache Rule for `quizman-cdn.codegi.org`: eligible for cache, respect origin cache headers;
   - optional: an API token with only Zone → Cache Purge on `codegi.org`, saved as the `quizman-api` secret
     `CF_CACHE_PURGE_TOKEN`, plus the zone id as `CF_ZONE_ID`. Without them a revocation lists the URLs to purge.
3. Enable the `COSMETIC_BUCKET` bindings in `services/api/wrangler.toml`: `env.main` is done (`2926469`); the
   `env.test` block stays commented until `quizman-cosmetics-test` exists.
4. Apply migration `0056_cosmetic_asset_versions.sql` to the hosted game database after a backup. The API works without
   it: art is simply never sent.
5. Confirm `DIRECTUS_LICENSE_KEY`.
6. Turn on `flags.cosmeticAssets` in the CMS settings (high-risk, confirmation level).
7. Approve `rights_ref` per asset and keep supplier originals somewhere outside Cloudflare too.
8. Run the restore drill (§16) before approving ASSET-17.

## 14. Config keys

| Key                          | Default                          | Notes                                                                          |
| ---------------------------- | -------------------------------- | ------------------------------------------------------------------------------ |
| `flags.cosmeticAssets`       | `false`                          | high-risk                                                                      |
| `cosmetics.cdnBaseUrl`       | `https://quizman-cdn.codegi.org` | https on an allowlisted host only; high-risk group                             |
| `cosmetics.prefetchNextPage` | `true`                           | the app still asks the player (在行動網路下預先載入)                           |
| `cosmetics.budgets`          | registry defaults                | target and warning sizes per type and variant; can never exceed the hard limit |

## 15. Bulk import (`tools/cosmetics/import.mjs`)

```sh
DIRECTUS_URL=https://<cms> DIRECTUS_TOKEN=<your own CMS token> \
  node tools/cosmetics/import.mjs art/manifest.json --dry-run --with-shop-items
```

- Uses your own CMS token from the shell, never the publish-signing secret or R2 keys. Creates drafts only and never
  approves anything; the rendering queue makes the files.
- Safe to run again: each master is keyed by asset id and sha256, so a second run creates nothing and an interrupted
  run reuses what it uploaded. `--with-shop-items` creates draft shop items without prices unless `--prices` gives
  them. Draft shop items are not linked to versions, because only approved versions can be linked.
- Dry run of `art/manifest.json` (2026-12-17, offline): 196 items, 62 importable, 112 not shop cosmetics (topic
  covers, survival art, badges), **22 need a raster master**: 12 titles at 512×512, 6 answer effects at 512×512 and 4
  victory animations at 768×768. Their sources are SVG, which the CMS image transform cannot read. Render them to PNG
  at those sizes, put them in a folder as `<artId>.png`, and pass `--masters <folder>`.
- The asset ids of six types gain their type prefix (for example `emote-pack-x` becomes `emote_pack-x`), because CMS
  asset ids must start with their type. VS banner avatar slot sizes are inferred from the art and should be checked.

## 16. Backup

The local daily backup has a `cosmetics` target that mirrors every published derivative, archived file and master,
sha256-verified and incremental, and `restore-cosmetics` reproduces them in a test bucket. Details and evidence:
[DISASTER_RECOVERY.md](DISASTER_RECOVERY.md#cosmetic-art-backup-and-restore-drill-asset-16).

## 17. Repository cleanup (ASSET-17, approved 2026-12-17, partly done)

Done:

- `tools/audio/out/*.wav` (47 files, 6.8 MB) removed from `main` without rewriting history and ignored from now on. A
  fresh `python3 tools/audio/synth.py` run reproduced all 47 masters byte for byte against the removed files, and
  `--check` matched all 47 cues in the app manifest.
- The app icon master already lives in `art/brand/quizman-icon-source.jpg`.

Still blocked, in this order:

1. Import the 196 items (§15) into the hosted CMS and approve them. This needs migration 0056 on the hosted game
   database, the Directus licence check and the 22 raster masters.
2. Pass the §16 restore drill. It needs the `quizman-cosmetics-test` bucket, which does not exist yet.
3. Then remove `art/output/**` and `art/manifest.json`. `art/manifest.json` is also read by the question bank tools
   (`tools/question-bank`: category art ids, AI draft checks), the registry size test, the mobile bundled-asset
   manifest and the import tool, so those move to a small fixture or to the CMS in the same change.

Removing `art/output/` before steps 1 and 2 would leave the import with only git history as its source, which is what
the drill is meant to prevent, so it is not done yet.

## 18. Deviations from the specification

| Specification                        | Implemented                                                                    | Why                                                                                |
| ------------------------------------ | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| Migration 0053, access file 0009     | `0056_cosmetic_asset_versions.sql`, `0011_cosmetic_assets.json`                | the numbers were taken                                                             |
| `KI-SHOP-03`                         | KI-SHOP-04                                                                     | taken                                                                              |
| `title` not drawn yet                | `title` is the first enabled type (ASSET-15)                                   | the checklist's first type                                                         |
| `cosmetics.cdnBaseUrl` in group shop | the whole `cosmetics` group is high-risk                                       | one group per config section                                                       |
| API read-only on versions            | `ka_api` may also INSERT versions                                              | the API writes them at publish                                                     |
| Purge token only                     | `CF_ZONE_ID` is needed too                                                     | the purge API takes the zone id                                                    |
| Wi-Fi-only prefetch                  | every connection treated as metered; the player opts in                        | detecting Wi-Fi needs a new dependency (not added)                                 |
| File check before publish            | the file check runs inside the publish transaction                             | no window between check and publish                                                |
| Revocation within 60 s               | immediate in the worker that ran it, ≤ 60 s elsewhere                          | per-worker cache                                                                   |
| Storage handled with the revoke      | storage runs after the commit; a repeatable route exists                       | R2 is not transactional                                                            |
| Shared-hash rule                     | a hash shared only with a CMS draft is not protected                           | drafts are not in the game database; the release file check catches a missing file |
| Owner art-swap wait                  | single-owner high-risk path uses the authenticator code with no 30-minute wait | V7 §3 single-owner cooldown is 0                                                   |
| Signed backup index                  | checksum manifest                                                              | the backup tooling has no signing key                                              |
| Batch re-render                      | refused; re-render one row at a time                                           | keeps the single-job queue simple                                                  |
