# Category Survival V2 (逛三園)

## Overview

Category Survival V2 extends the server-authoritative friend-room engine (`packages/game-engine/src/category-survival.ts`, `category-bank.ts`) and realtime Durable Object (`services/realtime/src/room-core.ts`, `room-do.ts`) without adding external spectator mode or client-side answer judging.

## Validation Modes (A02)

1. **SYSTEM_STRICT**: Approved system bank only; unknown answers rejected immediately; duplicates rejected.
2. **SYSTEM_CONSENSUS** (gated by `flags.csConsensus`): Known bank answers pass immediately; unknown answers in `OPEN` categories initiate unanimous consensus voting among eligible alive players.
3. **CUSTOM_CATEGORY** (gated by `flags.csCustomCategories`): Host enters an ephemeral title and optional rules. All answers are judged by consensus. Accepted normalized keys cannot be reused in the match. Custom titles and answers NEVER enter the official candidate outbox.

## Category Types (A03)

- **CLOSED**: Fixed sets (e.g., 50 US states, 22 Taiwan cities/counties, chemical elements). Consensus expansion is blocked.
- **OPEN**: Extensible categories (e.g., fruits, animals, movies). Consensus voting is permitted when `SYSTEM_CONSENSUS` is active.
- **CUSTOM**: Player-created ephemeral categories; zero official bank contribution.

## Consensus Voting State Machine (A05)

- Default 8s vote window (`survival.voteSeconds`), max 2 votes per turn (`survival.maxVotesPerTurn`), both CMS-configurable.
- Starting a vote pauses the turn countdown and stores exact `pausedRemainingMs`; rejecting or timing out restores `pausedRemainingMs` without ever resetting the turn clock.
- `eligibleVoterIds` is snapshotted at vote start (alive players excluding submitter). A voter leaving during voting cannot lower the unanimity threshold.
- Choices: `ACCEPT`, `REJECT`, `UNSURE`. Unanimous explicit `ACCEPT` is required; missing vote or `UNSURE` fails the vote. Individual choices remain hidden in `publicCsView` until `vote_completed`.
- Two-player consensus rooms set `twoPlayerVetoWarning: true` so players are warned upfront that the opponent holds veto power.

## Sub-Modes & Match Guardrails (A11)

- **CLASSIC** (`FIRST_OUT` / `LAST_SURVIVOR`), **SPEED** (`survival.speedTurnSeconds`, default 6s), **COOP** (team target 30/50/100; timeout skips turn instead of eliminating), **WORD_CHAIN** (deterministic server-side `zh` CJK character or `en` ASCII letter chaining), **Room Topic Voting** (`TOPIC_VOTE`), and **Match Highlights** (`fastestAnswer`, `topContributor`, `consensusAccepted`).
- Open-set consensus games do not prematurely settle when official bank size is reached; `survival.maxMatchMs` (default 15 min) and `survival.maxAcceptedAnswers` (default 400) guarantee bounded room lifetimes.

## Mobile Answer Wall & Delta Protocol (A06, G02)

- `apps/mobile/src/components/survival.tsx` renders a virtualized `FlatList` Answer Wall with search filtering (`filterAcceptedAnswers`), newest-answer highlight, submitter attribution, keyboard-safe scrolling, and inline consensus voting controls.
- Normal transitions emit `CS_DELTA` (`publicCsDelta`) with monotonic `rev`, reducing turn payloads by 77%–98% vs full snapshots; `applyCsDelta` detects revision gaps and triggers resync.
