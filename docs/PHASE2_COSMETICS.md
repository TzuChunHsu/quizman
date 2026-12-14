# Phase 2 cosmetic intake and rendering

Task IDs: T06-01, T06-03 and T06-04. The owner supplied a 600-item asset manifest, a matching commercial sheet, and 59 ZIP archives. The 18 original avatar IDs, 12 frame IDs and 10 nameplate IDs are present. Changing art for an existing ID does not change inventory or equipment ownership.

## Evidence from the supplied batch

| Package           | Items | Derivatives | Intake result                                                                                                          |
| ----------------- | ----: | ----------: | ---------------------------------------------------------------------------------------------------------------------- |
| Avatars           |   200 |         600 | All 600 match the supplied SHA-256 and byte length.                                                                    |
| Frames            |   200 |         600 | All 600 archive images exist. Their lengths and SHA-256 values differ from the supplied manifest.                      |
| Nameplates        |   200 |       1,200 | All 1,200 exist and lengths match. The manifest does not provide reference SHA-256 values for them.                    |
| Optional stickers |    60 |         120 | Ten named sets are present, outside the 600-item manifest. They need their own reference manifest and catalog entries. |

The 59 archives total about 194 MB and are staged outside the Git repository. An older 203-item manifest does not match the overlapping derivatives in this delivery. The signed-off frame package or a corrected manifest is required before release. Computing hashes from these same archives does not independently confirm their intended versions.

## Local verification and staged import

Run below with the original ZIP directory and both JSON files. The script reads archives directly, rejects malformed paths, repeated filenames and invalid image signatures, and compares each derivative's documented path, dimensions, size and hash where available.

```sh
python3 tools/art/shop_seed.py --phase2 \
  tmp/phase2/manifest_600_complete.json tmp/phase2/seed_items_600_priced.json tmp/phase2/archives \
  --draft-output tmp/phase2/quizman-phase2-draft-catalog.json
```

The local draft output has 600 rows. The supplied prices are preserved for sale items. Seven zero-price entries use the catalog's existing default entitlement representation, which does not create purchase quotes. The starter-frame row remains a draft and carries no standalone price. The opt-in `--approved-output` refuses to produce approval-ready imports when a reference hash is absent or mismatched. Directus uses `approved` to include an item in a release; the game only presents approved rows once that release is activated.

The regular startup seed and its existing production rows remain governed by their current editorial process. The generator refuses to delete modified or externally supplied files under aggregate cosmetic output directories. Keep offline approval drafts and downloaded source renders out of the CMS runtime bundle.

## Mobile delivery and rollback

- The shop loads the small matching image, offers try-on, and keeps purchases behind its existing quote confirmation. Equipment changes are read through a scoped authenticated endpoint.
- The profile and the signed-in player's duel side layer the centered avatar under its frame. The avatar diameter is 78.125% of the frame when present. Nameplate art uses the full asset in the profile, with live text on the left, and the small preview in the duel and shelf.
- After verification, export approved derivatives to the existing public cosmetic delivery origin under an immutable versioned prefix, separate from private media. The release-specific HTTPS prefix is supplied by `EXPO_PUBLIC_COSMETIC_CDN_URL`. The mobile client constructs only type-matched asset paths from catalog IDs. It preserves the icon and text fallbacks when the prefix or files are unavailable.
- Keep the previous prefix and catalog release for rollback. Replace the configured prefix and activate the verified previous catalog through the existing publishing workflow. The equipment query adds no migration and uses the active release's existing shop projection.

No R2 assets were uploaded, no pricing was applied to the live catalog, and the optional sticker sets have not been registered as shop packs.
