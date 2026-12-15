# Unified Loading, Error & Recovery System (Part E)

## Threshold State Machine (E01, E03)

Implemented in `apps/mobile/src/lib/loading.logic.ts` and `apps/mobile/src/components/loading.tsx`:

- **0–200ms (`IMMEDIATE`)**: Render directly without spinner flicker.
- **200ms–1s (`SUBTLE`)**: Lightweight inline indicator.
- **1s–3s (`SKELETON`)**: `SkeletonCard` or standard loading state.
- **3s–10s (`STATUS`)**: Explicit status copy ("正在連線伺服器，請稍候…").
- **>10s (`TIMEOUT_RECOVERY`)**: Offers Retry / Cancel actions — eliminates infinite silent loading.
- Genuine progress only: `computeRealProgress` returns `indeterminate: true` whenever total byte size is unknown (zero fake percentages).

## Specialized Screens & Components (E01–E06)

- `FullScreenLoading`, `InlineLoading`, `SkeletonCard`, `GamePrepScreen`, `MatchmakingScreen`, `ReconnectingOverlay`, `TransactionRecoveryBanner`, `StateFeedbackCard` (`ERROR`, `EMPTY`, `OFFLINE`, `MAINTENANCE`).
- **Game Preparation Screen (E04)**: Uses curated standalone local trivia (`apps/mobile/src/lib/loading-trivia.ts`) — zero extra API requests and zero risk of leaking live question answers.
- **Matchmaking Screen (E05)**: Displays real elapsed wait time, tier label, cancel button, and explicit bot disclosure when applicable (never fabricates human opponents).

## Transaction & AdMob SSV Recovery (E07)

- `transitionTransactionOnTimeout` ensures a client network timeout during IAP or rewarded-ad completion NEVER marks the transaction as failed or enables a duplicate charge.
- Transitions cleanly to `PENDING_WEBHOOK` (IAP) or `PENDING_AD_SSV` (AdMob) with a safe "重新同步權益" (Resync Entitlements) action so delayed webhooks/SSV callbacks grant rewards idempotently.
