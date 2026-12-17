import { describe, expect, it } from 'vitest';
import {
  ENCODING_DENSE_BITSET,
  ENCODING_SPARSE_U16,
  acceptPendingCs,
  buildCategoryIndex,
  buildCustomCategoryIndex,
  castCsTopicVote,
  castCsVote,
  countMultiplayerExposure,
  createCsState,
  decodeLocalBits,
  encodeExposureIds,
  extractWordChainEdges,
  hasExposureId,
  leaveCs,
  mergeEncodedSegments,
  publicCsDelta,
  publicCsView,
  resolveCsTopicVoteWinner,
  selectQuestions,
  selectQuestionsForMode,
  startCs,
  startCsTopicVote,
  submitCs,
  tickCs,
  type Candidate,
  type CategoryBank,
  type Rng,
} from './index';

function fixedRng(): Rng {
  let x = 0x12345678;
  return {
    nextUint32() {
      x = (x * 1664525 + 1013904223) >>> 0;
      return x;
    },
  };
}

function makeBank(overrides: Partial<CategoryBank> = {}): CategoryBank {
  return {
    schemaVersion: 1,
    id: 'fruits',
    nameZhTW: '水果',
    nameEn: 'Fruits',
    boundaryZhTW: '常見可食用水果',
    categoryType: 'OPEN',
    difficulty: 'EASY',
    ageRating: 'ALL',
    coverAssetId: null,
    iconAssetId: null,
    profile: 'default-v1',
    closedSet: null,
    volatile: false,
    sources: [{ text: 'test' }],
    license: 'CC0',
    origin: 'HUMAN',
    isTestData: false,
    review: { status: 'APPROVED', reviewer: 'qa', reviewedAt: '2026-12-01T00:00:00Z' },
    publishStatus: 'PUBLISHED',
    enabled: true,
    version: 1,
    answers: [
      { id: 'fruits.0001', canonical: '蘋果', aliases: ['apple'] },
      { id: 'fruits.0002', canonical: '番茄', synonyms: ['西紅柿'], variants: ['西红柿'], aliases: ['tomato'] },
    ],
    confusables: [{ value: '馬鈴薯', reason: 'vegetable' }],
    banned: [{ value: 'badword', reason: 'banned' }],
    ...overrides,
  };
}

