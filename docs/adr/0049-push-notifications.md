# 0049 · Push notifications through the Expo push service, managed in the CMS

Requested by the Owner on 2026-12-31 (tasks PUSH-01 to PUSH-04). Sending stays off until the Owner switches it on.

## Decision

- **Transport.** The API's scheduled tick posts to the Expo push service, which forwards to Apple and Google. It is
  free, needs no extra Worker, and the project already builds with EAS. The app uses `expo-notifications` 58.1.12 (MIT,
  maintained by Expo with the SDK we are on). `EXPO_ACCESS_TOKEN` is an optional secret, needed only if enhanced push
  security is turned on for the project at expo.dev.
- **Management.** Two CMS tables, 推播通知 and 推播設定. A save goes to the signed `/internal/push/*` routes and is live at
  once: no release and no second approval, because a text and a time are not money, ranking or entitlements. Every save,
  deletion and test is in `ops.audit_log`, and only the Owner may do any of them.
- **At most once.** A row in `game.push_sends` claims player and occasion before anything is sent. A tick that dies
  costs one notification; nobody ever gets one twice. A clear refusal by the service releases the claim for a retry.
- **Daily limit.** One per player and Taipei day by default, higher priority first, no sending from 22:00 to 09:00. All
  three are settings.
- **Permission.** Asked once, on the way back from a finished game, never at launch: iOS shows its prompt one time only.

## Alternatives

- **APNs and FCM directly.** No middleman, but two protocols, two sets of keys in the Worker and our own token
  bookkeeping. The device rows hold Expo tokens, so changing later means every phone registers again.
- **OneSignal and similar.** A second back office beside the CMS, a third-party SDK that collects data of its own, and a
  paid plan as soon as it grows.
- **Cloudflare Queues.** Not needed at this size: a tick claims 500 players per statement and has a third of its time
  budget for sending.

## Consequences

- Expo, Apple and Google see the notification text and the device token. Texts must never hold secrets or answers.
- "Days since the app was opened" is the last day the phone reported itself. A player who refused notifications has no
  phone on record and is never counted as reachable.
- New personal data: one address per phone, deleted with the account, on sign-out, after 180 days without a start, or
  when Apple or Google say it is gone. The privacy policy and both store forms must name it before launch.
