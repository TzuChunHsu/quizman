# 0048 · LevelPlay for opt-in rewarded ads

Owner selected plan B on 2026-12-28, LIVEOPS-05 / LIVEOPS-06. Production activation and reward policy still require review.

## Decision

Use the official Unity React Native plugin for the existing five voluntary placements. Start with ironSource and
the Unity Ads adapter. Keep direct AdMob as an independently selectable build pending approval. Adding AdMob
inside the LevelPlay auction later requires Google's adapter, publisher configuration, consent review and new
native binaries. Revenue and payment accounts remain with each network under its terms.

The server controls rewards. One signed user alias per app avoids exposing account UUIDs. The dynamic ID
identifies a session. Unity signs reward counts, but omits placement and dynamic ID from the digest. We assign a
distinct signed count to each placement, check the stored app, player, creation time and placement under lock,
and use the unique provider event and existing atomic claim. Neither a client event nor a callback amount can
credit a wallet. A delayed receipt can settle a previously issued session across a provider switch.

## Trade-offs

Waiting for direct AdMob would avoid two native integrations but would block ad tests on publisher approval.
A second independent waterfall would duplicate fill, recovery and privacy logic. One active provider limits
those paths. It also means the wrong build cannot serve ads. Keep SDK and adapter versions pinned and recheck
native compatibility on each Expo or network upgrade. The plugin is covered by the Unity Terms of Service.
See [dependency review](../DEPENDENCY_REVIEW.md) and [rollout](../LEVELPLAY.md).
