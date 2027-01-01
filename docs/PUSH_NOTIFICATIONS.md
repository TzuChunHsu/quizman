# Push notifications

Decision record: [ADR 0049](adr/0049-push-notifications.md). Code: `packages/shared/src/push.ts` (rules and clock),
`services/api/src/services/push.ts` and `expo-push.ts` (selection and sending), `infra/directus/extensions/ka-publish/src/push.js`
(CMS), `apps/mobile/src/lib/push.ts` and `src/components/push-host.tsx` (app).

## Before it can be switched on (Owner)

1. Migration 0074 is applied to production (2027-01-01). Without it the CMS refuses to save and the app never asks.
2. iOS: create a push key for the app, once: `cd apps/mobile && npx eas-cli credentials --platform ios`, choose the
   production profile, then _Push Notifications_. The same step renews the provisioning profile. Afterwards add
   `QUIZMAN_IOS_PUSH=1` as a plain-text EAS variable (production). Until then builds leave the push entitlement out,
   so store builds keep working, and the app never offers notifications on iPhones.
3. Android, whenever wanted: create a Firebase project with the package name of the store build, download
   `google-services.json`, and add it as the EAS **file** variable `GOOGLE_SERVICES_JSON` (production). Upload the FCM V1
   service account key with `npx eas-cli credentials --platform android`. Neither file goes into the repository. Until
   then Android builds work and never offer notifications. iPhones do not need Firebase.
4. Ship an app build made from this version. Older builds have no notification code.
5. Privacy: add the device push token to the privacy policy, to Apple's privacy label (Device ID, app functionality,
   linked, not tracking) and to Google's data safety form (Device or other IDs).
6. In the CMS, open 推播通知, put your own friend code into 寄測試給 and save. When the test arrives, turn on 推播設定 → 推播總開關.

## What the Owner manages in the CMS

| Table    | What                                                                                                                                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 推播設定 | Main switch, notifications per player and day, whether invitations count, quiet hours, today's numbers                                                                                     |
| 推播通知 | One row per notification: kind, on or off, title, text, page it opens, time, weekdays, days before the season ends, dates, audience, platform, days since last opened, priority, test send |

Kinds: 好友邀請 (sent within a minute of the invitation, only if the friend's app is closed), 每日提醒, 賽季倒數 (players with a
ranked game this season) and 自訂 (once, at a chosen time). Texts may use `{name}`; invitations also `{friend}`, countdowns
also `{days}`. Three notifications are created by setup and cannot be deleted, only switched off.

The read-only columns are refreshed every five minutes: state, next time, sent, opened, failed and how many players match now.

## Rules worth knowing

- A scheduled notification that could not go out on time is still sent for two hours, then dropped.
- The CMS refuses a time inside the quiet hours instead of holding the notification back silently.
- A player's own switches (設定 → 通知) apply to every kind and beat everything except a test send.
- An open app shows no system banner: invitations have their own card there.
- `game.push_sends` is kept 14 days. The totals on each notification stay.
- The daily reminder is about the mission chest. There is no separate daily challenge mode in the game yet.

## Tests

`packages/shared/src/push.test.ts`, `services/api/test/push.db.test.ts`, `infra/directus/extensions/ka-publish/src/push.test.js`,
`apps/mobile/src/lib/push.test.ts`, and `services/api/test/directus-push.cms.test.ts` against a real Directus
(`DIRECTUS_LOCAL_CLI`). Not covered here: a real phone, Apple and Google.