describe('Category Survival V2 — Consensus Voting, Custom Mode & Sub-Modes (Part A)', () => {
  it('runs unanimous consensus voting, pauses & restores turn clock on rejection, and queues OPEN outbox', () => {
    const index = buildCategoryIndex(makeBank());
    const init = createCsState({
      categoryId: 'fruits',
      outcome: 'LAST_SURVIVOR',
      maxPlayers: 4,
      turnSeconds: 15,
      allowSpectators: false,
      validationMode: 'SYSTEM_CONSENSUS',
    });
    const started = startCs(init, ['p1', 'p2', 'p3'], index, 1000, fixedRng());
    const turn = tickCs(started.state, 4000);
    const active = turn.state.order[0]!;
    const others = turn.state.order.slice(1);

    // Unknown answer submitted 5s into turn -> enters VOTING with 10s pausedRemainingMs
    const sub = submitCs(turn.state, active, '釋迦', index, 9000);
    expect(sub.state.phase).toBe('VOTING');
    expect(sub.state.activeVote?.pausedRemainingMs).toBe(10_000);
    const voteId = sub.state.activeVote!.voteId;

    // Submitter cannot vote; public view hides individual choices
    expect(castCsVote(sub.state, active, voteId, 'ACCEPT', 9500).refused).toBe('NOT_ELIGIBLE_VOTER');

    // First voter accepts -> still waiting for second voter
    const v1 = castCsVote(sub.state, others[0]!, voteId, 'ACCEPT', 10_000);
    expect(v1.state.phase).toBe('VOTING');
    // Duplicate vote refused
    expect(castCsVote(v1.state, others[0]!, voteId, 'ACCEPT', 10_200).refused).toBe('ALREADY_VOTED');

    // Second voter accepts -> unanimous accept, queued to candidateOutbox!
    const v2 = castCsVote(v1.state, others[1]!, voteId, 'ACCEPT', 11_000);
    expect(v2.state.phase).toBe('TURN');
    expect(v2.state.accepted.some((a) => a.canonical === '釋迦' && a.viaConsensus)).toBe(true);
    expect(v2.state.candidateOutbox).toHaveLength(1);
    expect(v2.state.candidateOutbox[0]!.displayAnswer).toBe('釋迦');

    // Compact delta omits full accepted array (G02)
    const delta = publicCsDelta(v2.state, v2.events);
    expect('accepted' in delta).toBe(false);
    expect(delta.acceptedCount).toBe(1);
  });

  it('rejects on UNSURE or TIMEOUT without resetting turn timer and enforces fixed voter threshold on leave', () => {
    const index = buildCategoryIndex(makeBank());
    const init = createCsState({
      categoryId: 'fruits',
      outcome: 'LAST_SURVIVOR',
      maxPlayers: 4,
      turnSeconds: 15,
      allowSpectators: false,
      validationMode: 'SYSTEM_CONSENSUS',
    });
    const turn = tickCs(startCs(init, ['p1', 'p2', 'p3'], index, 0, fixedRng()).state, 3000);
    const active = turn.state.order[0]!;
    const others = turn.state.order.slice(1);

    // Submit unknown at t=8000 (10s remaining)
    const s1 = submitCs(turn.state, active, '龍眼', index, 8000);
    const vId1 = s1.state.activeVote!.voteId;
    // UNSURE fails vote immediately and restores exact 10s remaining (not 15s!)
    const u1 = castCsVote(s1.state, others[0]!, vId1, 'UNSURE', 9500);
    expect(u1.state.phase).toBe('TURN');
    expect(u1.state.turnDeadline).toBe(9500 + 10_000);

    // Second vote times out -> missing votes !== accept
    const s2 = submitCs(u1.state, active, '蓮霧', index, 11_500);
    const timedOut = tickCs(s2.state, s2.state.activeVote!.deadline);
    expect(timedOut.state.phase).toBe('TURN');
    expect(timedOut.events.some((e) => e.type === 'vote_completed' && !e.approved && e.reason === 'TIMEOUT')).toBe(
      true,
    );

    // 3rd vote in same turn refused (maxVotesPerTurn = 2)
    const s3 = submitCs(timedOut.state, active, '紅毛丹', index, 20_000);
    expect(s3.refused).toBe('VOTE_LIMIT_REACHED');

    // Eligible voter leaving during vote does NOT lower threshold to approve
    const freshTurn = tickCs(startCs(init, ['p1', 'p2', 'p3'], index, 0, fixedRng()).state, 3000);
    const vStart = submitCs(freshTurn.state, freshTurn.state.order[0]!, '百香果', index, 5000);
    const leftDuringVote = leaveCs(vStart.state, freshTurn.state.order[1]!, 6000);
    expect(leftDuringVote.events.some((e) => e.type === 'vote_completed' && !e.approved)).toBe(true);
  });

  it('blocks consensus on CLOSED categories and keeps CUSTOM categories out of candidateOutbox', () => {
    const closedIdx = buildCategoryIndex(
      makeBank({ closedSet: { expectedTotal: 2, asOf: '2026-12-01' }, categoryType: 'CLOSED' }),
    );
    const closedInit = createCsState({
      categoryId: 'fruits',
      outcome: 'FIRST_OUT',
      maxPlayers: 4,
      turnSeconds: 15,
      allowSpectators: false,
      validationMode: 'SYSTEM_CONSENSUS',
    });
    const t1 = tickCs(startCs(closedInit, ['p1', 'p2'], closedIdx, 0, fixedRng()).state, 3000);
    const resClosed = submitCs(t1.state, t1.state.order[0]!, '未知項目', closedIdx, 4000);
    expect(resClosed.state.phase).toBe('TURN'); // Rejected, never enters VOTING

    const customIdx = buildCustomCategoryIndex();
    const customInit = createCsState({
      categoryId: 'custom',
      outcome: 'FIRST_OUT',
      maxPlayers: 4,
      turnSeconds: 15,
      allowSpectators: false,
      validationMode: 'CUSTOM_CATEGORY',
      customCategory: { title: '辦公室零食', rules: '限甜食' },
    });
    const t2 = tickCs(startCs(customInit, ['p1', 'p2'], customIdx, 0, fixedRng()).state, 3000);
    expect(publicCsView(t2.state).twoPlayerVetoWarning).toBe(true);
    const v = submitCs(t2.state, t2.state.order[0]!, '乖乖', customIdx, 4000);
    // V7 §6: custom categories use the challenge flow; the other player accepting closes the window early
    expect(v.state.pending).toBeTruthy();
    const ok = acceptPendingCs(v.state, t2.state.order[1]!, v.state.pending!.pendingId, 4500);
    expect(ok.state.accepted).toHaveLength(1);
    expect(ok.state.candidateOutbox).toHaveLength(0); // Custom never leaks to official outbox!
  });

  it('supports COOP target win, deterministic WORD_CHAIN (zh/en), and room topic vote', () => {
    expect(extractWordChainEdges('蘋果!', 'zh')).toEqual({ head: '蘋', tail: '果' });
    expect(extractWordChainEdges('Apple-Pie', 'en')).toEqual({ head: 'a', tail: 'e' });

    const index = buildCategoryIndex(makeBank());
    const coop = createCsState({
      categoryId: 'fruits',
      outcome: 'LAST_SURVIVOR',
      maxPlayers: 4,
      turnSeconds: 15,
      allowSpectators: false,
      subMode: 'COOP',
      coopTarget: 5,
    });
    const tv = startCsTopicVote(coop, ['fruits', 'animals'], 0);
    const tv2 = castCsTopicVote(tv.state, 'p1', 'fruits');
    expect(resolveCsTopicVoteWinner(tv2.state, fixedRng())).toBe('fruits');

    const t = tickCs(startCs(coop, ['p1', 'p2'], index, 0, fixedRng()).state, 3000);
    // Timeout in COOP skips turn instead of eliminating player
    const afterTimeout = tickCs(t.state, t.state.turnDeadline);
    expect(afterTimeout.state.phase).toBe('TURN');
    expect(afterTimeout.state.players.every((p) => p.alive)).toBe(true);
  });
});

