# Topic management, covers and discovery

Owner addendum 2026-12-11 ([specification](specifications/OWNER_ADDENDUM_2026-12-11_TOPICS_ANALYTICS.md)), §1–4, §9, §11.
Analytics (§5–8, §10) is described in [ANALYTICS_METRICS.md](ANALYTICS_METRICS.md); status in the NEW-ANALYTICS rows of
[REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md).

## What a topic carries

A topic is edited in Directus (`ka_topics`) and reaches players only through a signed release manifest. The fields
added on 2026-12-11 are optional in the manifest, so releases published before then keep their hashes and still
validate:

| Manifest field             | Directus field    | Rule                                                                                  |
| -------------------------- | ----------------- | ------------------------------------------------------------------------------------- |
| `coverMediaVersionId`      | `cover`           | 16:9 (ratio 1.70–1.85), 640–2048 px wide, an approved `ka_media` row in this manifest |
| `coverThumbMediaVersionId` | `cover_thumb`     | 240–800 px wide, same ratio; only with a cover. Without it the app uses the cover     |
| `featuredRank`             | `featured_rank`   | 1–20; lower is shown first under 推薦                                                 |
| `showPlayCount`            | `show_play_count` | Default on. Off hides the public player count                                         |
| `showPassRate`             | `show_pass_rate`  | Default off. Pass rate stays admin-only until analytics ships and the Owner opts in   |

`coverProblems()` in `services/api/src/services/releases.ts` rejects a release whose cover breaks these rules, so a
bad image never reaches players. The Directus manifest builder only takes `ka_media` rows with status `approved`, and
an unapproved cover is left out (the app then draws its default cover) instead of failing the whole release.

Migration `0021_topic_presentation.sql` stores the fields per release in `content.release_topics` (with a foreign key
to `content.media_versions`). Rolling back to an earlier release therefore also rolls back covers and featured slots:
this is tested in `topics.db.test.ts`.

### Cover images

- Files are content-addressed (`<sha256>.webp`) and immutable, so changing a cover means a new media row and a new
  release, and a cached old file can never show the wrong picture.
- Players get short-lived signed links (`/v1/media/:key?exp&sig`). The expiry is bucketed to 6 hours so the same link is
  reused and the image cache stays warm.
- The app falls back to a drawn station-sign cover when a topic has no cover or the image fails to load. With 省流量模式
  lists show no pictures and the detail page loads the small thumbnail instead of the full cover.
- Alt text comes from `ka_media.alt` and must not give away an answer. Rights are recorded in `ka_media.rights_ref`
  ([ASSET_RIGHTS.md](ASSET_RIGHTS.md)).
- Deleting: published media versions are immutable (`content.forbid_content_mutation`) and referenced by release rows,
  so a cover is retired by publishing a release without it, never by deleting the file. Deleting the `ka_media` row in
  Directus only affects the next manifest.

### Uploading a cover (NEW-TOPIC-02)

1. In Directus, create a `ka_media` row: 類型 = 主題封面, upload the original to `source` (JPG, PNG or WebP), write the alt
   text and the rights record. The 16:9 crop of the original must be at least 640 px wide.
2. The `ka-publish` hook asks Directus's own asset service (sharp, no extra dependency) for a WebP at 1280×720, or the
   largest 16:9 size up to that, and a 480×270 thumbnail. It crops around the file's focal point and lowers the quality
   (82 → 72 → 62) until each file is under 450 KB. Question images (類型 = 題目圖片) keep their ratio and are scaled down to
   fit 1600 px.
3. Each file goes to `POST /internal/media`, signed with the CMS publish secret. The API accepts only still WebP up to
   1 MB and 4096 px, and only from active CONTENT, OPS or OWNER staff (`directus_users.ka_staff_id`). It stores the
   file as `<sha256>.webp` and writes `media.upload` to `ops.audit_log`. Uploading the same file twice stores it once.
4. The row gets the key, hash, size and a note (`process_note`, e.g. 「1280×720 WebP，94 KB」, or the reason it failed)
   and goes back to `pending`. The thumbnail is a second row (類型 = 封面縮圖) linked from `thumb`. It copies the cover's
   status, alt text and rights record, so approving the cover approves both.
5. Moving the focal point or cropping in Directus's image editor changes the file. The hook renders every row that
   uses it again, and those rows return to `pending`.
6. Point the topic's `cover` at the row. A release takes the explicit `cover_thumb` if set, otherwise the cover's
   thumbnail, and never a thumbnail without an approved cover.

The hook and its pure parts are in `infra/directus/extensions/ka-publish/src/media.js` (tests in `media.test.js`); the
API side is `services/api/src/services/media.ts` and `src/lib/webp.ts` (tests in `media.db.test.ts`, `unit.test.ts`).
It was run end to end against Directus 12.7.0 in Docker and the local API on 2026-12-11: upload, re-render after a
focal-point change, status mirroring and audit rows.

## Formats come from the real question pool

The app never trusts a topic's declared answer modes. `publicTopics()` in `services/api/src/services/topics.ts` counts
the published, verified, in-date, unrevoked questions per topic × answer mode × difficulty × prompt type, with the same
filters a run uses to draw questions:

