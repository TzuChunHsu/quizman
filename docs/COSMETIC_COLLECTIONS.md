# Cosmetic Collections & Entitlement Separation (V5 Part B)

## Extensible Cosmetic Types (B04, B05)

`COSMETIC_TYPES` in `packages/shared/src/theme-manifest.ts` supports:
`AVATAR`, `AVATAR_FRAME`, `NAMEPLATE`, `TITLE`, `HOME_THEME`, `PROFILE_BACKGROUND`, `FRIEND_ROOM_THEME`, `BATTLE_STAGE_THEME`, `VICTORY_ANIMATION`, `CORRECT_ANSWER_EFFECT`, `COUNTDOWN_STYLE`, `MASCOT_OUTFIT`, `UI_SOUND_PACK`, `LOADING_THEME`.

- Approved Phase 2 Avatar Frames (200) and Nameplates (200) remain untouched with original hashes intact.
- No cosmetic alters question readability, answer hints, timers, speed bonuses, ranked fairness, or economy multipliers.
- Friend Room Themes equipped by the host display for room guests without granting permanent ownership; players can disable others' motion effects via reduced-motion / hide-others-effects preferences.

## Permanent vs. Club Entitlement Separation (B02, B06)

- Permanent ownership belongs exclusively to `economy.inventory`; the existing `economy.club_passes` determines Club eligibility. No separate permanent entitlement table is created.
- `resolveEffectiveCosmeticAccess` (`services/api/src/services/cosmetic-collections.ts`) guarantees that expiring `CLUB_ACCESS` NEVER revokes a `PERMANENT` purchase, and delisted items remain permanently usable by owners.
- All purchases use the existing wallet, inventory, equipment, orders and append-only ledger. Separate V5 collection tables are not required; use the existing shop bundle catalog. The optional collection quote helper is not a separate purchase path.

## Collection Bundle Pricing & Anti-Duplicate Charge (B04)

- `quoteCollectionBundle` inspects each player's permanent entitlements before quoting:
  - Already-owned items are listed in `alreadyOwnedItemIds` and excluded from `itemsToGrant`.
  - If all items are already owned, `purchasable: false` (`reason: 'ALL_OWNED'`) prevents duplicate charging.
  - Partial ownership applies the CMS-configured `ownedDiscountPolicy` (`PROPORTIONAL`, `FIXED_CREDIT`, or `NONE`).
  - Gated behind `flags.cosmeticCollections` (default `false`).
