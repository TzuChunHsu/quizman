# Topic analytics: metrics, sources and rules

Owner addendum 2026-12-11 ([specification](specifications/OWNER_ADDENDUM_2026-12-11_TOPICS_ANALYTICS.md)), §5–8
and §10. Code: `services/api/src/services/analytics.ts` (job and queries), migration `0023_topic_analytics.sql`,
signed CMS routes in `services/api/src/routes/internal.ts`, and the Directus projection in
`infra/directus/extensions/ka-publish/src/analytics.js`. Tests: `services/api/test/analytics.db.test.ts` (real
PostgreSQL) and `infra/directus/extensions/ka-publish/src/analytics.test.js`.

## Where the numbers come from

Only server records that the game already keeps to settle a run are used: `game.solo_runs`,
`game.solo_question_plan`, `game.solo_answers`, `economy.entry_spends`, `game.topic_rewards`, `game.topic_progress`
and `game.reports`. A run's plan and answers are deleted 7 days after settlement (ADR 0022, DBL-03), and only once a topic run has its
`topic_runs` fact, so the projection always sees it; the daily reconcile keeps the facts of every run that still
exists and only adds what is missing. The app sends no tracking events and there is no third-party analytics SDK, so there is nothing
new to consent to. The analytics tables hold user ids only (no nickname, e-mail or address), live in their own
`analytics` schema with RLS forced, and are readable only by the API role. Directus never reads them directly; it
calls the HMAC-signed `/internal/analytics/*` routes with the publish secret, like every other CMS call
(AGENTS.md invariant 5).

### Facts

A job copies every **ended** topic run (state `FINISHED` or `CANCELLED`) into `analytics.topic_runs`, one row per
run, and every question the run **opened** into `analytics.topic_answers`, one row per question. A run that is still
being played is not counted anywhere until it ends.

| Fact column        | Meaning                                                                                    |
| ------------------ | ------------------------------------------------------------------------------------------ |
| `day`              | Asia/Taipei calendar date of the run's **start** (timestamps stay in UTC)                  |
| `outcome`          | `COMPLETED` (all questions done), `ABANDONED` (idle, session limit, quit), `CANCELLED`     |
| `passed`           | Completed with at least 1 star: the same rule that pays the first-clear reward             |
| `three_star`       | Completed with 3 stars                                                                     |
| `attempt_no`       | 1 + the player's earlier non-cancelled runs of the same topic, answer mode and difficulty  |
| `topic_attempt_no` | 1 + the player's earlier non-cancelled runs of the topic (first-time vs returning)         |
| `credits_spent`    | Entry credits actually kept: 0 when the entry was refunded                                 |
| `reward_coins`     | Coins paid by the topic reward for this run                                                |
| `guest`            | The account was a guest when the fact was built                                            |
| `synthetic`        | The run showed a question whose licence or reviewer is `synthetic`, `placeholder` or `tbd` |

### The job

`runAnalyticsJob` runs from the API's scheduled task every 5 minutes (`analyticsDue`) and does at most five batches
of 2,000 runs, so a backlog never blocks the scheduler.

1. **Catch-up**: runs ended after the stored cursor (`analytics.job_state`), oldest first.
2. **Late pass**: runs that ended in the last 15 minutes but are missing from the facts. A run can be finished with
   a time slightly in the past (answer deadline, idle sweep), which the cursor would otherwise skip.
3. **Corrections**: runs whose entry was refunded after the fact was built get rebuilt, so credits spent drop to 0.

Every step is `INSERT … ON CONFLICT DO UPDATE`, under an advisory lock, and rebuilds the daily rollup
(`analytics.topic_daily`) only for the days and topics it touched. Running it twice changes nothing.

- **Backfill**: `POST /internal/analytics/backfill` (OPS or OWNER, audited) resets the cursor to a day; the next
  runs of the job rebuild everything after it.
- **Reconciliation**: every day at 03:10 Asia/Taipei the job counts the ended topic runs of each of the last three
  days in the game tables and in the facts, and rebuilds the facts and the rollup of any day where they differ.
  `GET /internal/analytics/reconcile?from&to` shows the same check without repairing.

## Who is counted