- **Prompt type** TEXT, IMAGE or IMAGE_TEXT × **answer mode** MULTIPLE_CHOICE or TEXT_ENTRY gives six formats. The app
  names them 文字選擇, 看圖選擇, 圖文選擇, 文字問答, 看圖問答 and 圖文問答; a mode with more than one prompt type is shown
  as 混合選擇 / 混合問答.
- A difficulty is `available` only when it is not disabled (`disabled_topic_tiers`) and has at least
  `questionCount` question families. A topic with no available tier is `PREPARING` (題庫準備中) and sorts last.
- The result is cached per release for 60 seconds; `disable_topic_tier` clears the cache at once.

Stars stay per answer mode and difficulty (3 tiers × 3 stars, 9 per mode); nothing about the economy changed.

## `GET /v1/topics`

Additive: every field older clients read (`topicId`, `name`, `category`, `tiers`, `questionCount`) is still there.

```jsonc
{
  "questionCount": 10,
  "entryCost": 1, // 靈感 per topic run, from config credits.entryCost.TOPIC
  "topics": [
    {
      "topicId": "…", "slug": "…", "name": "…", "description": "…", "category": "life", "tags": [], "sort": 0,
      "coverImage": { "url": "…signed…", "alt": "…", "width": 1280, "height": 720 } /* or null */,
      "thumbnail": { … } /* falls back to the cover */,
      "featuredRank": 1, "firstPublishedAt": "…", "isNew": true /* first published < 14 days ago */,
      "supportedAnswerModes": ["MULTIPLE_CHOICE"],
      "supportedMediaTypes": ["TEXT", "IMAGE_TEXT"],
      "availableGameFormats": [{ "answerMode": "MULTIPLE_CHOICE", "mediaType": "TEXT", "families": 40 }],
      "availableDifficulties": [{ "answerMode": "MULTIPLE_CHOICE", "difficulty": "EASY", "available": true }],
      "availability": "AVAILABLE", // or PREPARING
      "publicPopularityStats": { "players": 128 }, // null players below 10; whole field null when hidden
      "tiers": [{ "answerMode": "…", "difficulty": "…", "available": true, "families": 40,
                  "stars": 2, "bestCorrect": 8, "plays": 3,
                  "rewards": { "firstClearCoins": 30, "firstClearClaimed": true,
                               "firstThreeStarCoins": 60, "firstThreeStarClaimed": false } }],
      "playerProgress": { "stars": 2, "maxStars": 18, "plays": 3, "completed": false, "started": true },
      "masteryStatus": { "MULTIPLE_CHOICE": false } // all three tiers of that mode at 3 stars
    }
  ]
}
```

`publicPopularityStats.players` is the number of distinct registered, non-deleted players with at least one finished
run of the topic (`game.topic_progress.plays > 0`). Below 10 it is `null` so a small topic does not show a tiny number;
guests are not counted. Pass rate is not in the public DTO.

## Configure the catalogue's discovery orders in Directus

- **推薦**: Set `ka_topics.featured_rank` to place an editorial pick (lower numbers first); use `sort` for the
  remaining catalogue order and ties. Edit the selected topic's category and publish its release.
- **熱門**: Actual distinct player counts, never hand-entered totals. Use `ka_topics.show_play_count` to control
  whether an eligible count is public and participates in sorting; hidden counts remain private. Equal or
  unavailable public counts fall back to the newest topics.
- **最新**: Uses the first time a topic became visible in an activated release. An unactivated preview,
  republish, or rollback does not reset that date. Use the topic's `visible_from` / `visible_to` to schedule it.
- All three put playable topics before topics that cannot be challenged yet.

## App screens

- **主題** (`app/(tabs)/topics.tsx`): search (name, description, tags), sort tabs 推薦 / 熱門 / 最新, a searchable category picker with topic counts,
  filter chips 看圖題 / 文字題 / 選擇題 / 打字題 / 未完成 / 已完成 (OR inside a group, AND across groups), a two-column
  virtualized grid of `TopicCard`s. The filtering and sorting rules are in `src/lib/topics.logic.ts` and its tests.
- **Topic detail** (`app/topic/[topicId].tsx`): cover, category, description, stars, players, questions per run,
  format tags, an answer-mode switch and the difficulties with stars and first-clear rewards. The footer button
  「讓我考考你！」 asks the server for an entry quote and shows the cost confirmation sheet; nothing is charged before
  確認開始.
- **首頁** shelf 熱門主題 uses the same card and opens the detail page.
- The list and detail share the same cached catalogue. After a run invalidates the catalogue, returning to
  either screen refreshes it once so stars and progress are current; ordinary navigation does not force a refresh.

## Next

1. Owner: R2 bucket, binding and media secret ([OWNER_SETUP_REQUIRED.md](OWNER_SETUP_REQUIRED.md), 媒體).
2. Analytics (NEW-ANALYTICS-\*): aggregates, admin API, Directus dashboard.

## 2026Q4: topic public leaderboard removed

Owner 2026-12-12: the public topic leaderboard is gone. `GET /v1/leaderboards/topics/:topicId` answers 410
`BOARD_REMOVED` and the app no longer shows a topic tab. Topic stars, progress, first-clear rewards, the topic
analytics in Directus and everything on this page are unchanged.
