# ADR 0034: Operations-ready content: published catalogs, reward claims, missions and announcement placement

Status: accepted (Owner operations-ready request, 2026-12-18). Ships dark: `flags.missions` and
`flags.achievementRewards` default to off; migration 0060 is applied to the hosted game database (additive, recorded in
`docs/DEPLOYMENT_GATES.md`). All launch content is seeded as CMS drafts.

## Context

Achievements, titles and their rewards were hard-coded in `packages/shared`, so the single Owner could not add or
change them without a code release. There were no daily or weekly goals, announcements could not be placed on the
home screen or shown once at launch, and several cosmetic types could be published but were not drawn by the app, so
they could not be sold. The Owner asked for all of it to be operable from the CMS, with no pay-to-win, no gacha, no
fake discounts and no countdown pressure.

## Decision

1. **Catalogs travel with the release.** Achievements (`ka_achievements`) and the mission pool (`ka_missions`) are
   published in the release manifest and stored in `content.release_catalogs`, immutable like the rest of a release.
   A release without a row keeps the built-in definitions. The 16 original achievement ids can never be removed and
   keep their conditions.
2. **Rewards are claimed, not pushed.** `game.achievement_claims` (append-only) holds one row per player and
   achievement; payment goes through the existing ledgers with source `ACHIEVEMENT` and a per-player source id, so a
   replay pays nothing. Players who unlocked an achievement before rewards existed can claim later. Guests never
   receive 汪鑽: their gem part waits until they link an account.
3. **Missions are server-authoritative.** A deterministic board per Taipei day and ISO week
   (`game.mission_boards`), progress only from settled games and verified server events (`game.mission_events` keeps
   each event once), lifetime counters for metrics that `player_stats` does not hold (`game.player_counters`).
4. **Unlock-only items.** Shop rows can be unlock-only (no price, never on a shelf) and list their acquisition
   channels, so every cosmetic type can be both sold and earned.
5. **Announcement placement.** `home_banner` and `popup` (once per player, needs an end time) on announcements, and
   four more in-app destinations.
6. **Every registered cosmetic type is drawn.** The "cannot be sold yet" validation stays in place for any future type
   that the app does not draw.

## Consequences

- No new dependency and no new paid service.
- Config: group `missions` and flags `missions` and `achievementRewards`, each in `schema.ts`, `registry.ts` and the
  CMS config group choices; covered by `pnpm config:coverage`. Achievement rewards themselves are content
  (`ka_achievements`), not config.
- The model in `reports/operations-economy.md` puts a heavy player above the 800 柯基幣 a day target, mostly from
  ranked rewards and ads that existed before; bringing it down is an Owner decision on existing values
  (`docs/ECONOMY_CATALOG.md`).
- Rollback: switch the two flags off. The tables stay; code without them falls back to the built-in achievements and
  answers missions with `FEATURE_UNAVAILABLE` (`schema-caps.ts`).