| Case                                | Treatment                                                                                    |
| ----------------------------------- | -------------------------------------------------------------------------------------------- |
| Synthetic or placeholder content    | Left out. Shown only with `includeSynthetic=true`, which the API refuses on staging and prod |
| Test account                        | Left out after an approved `analytics_exclude` action with reason `TEST_ACCOUNT`             |
| Cheating account or run             | Left out after an approved `analytics_exclude` action (`USER` or `RUN`, reason `CHEATING`)   |
| Voided run                          | `analytics_exclude` with kind `RUN`, reason `VOIDED`                                         |
| Taking an exclusion back            | `analytics_include`: the rows count again from the next query; nothing is deleted            |
| Deleted account                     | Its past runs still count in totals (no personal data is kept in the facts)                  |
| Guest                               | Counted, and can be filtered (guests may play formal Classic only, so few guest topic runs)  |
| Guest who links an account          | Same user id before and after, so counted once                                               |
| Cancelled run (before first reveal) | Not a start, not an attempt. Shown only in its own `cancelled` count                         |

Exclusions are admin actions (request → approval by someone else → execute → audit, AGENTS.md invariant 7). They
are stored in `analytics.exclusions` and applied at query time and in the rollup, so they are reversible.

## Metrics

All counts are over the filtered runs in the range, except cancelled runs, which are counted on their own. A rate
is returned as `{ rate, num, den }`; `rate` is `null` when `den` is below the minimum sample, and the CMS shows
「樣本不足」 instead of a percentage.

| Metric                  | Formula                                                                                   | Minimum    |
| ----------------------- | ----------------------------------------------------------------------------------------- | ---------- |
| Players                 | distinct user ids with a non-cancelled run (exact, never a sum of daily counts)           |            |
| First-time players      | distinct players with a run whose `topic_attempt_no = 1` in the range                     |            |
| Started                 | non-cancelled runs                                                                        |            |
| Completed               | runs with outcome `COMPLETED`                                                             |            |
| Passed / failed         | completed with ≥ 1 star / completed with 0 stars                                          |            |
| Abandoned               | runs with outcome `ABANDONED` (idle timeout, session limit, quit)                         |            |
| Completion rate         | completed ÷ started                                                                       | 20 runs    |
| Pass rate               | passed ÷ completed                                                                        | 20 runs    |
| Player pass rate        | distinct players with a pass ÷ players                                                    | 10 players |
| First-attempt pass rate | passed with `attempt_no = 1` ÷ completed with `attempt_no = 1`                            | 20 runs    |
| Three-star rate         | three-star runs ÷ completed                                                               | 20 runs    |
| Abandon rate            | abandoned ÷ started                                                                       | 20 runs    |
| Accuracy                | correct ÷ answered; a timeout or a text-entry pass counts as answered and not correct     | 30 answers |
| Image accuracy          | the same, over questions whose prompt is an image                                         | 30 answers |
| Timeout rate            | timeouts ÷ answered                                                                       | 30 answers |
| Average answer time     | mean `elapsed_ms` of real answers (an option or a text); timeouts and passes are left out |            |
| Average session time    | mean (finished − started) of non-cancelled runs                                           |            |
| Attempts to first pass  | mean `attempt_no` of each player's first pass of a tier, for first passes in the range    |            |
| Multiple choice share   | multiple-choice runs ÷ started (text entry share likewise)                                | 20 runs    |
| Credits spent           | sum of kept entry credits (refunds subtracted)                                            |            |
| Reward coins            | sum of topic reward coins paid                                                            |            |
| Mastery players         | players who hold 3 stars on all three difficulties of an answer mode, now                 |            |
| Question reports        | player reports on the topic's questions created in the range                              |            |

Grouping: every query returns one row for all topics together (`topicId` null, players counted once across topics),
one per topic, and one per topic and answer mode, topic and difficulty, and topic, mode and difficulty. Filters:
range (up to 400 days per report), topic, answer mode, difficulty, prompt media type, guest or registered,
first-time or returning, release.

### Days, weeks and months

Facts are dated by the Asia/Taipei date the run started. A run started at 23:58 and finished at 00:03 belongs to
the first day. Weekly and monthly trends group by the Taipei week (Monday first) and month. Distinct players are
always counted from the facts for the whole range, so a player who played on three days is one player for the
week.

### Questions

`questionMetrics` (per answer variant, so text entry and multiple choice are separate) reports exposure (opened),
answered, correct, wrong, timeouts, passes, accuracy, average answer time, the spread of options picked, reports and
the last review time, with flags:

| Flag                  | Rule (only once accuracy has 30 answers)                                         |
| --------------------- | -------------------------------------------------------------------------------- |
| `LOW_ACCURACY`        | accuracy below 30 %                                                              |
| `EASY_TOO_HARD`       | an EASY question with accuracy below 50 %                                        |
| `HARD_TOO_EASY`       | a HARD question with accuracy above 95 %                                         |
| `MANY_TIMEOUTS`       | more than 25 % of answers timed out                                              |
| `STRONG_WRONG_OPTION` | one wrong option has over 40 % of 30+ picks and more picks than the right option |
| `REPORTED`            | 3 or more reports in the range                                                   |

Flags are a reading list for the content team. Nothing changes a question automatically: a fix goes through the
normal draft → review → release flow. The response includes the correct option id, so it is served only on the
signed admin routes and shown only to roles that already see answers in the CMS (see `roles.json`
`analyticsRule`). Players never receive it before reveal (invariant 3).

### Detail kept 30 days, then a daily aggregate (DBL-09, Owner 2026-12-12)

`analytics.topic_answers` links each question to a run and a player, so it is kept 30 days only. Before a day of
detail is deleted, it is summed into `analytics.question_daily`: one row per day, topic, variant, answer mode,
difficulty, release, guest, first attempt and synthetic, with the question and its version, the prompt type
(`IMAGE`, `IMAGE_TEXT` or other), and shown, answered, correct, wrong, timeouts, passes, the answer-time sum and count
and the picks per option. It has no user or run column. `topic_runs` and `topic_daily` (plays, completions, passes)
are kept as before.

- **Horizon**: `analytics.job_state` (`topic_answers_detail`) holds the first day that still has detail. A day is
  aggregated, the horizon moves past it, and only then its detail is deleted in batches. Detail is never written again
  before the horizon, so a frozen day is never rebuilt from partial detail.
- **Idempotent**: `analytics.rebuild_question_daily` deletes the rows of a day and topic and sums them again from
  detail, so running it twice gives the same rows. Cancelled runs and active exclusions are left out, as everywhere.
- **Corrections**: an exclusion or a fix found after a day was frozen cannot be recomputed from detail. The nightly
  reconcile (`questionDaily` in its result) compares, per day, the answered and correct totals of the included
  `topic_runs` with the aggregate plus corrections and lists the days that differ. The Owner adds a row to the
  append-only `analytics.question_daily_corrections` (the API can only read it); every read adds it to the aggregate.
- **Question versions**: an edited question gets a new version, and the aggregate keeps versions apart.
- **Image filter**: with the aggregate, `mediaType` on question metrics and image accuracy picks questions by their
  own prompt type, not runs that contained an image question. Run-level metrics use `topic_runs.prompt_types`.
- Day, week, month and all-time views sum the daily rows, so every range the CMS offers keeps working after the
  detail is gone.

### Runs kept 30 days, then per-player daily rows (P0-10, Owner 2026-12-12, migration 0032)

`analytics.topic_runs` rows are frozen together with the answer detail: a day older than 30 days is first written into
`analytics.topic_player_daily` (one row per day, player, topic, mode, difficulty, release, guest, synthetic, first
attempt and prompt types, with started, finished, passed, star and answer counts and the lowest passing attempt) and
the per-player counters `topic_player_tiers` and `topic_players`, then its `topic_runs` rows are deleted. Run
exclusions are applied when the rows are built, user exclusions when they are read, so a user excluded later is also
removed from frozen days. Every metric reads the daily rows; players per week or month are `count(DISTINCT user_id)`,
never a sum of daily counts. `topic-aggregate.db.test.ts` shows 18 filters and the day, week and month trends match the
old per-run results before and after freezing. The topic leaderboard is cancelled by the Owner; removing it is a later
step and not done yet.

## In Directus

The hook (`ka-publish`) keeps these read-only collections in step (`ana_activity` and `ana_liveops` are described in
their own sections):

- `ana_topic_stats`: every metric for the windows D7, D30, D90 and all time, per topic, answer mode and difficulty,
  plus pool readiness (tiers with enough approved questions). Topics nobody played still get a row (cold topics).
  Synced every 10 minutes.
- `ana_topic_trend`: daily players, starts, completions, passes and credits for the last 90 days, overall and per
  topic.
