# Cosmetic Collections & Entitlement Separation (V5 Part B)

## Extensible Cosmetic Types (B04, B05)

`COSMETIC_TYPES` in `packages/shared/src/theme-manifest.ts` supports:
`AVATAR`, `AVATAR_FRAME`, `NAMEPLATE`, `TITLE`, `HOME_THEME`, `PROFILE_BACKGROUND`, `FRIEND_ROOM_THEME`, `BATTLE_STAGE_THEME`, `VICTORY_ANIMATION`, `CORRECT_ANSWER_EFFECT`, `COUNTDOWN_STYLE`, `MASCOT_OUTFIT`, `UI_SOUND_PACK`, `LOADING_THEME`.

- Approved Phase 2 Avatar Frames (200) and Nameplates (200) remain untouched with original hashes intact.
- No cosmetic alters question readability, answer hints, timers, speed bonuses, ranked fairness, or economy multipliers.
- Friend Room Themes equipped by the host display for room guests without granting permanent ownership; players can disable others' motion effects via reduced-motion / hide-others-effects preferences.

## Permanent vs. Club Entitlement Separation (B02, B06)

- `shop.cosmetic_entitlements_v5` stores `grant_kind IN ('PERMANENT', 'CLUB_ACCESS')` with primary key `(user_id, item_id, grant_kind)`.
- `resolveEffectiveCosmeticAccess` (`services/api/src/services/cosmetic-collections.ts`) guarantees that expiring `CLUB_ACCESS` NEVER revokes a `PERMANENT` purchase, and delisted items remain permanently usable by owners.
- All purchases reuse the existing wallet, inventory, RevenueCat, and append-only ledger — zero second economy.

## Collection Bundle Pricing & Anti-Duplicate Charge (B04)

- `quoteCollectionBundle` inspects each player's permanent entitlements before quoting:
  - Already-owned items are listed in `alreadyOwnedItemIds` and excluded from `itemsToGrant`.
  - If all items are already owned, `purchasable: false` (`reason: 'ALL_OWNED'`) prevents duplicate charging.
  - Partial ownership applies the CMS-configured `ownedDiscountPolicy` (`PROPORTIONAL`, `FIXED_CREDIT`, or `NONE`).
  - Gated behind `flags.cosmeticCollections` (default `false`).
