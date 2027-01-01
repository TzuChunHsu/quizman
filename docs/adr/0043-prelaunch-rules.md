# ADR 0043: Rules settled before launch — duel bank in rooms, refunds, packs, recap

Status: accepted (Owner, 2026-12-23, after the pre-launch audit). Extends [ADR 0037](0037-duel-image-topics-voice.md) and
[ADR 0040](0040-google-play-and-no-revenuecat.md).

## Decision

1. **極限攻防 plays its own bank everywhere.** Ranked already took only topics tagged `duel`. A friend room now does the
   same: the app offers only those topics and the API refuses any other. Until the bank is delivered both places show
   「題庫準備中」. Ordinary topics must not be tagged `duel` to fill the gap.
2. **A friend room can be reopened, a ranked match cannot.** 「回到房間」 replaces the rematch button. The host opens a new
   room with the same settings and the old room tells the guests its code (`ROOM_NEXT`); a new room pays its own entry.
   Ranked keeps only 「再排一場」, so the same two players cannot farm each other.
3. **The deciding coin is thrown in the middle of the stage.** Both phones first see who has which face, then the same
   throw, then the result, for `COIN_REVEAL_MS` before the clocks run. The face is still pinned by the server when the
   match is created.
4. **Playing shows right or wrong; 復盤 explains.** Solo runs get the same review as matches
   (`GET /v1/me/runs/:id/review`), only once the run is finished. A run reopened during a reveal shows that question
   again.
5. **A refunded store purchase takes its looks back** (this replaces D2 of 2026-12-12, which left them). Only what that
   purchase added is removed, so an item the player already had stays. The refund still uses up the purchase limit.
6. **A pack pays for what its buyer already has**: the item's shop price of that day, shown on the pack before paying.
   Items never sold on their own pay nothing.
7. **The purchase limit is checked before the store opens.** `POST /v1/iap/intents` refuses a limited product that is
   already bought (`PURCHASE_LIMIT`), so a page loaded earlier cannot take the money twice.
8. **Questions have a length limit**: prompt 70 characters, one option 20, everything together 120. The release leaves a
   longer choice or typed version out (`question-length.js`), the import and the release preview say how many, and
   `qb:validate` warns while a bank is written. Nothing is deleted: a shortened question returns with the next release.
9. **Specialised topics stay out of classic.** A topic tagged `not-classic` is played on its own page only.
10. **A topic tier opens with 30 fact families** instead of 60 (`pool.minPerTierFloor`): three runs without a repeat.
11. **好友集結 rewards may hold 汪鑽**, only in a mail with a 汪鑽 budget. An invited friend counts only with a linked
    account, and only a linked inviter is paid; both were already the server's rule and are now shown on the page.
12. **The ranked board shows who is on it.** The first 16 places carry the player's public look (`looks`, item ids only,
    under `flags.opponentCosmetics`); a player under an alias shows none. Match results name the winner without places.

## Consequences

- Migration 0068 gives the API role DELETE on `economy.inventory`. It must be applied before the API that uses it: without
  it the refund of a pack with looks fails and is retried.
