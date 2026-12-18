# Operations-ready (2026-12-18)

What the operations-ready request added, where each part is documented, and what is still open. Decision record:
ADR 0034. Everything new is off or in draft until the Owner switches it on in the CMS.

| Part               | What it is                                                                                  | Documented in                           | Switch                     |
| ------------------ | ------------------------------------------------------------------------------------------- | --------------------------------------- | -------------------------- |
| §1 Achievements    | 51 achievements in the CMS (16 original ids kept), rewards claimed once, app page and toast | `ACHIEVEMENTS.md`                       | `flags.achievementRewards` |
| §2 Titles          | 40 titles, sold or earned, CMS-managed                                                      | `ECONOMY_CATALOG.md`                    | CMS drafts                 |
| §3 Missions        | 3 daily and 3 weekly, server-settled, chests, home entry and red dot                        | `MISSIONS.md`                           | `flags.missions`           |
| §4 Pricing         | price table by type and rarity, bundles at about 75 %                                       | `ECONOMY_CATALOG.md`                    | CMS drafts                 |
| §5 Cosmetic types  | every registered type drawn, with preview and a reduced-motion fallback                     | `COSMETIC_TYPE_ENABLEMENT.md`           | none                       |
| §6 Shop            | sections, 已擁有, try-on, purchase confirmation, low-balance path; real discounts only      | `ECONOMY_CATALOG.md`                    | `flags.shopRotation`       |
| §7 Announcements   | home banner, once-per-player login popup, 5 launch drafts                                   | `ANNOUNCEMENTS.md`, `LAUNCH_CONTENT.md` | CMS drafts                 |
| §8 UI and tablets  | centred content column on tablets, `supportsTablet`                                         | `DESIGN_SYSTEM.md`                      | none                       |
| §9 Sign-in and ads | real results of what could be checked here, and the device list                             | `AUTH_VERIFICATION.md`                  | —                          |
| Opponent looks     | other players' avatar, frame, nameplate, title and stickers in rooms and duels              | `COSMETIC_ASSETS.md` §6                 | `flags.opponentCosmetics`  |
| §10 Launch content | flags table, counts, welcome mail and QUIZMAN2027 field values                              | `LAUNCH_CONTENT.md`                     | CMS drafts                 |

Storage: migration 0060 (`content.release_catalogs`, `game.achievement_claims`, `game.mission_boards`,
`game.mission_progress`, `game.mission_events`, `game.player_counters`, new columns on shop items and announcements).
Applied to the hosted game database on 2026-12-18 (`DEPLOYMENT_GATES.md`).

Economy model: `pnpm simulate` writes `reports/operations-economy.md`. Normal player 320 柯基幣 a day (target 300–450);
heavy player 1,108 (target at most about 800, open Owner decision).

Open items that need devices or Owner decisions are listed in `OWNER_ACTION_REQUIRED.md` and
`RELEASE_COMPLETION_MATRIX.md`.
