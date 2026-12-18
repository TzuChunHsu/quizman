# Launch content (operations-ready §10)

Everything below is a draft. Nothing reaches players until the Owner approves the CMS rows and publishes a release,
turns on a flag, or sends a campaign. Counts come from `infra/directus/schema/seed-items.json`, written by
`pnpm catalog:seed` from `packages/shared/src/catalog-seed.ts`.

## Flags for the first release

Defaults are in `packages/shared/src/config/schema.ts`; each flag is a `ka_config#flags` field.

| Flag                 | Default | Recommendation for launch | Why                                                                                                                                                                                |
| -------------------- | ------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `customRedeem`       | off     | On at launch              | Needed for QUIZMAN2027. Each campaign still has its own budget, window and per-player limit, and starts as a draft.                                                                |
| `customRedeemIos`    | on      | Keep on                   | Owner decision 2026-12-18. Turn off at once if App Review objects; the iOS entry and route disappear on the next request.                                                          |
| `paidRename`         | off     | Off for the first weeks   | The free first change is enough at launch; set the price before turning it on.                                                                                                     |
| `shopRotation`       | on      | Keep on                   | The daily shelf draws from 55 rotation items (rare and epic, rotation weight set). Daily discounts are 0 % until the Owner sets them, so no price is shown as reduced before then. |
| `missions`           | off     | On after migration 0060   | Server-authoritative boards; guests earn 柯基幣 and 靈感 but never 汪鑽.                                                                                                           |
| `achievementRewards` | off     | On after migration 0060   | Players who unlocked an achievement earlier can still claim its reward once.                                                                                                       |

## Catalog counts (seed drafts)

| Content                           | Count                  | Target (§10) |
| --------------------------------- | ---------------------- | ------------ |
| Shop rows                         | 124                    |              |
| Buyable items (excluding bundles) | 86                     | at least 60  |
| Bundles                           | 2 (660 and 450 汪鑽)   | 2            |
| Daily rotation pool               | 55                     |              |
| Titles                            | 40                     | about 40     |
| Achievements                      | 51                     | about 50     |
| Daily missions                    | 22                     | at least 20  |
| Weekly missions                   | 13                     | at least 10  |
| Announcements                     | 5                      | 5            |
| Starter pack, monthly card, 汪鑽  | 1, 1, 5 store products | see below    |

Buyable item types: 16 avatars, 13 titles, 10 frames, 10 home themes, 8 nameplates, 6 profile backgrounds, 6 VS
banners, 6 answer effects, 4 emote packs, 4 battle backgrounds and 4 victory animations. 幾何霓虹柯基 is the starter
pack frame and is not sold alone.

Store products are unchanged (`docs/ECONOMY_CATALOG.md`): 破冰首儲包 NT$33, 俱樂部月卡 NT$120, and 汪鑽 100 / 330 /
600 / 1,250 / 2,700. They are sold only after the store, RevenueCat and `ka_store_skus` mappings are verified.

## Announcements (seeded as CMS drafts)

| Title                | Shown as                         | Button   |
| -------------------- | -------------------------------- | -------- |
| 考考你正式上線！     | Pinned, home banner, login popup | none     |
| 新手指南：三分鐘上手 | Pinned                           | 經典模式 |
| 每日與每週任務登場   | List                             | 任務     |
| 商店新品上架         | Home banner                      | 商店     |
| 兌換碼怎麼用？       | List                             | 兌換碼   |

The launch notice and the redemption notice give the support address hello@codegi.org. The login popup needs an
end time; the draft ends on 2027-03-31 and the Owner moves it to about two weeks after the launch date.

## Welcome mail (enter in ka_mail_campaigns; not seeded)

Mail campaign rows are not seeded because saving one sends the draft to the game server. Enter this row by hand when
the launch date is known.

| Field              | Value                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------- |
| kind               | EVENT_REWARD（活動獎勵）                                                                    |
| title              | 歡迎來到考考你！                                                                            |
| body               | 謝謝你加入考考你！這是給新同學的見面禮，祝你每一題都答對。有問題請寫信到 hello@codegi.org。 |
| coins / credits    | 500 / 5                                                                                     |
| gems               | 0                                                                                           |
| reward_items       | `["title-welcome"]`（稱號「新生報到」）                                                     |
| audience           | COHORT（已綁定玩家）                                                                        |
| cohort_joined_from | launch date                                                                                 |
| audience_cutoff    | the same date as expires_at                                                                 |
| starts_at          | launch date                                                                                 |
| expires_at         | launch date + 90 days                                                                       |
| budget_coins       | for example 5,000,000 (10,000 players)                                                      |
| budget_credits     | for example 50,000                                                                          |

Mail visibility is evaluated when a player opens the mailbox, and the audience includes accounts created up to
`audience_cutoff`. A cutoff at the expiry date therefore reaches players who sign up after the mail is sent. Guests
are not in a COHORT audience: a guest sees it after binding an account (the account keeps its creation date), which
keeps new guest IDs from farming it. A
player who signs up near the expiry date has less time to claim it.

## QUIZMAN2027 redemption campaign (enter in ka_redeem_campaigns; not seeded)

| Field                  | Value                                                |
| ---------------------- | ---------------------------------------------------- |
| code_type              | PUBLIC                                               |
| purpose                | EVENT                                                |
| title                  | 2027 新年快樂                                        |
| public_code            | QUIZMAN2027 (typed at save; never stored in the CMS) |
| coins / credits / gems | 200 / 3 / 10                                         |
| per_player_limit       | 1                                                    |
| min_account_age_hours  | 24                                                   |
| total_limit            | 3,000                                                |
| starts_at / ends_at    | the chosen start / start + 1 month                   |
| budget_coins           | 600,000                                              |
| budget_credits         | 9,000                                                |
| budget_gems            | 30,000                                               |

Guests cannot redeem codes at all; they are asked to bind an account first. The campaign stays DRAFT until the Owner activates it, and
`flags.customRedeem` must be on.

## Rename

The paid rename defaults are already set (`shop.rename`), and the flag stays off.