describe('Anti-Repetition V2 — Segmented Bitmap & 4-Layer Selection (Part D)', () => {
  it('encodes sparse U16 vs dense bitset losslessly and merges concurrently (commutative & idempotent)', () => {
    const empty = encodeExposureIds([]);
    expect(empty.size).toBe(0); // Zero bytes allocated for new player

    const sparse = encodeExposureIds([1, 42, 8191, 8192, 100_000]);
    expect(sparse.get(0)!.encoding).toBe(ENCODING_SPARSE_U16);
    expect(sparse.get(0)!.payload.byteLength).toBe(6); // 3 items * 2 bytes
    expect(hasExposureId(sparse, 42)).toBe(true);
    expect(hasExposureId(sparse, 43)).toBe(false);
    expect(hasExposureId(sparse, 100_000)).toBe(true);

    // Dense segment (> 512 items in segment 0 -> 1024-byte bitset)
    const manyIds = Array.from({ length: 600 }, (_, i) => i * 2);
    const dense = encodeExposureIds(manyIds);
    expect(dense.get(0)!.encoding).toBe(ENCODING_DENSE_BITSET);
    expect(dense.get(0)!.payload.byteLength).toBe(1024);
    expect(decodeLocalBits(dense.get(0)!)).toEqual(manyIds);

    // Concurrent merge: merge(A, B) === merge(B, A) and idempotent
    const ab = mergeEncodedSegments(sparse.get(0)!, dense.get(0)!);
    const ba = mergeEncodedSegments(dense.get(0)!, sparse.get(0)!);
    expect(decodeLocalBits(ab)).toEqual(decodeLocalBits(ba));
    expect(mergeEncodedSegments(ab, ab).bitCount).toBe(ab.bitCount);

    // Multiplayer familiarity count
    const counts = countMultiplayerExposure([sparse, dense], [0, 1, 2, 42, 999]);
    expect(counts.get(42)).toBe(2);
    expect(counts.get(1)).toBe(1);
    expect(counts.get(999)).toBeUndefined();
  });

  it('enforces 4-layer selection hierarchy and mode-specific strategies (DAILY / WRONG_REVIEW)', () => {
    const candidates: Candidate[] = Array.from({ length: 12 }, (_, i) => ({
      questionId: `q-${i}`,
      variantId: `v-${i}`,
      factFamilyId: `fam-${i}`,
      difficulty: 'EASY',
      category: 'life',
    }));

    // Layer 1 excludes fam-0..1; Layer 2 recent excludes fam-2..5; Layer 3 long-term excludes fam-6..9
    // Only fam-10 and fam-11 are strictly unseen. Asking for 4 picks must pick unseen (2) + longTerm (2) before recent!
    const res = selectQuestions({
      candidates,
      count: 4,
      difficultyQuota: { EASY: 4 },
      excludeFamilies: new Set(['fam-0', 'fam-1']),
      recentExposure: new Map([
        ['fam-2', 1000],
        ['fam-3', 2000],
        ['fam-4', 3000],
        ['fam-5', 4000],
      ]),
      longTermSeenFamilies: new Set(['fam-6', 'fam-7', 'fam-8', 'fam-9']),
      playerSeenCounts: new Map([
        ['fam-6', 1],
        ['fam-7', 1],
        ['fam-8', 2],
        ['fam-9', 2],
      ]),
      playerCount: 2,
      rng: fixedRng(),
    });
    expect(res.picks).toHaveLength(4);
    expect(res.unseenCount).toBe(2);
    expect(res.longTermRelaxedCount).toBe(2);
    expect(res.relaxedCount).toBe(0);
    expect(res.fallbackReason).toBe('LONG_TERM_EXPOSURE_RELAXED');
    const pickedFams = new Set(res.picks.map((p) => p.factFamilyId));
    expect(pickedFams.has('fam-0')).toBe(false);
    expect(pickedFams.has('fam-2')).toBe(false);
    expect(pickedFams.has('fam-10') && pickedFams.has('fam-11')).toBe(true);

    // DAILY mode strips personal exposure for market-wide fairness
    const daily = selectQuestionsForMode('DAILY', {
      candidates,
      count: 4,
      difficultyQuota: { EASY: 4 },
      recentExposure: new Map([['fam-2', 1000]]),
      longTermSeenFamilies: new Set(['fam-6', 'fam-7']),
      rng: fixedRng(),
    });
    expect(daily.fallbackReason).toBeNull();
    expect(daily.unseenCount).toBe(4);
  });
});