- `ana_question_stats`: question rows for D30 and D90, synced hourly, linked to `ka_questions` for drill-down.
- `ana_reports`: a staff member picks a range and filters and saves; the hook fetches the report and attaches
  three CSV files (topics, trend, questions). CSV cells that start with `=`, `+`, `-` or `@` are quoted so a
  spreadsheet does not run them as formulas.

The Insights dashboard 「主題營運分析」 (`infra/directus/schema/dashboards.json`) shows the totals, the trend, the
pass-rate and player rankings, high-abandon and cold topics, readiness and the flagged questions. From a topic row
the editor opens the topic (`ka_topics`, which lists its analytics and question analytics) and from there each
question. Links point only at topics and questions this CMS holds; the name and id columns always keep the value.

## Active players (DAU, WAU, MAU; migration 0051)

A player is **active** on a Taipei calendar day when they started a solo run of any mode, or took part in a match
(ranked, friend room or Category Survival) that day. Opening the app without playing is not recorded and does not
count, so these figures measure play.

- **Source.** Every 15 minutes the scheduled job (`services/api/src/services/activity.ts`) folds the players of the day
  before its last finished day and every later day up to today into `analytics.player_activity_days` (one row per
  player and day: day, user id, guest flag; nothing else). It reads `game.solo_runs` by start time (new index
  `solo_runs_started`), `game.matches` by end time and `game.cs_match_history` by end time. Refolds are idempotent.
- **Aggregate.** It then recomputes `analytics.activity_daily` for those days: DAU and its guest share, WAU (distinct
  players over the day and the 6 before it) and MAU (distinct players over 30 days). A player counts as a guest in
  MAU only when every active day in the window was as a guest.
- **Exact or estimated.** Runs and matches are never deleted before 7 days after settlement, so on its first run the
  job backfills 6 earlier days and records that first complete day as `tracked_from`. A figure is **exact** only when
  its whole window starts on or after `tracked_from`; otherwise it is a lower bound and every surface labels it
  「估計（下限）」. WAU is exact from the first run; MAU becomes exact 30 days after `tracked_from`. If the job stops for
  longer than the sources are kept, tracking restarts and no window across the gap is ever called exact.
- **Retention.** Player rows: 35 days, then deleted in bounded batches; account deletion removes a player's rows at
  once. Aggregates (no player id): 730 days.
- **Delivery.** `GET /internal/analytics/activity?days=N` (signed, aggregates only) → Directus `ana_activity`, synced at
  minutes 5 and 35, with a `LATEST` copy of the newest day for metric panels. Dashboard 「活躍玩家」: DAU, WAU, MAU, a
  status panel that states which figures are exact, daily DAU and rolling MAU charts, a 14-day table and a help label.
- **Tests.** `services/api/test/activity.db.test.ts` (every mode counted once per Taipei day, Taipei midnight boundary,
  guest share, idempotent refold, exactness over 30 days, gap restart, retention, account deletion, signed route with
  aggregates only); `infra/directus/extensions/ka-publish/src/activity.test.js` (labels never show an estimate as exact).

## Public numbers

Players see only the topic's player count, from `publicTopics` in `services/api/src/services/topics.ts`, when the
topic's `showPlayCount` is on and at least 10 players have played it (excluded accounts left out). Pass rates stay
admin-only; `showPassRate` exists in the manifest but the app does not show it until the Owner approves that policy.

## Cost

Everything runs inside the existing PostgreSQL and the existing scheduled task: no new service, queue or paid
resource. A 90-day dashboard query over 60,000 runs takes about half a second in the test suite. The Directus sync
makes one snapshot call every 10 minutes and one call per played topic per hour.

## 2026Q4 economy metrics (proposed, no new tracking)

This PR adds no analytics events and no new analytics tables. The numbers below can be read from the economy tables
that already exist or come with migration 0033, without any user-level export:

- rewarded-ad views and claims per placement and day (`economy.ad_sessions`)
- club-pass purchases, active passes and refunds (`economy.club_passes`)
- starter-pack purchases and over-limit grants (`economy.store_grants`)
- weekly-supply and daily-plays claims (`economy.ledger` by `source_type`)

Building a Directus view for them is listed in [TASKS.md](TASKS.md) (LIVEOPS-04).

## Operator dashboards (V8)

The four operator dashboards (玩家與留存, 玩法與內容, 經濟與營運活動, 系統健康), the per-day economy fold
(`analytics.economy_daily`, migration 0054) and the retention definition are described in
[DASHBOARDS.md](DASHBOARDS.md).
