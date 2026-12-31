/**
 * T04-10: what a full 12-player friend room sends down each socket. Every frame is measured as the JSON text the room
 * would put on the wire (the same envelope RoomDO builds), with the longest nicknames and long question text, so the
 * numbers are an upper bound for a normal match. The test fails when a frame or a player's total grows past the budget,
 * when an answer lock turns into a whole-room resync, or when anything sent before the reveal carries the answer.
 */
import { DEFAULT_CONFIG, WS_PROTOCOL_VERSION, type ClientMessage, type GameConfig } from '@ka/shared';
import { describe, expect, it } from 'vitest';
import {
  answer,
  createRoomState,
  envelopeSeq,
  join,
  planLoaded,
  setReady,
  snapshotFor,
  start,
  tick,
  type MatchPlan,
  type Outbound,
  type RoomState,
} from './room-core';

const cfg: GameConfig = structuredClone(DEFAULT_CONFIG);
const PLAYERS = 12;
const QUESTIONS = 10;
const MATCH = '00000000-0000-4000-8000-0000000000ff';
const ids = Array.from(
  { length: PLAYERS },
  (_, i) => `00000000-0000-4000-8000-${(i + 1).toString(16).padStart(12, '0')}`,
);
const HOST = ids[0]!;

/** Budgets, with headroom over what this test measured on 2026-12-11 (see the numbers it prints). */
const MAX_FRAME_BYTES = 16 * 1024;
/** A lock message names at most the other 11 players (one id is about 40 bytes). */
const MAX_LOCK_FRAME_BYTES = 1024;
/** Answers arrive 60 ms apart, so with 200 ms windows a question needs at most this many lock messages. */
const MAX_LOCK_FRAMES_PER_QUESTION = 5;
/** Lobby frames resend the whole lobby (12 joins + 11 ready toggles ≈ 2.2 KB each), so they are budgeted apart. */
const MAX_LOBBY_BYTES_PER_PLAYER = 64 * 1024;
const MAX_MATCH_BYTES_PER_PLAYER = 80 * 1024;

const longText = (n: number, seed: string) => `${seed}${'題'.repeat(n)}`;

function plan(): MatchPlan {
  return {
    matchId: MATCH,
    releaseId: 'r1',
    limitMs: 15_000,
    rules: cfg.pvp.mc,
    textLimits: { maxScalars: 64, maxBytes: 256 },
    questions: Array.from({ length: QUESTIONS }, (_, i) => ({
      index: i,
      public: {
        questionId: `00000000-0000-4000-9000-${i.toString(16).padStart(12, '0')}`,
        variantId: `00000000-0000-4000-a000-${i.toString(16).padStart(12, '0')}`,
        answerMode: 'MULTIPLE_CHOICE',
        promptType: 'IMAGE_TEXT',
        promptText: longText(200, `第${i + 1}題`),
        media: {
          url: `https://media.example.invalid/questions/${'x'.repeat(48)}.webp?exp=1765400000&sig=${'s'.repeat(64)}`,
          width: 1280,
          height: 720,
          alt: longText(60, 'alt'),
          mediaVersion: `00000000-0000-4000-b000-${i.toString(16).padStart(12, '0')}`,
        },
        options: ['a', 'b', 'c', 'd'].map((id) => ({ id, text: longText(40, id) })),
      },
      key: {
        answerMode: 'MULTIPLE_CHOICE',
        correctOptionId: 'a',
        optionIds: ['a', 'b', 'c', 'd'],
        canonical: null,
        aliases: [],
        negatives: [],
        profile: null,
      },
    })),
  } as unknown as MatchPlan;
}

const ans = (i: number, optionId: string, who: number): Extract<ClientMessage, { type: 'ANSWER' }> => ({
  v: 1,
  type: 'ANSWER',
  requestId: `req-${i}-${who}-${optionId}-xxxxxxxx`,
  payload: { questionIndex: i, answerMode: 'MULTIPLE_CHOICE', optionId },
});

/** The text RoomDO.apply puts on the wire for one outbound message (envelope included). */
function wire(s: RoomState, o: Outbound) {
  return JSON.stringify({
    v: WS_PROTOCOL_VERSION,
    type: o.type,
    matchId: s.matchId ?? s.roomId,
    seq: envelopeSeq(s, o.type),
    requestId: o.requestId,
    serverTime: 1_765_400_000_000,
    payload: o.payload,
  });
}

const bytes = (text: string) => new TextEncoder().encode(text).length;

describe('12-player room downstream cost (T04-10)', () => {
  it('keeps every frame and each player total inside the budget, with no resync and no early answer', () => {
    const lobbyBytes = new Map<string, number>(ids.map((id) => [id, 0]));
    const matchBytes = new Map<string, number>(ids.map((id) => [id, 0]));
    const perType = new Map<string, { count: number; max: number }>();
    let largest = 0;
    let snapshotsToAll = 0;

    const deliver = (step: { state: RoomState; out: Outbound[] }, phase: 'lobby' | 'pre-reveal' | 'reveal') => {
      for (const o of step.out) {
        const text = wire(step.state, o);
        const size = bytes(text);
        largest = Math.max(largest, size);
        const t = perType.get(o.type) ?? { count: 0, max: 0 };
        perType.set(o.type, { count: t.count + 1, max: Math.max(t.max, size) });
        expect(size, `${o.type} frame`).toBeLessThanOrEqual(MAX_FRAME_BYTES);
        if (o.type === 'SNAPSHOT' && o.to === 'all') snapshotsToAll++;
        if (phase === 'pre-reveal' && o.to === 'all')
          expect(text).not.toMatch(/correctOptionId|officialAnswer|"optionId"/);
        const targets = o.to === 'all' ? ids : [o.to];
        const bucket = phase === 'lobby' ? lobbyBytes : matchBytes;
        for (const id of targets) bucket.set(id, (bucket.get(id) ?? 0) + size);
      }
      return step.state;
    };

    let s = createRoomState({
      roomId: 'room-12',
      code: 'ABCDEF',
      kind: 'ROOM',
      hostId: HOST,
      settings: {
        answerMode: 'MULTIPLE_CHOICE',
        topicIds: ['t'],
        difficulty: 'MIXED',
        questionCount: QUESTIONS,
        timeLimitMs: 15_000,
        maxPlayers: PLAYERS,
        comboClimax: true,
        speedEnabled: true,
        pressureTrial: false,
      },
      releaseId: 'r1',
      configHash: 'h',
      now: 0,
      cfg,
    });
    ids.forEach((userId, i) => {
      s = deliver(join(cfg, s, { userId, nickname: `玩家${'名'.repeat(cfg.user.nicknameMax - 3)}${i}` }, 0), 'lobby');
    });
    for (const id of ids.slice(1)) s = deliver(setReady(s, id, true), 'lobby');
    s = deliver(start(cfg, s, HOST, MATCH, 0), 'lobby');
    s = deliver(planLoaded(cfg, s, plan(), 0), 'pre-reveal');

    let now = cfg.room.countdownMs;
    s = deliver(tick(cfg, s, now), 'pre-reveal');
    expect(s.phase).toBe('QUESTION');

    for (let q = 0; q < QUESTIONS; q++) {
      expect(s.qIndex).toBe(q);
      // a player who reconnects mid-question gets one snapshot, sized like everything else
      const resume = bytes(JSON.stringify(snapshotFor(s, ids[PLAYERS - 1]!)));
      expect(resume).toBeLessThanOrEqual(MAX_FRAME_BYTES);
      expect(JSON.stringify(snapshotFor(s, ids[PLAYERS - 1]!))).not.toMatch(/correctOptionId":"a"/);

      let lockFrames = 0;
      for (let p = 0; p < PLAYERS; p++) {
        now += 60;
        // the room's alarm: sends the locks whose window has closed
        const t = tick(cfg, s, now);
        lockFrames += t.out.filter((o) => o.type === 'PLAYER_LOCKED').length;
        for (const o of t.out) expect(bytes(wire(t.state, o))).toBeLessThanOrEqual(MAX_LOCK_FRAME_BYTES);
        s = deliver(t, 'pre-reveal');
        const r = answer(cfg, s, ids[p]!, ans(q, p % 3 === 0 ? 'b' : 'a', p), now);
        lockFrames += r.out.filter((o) => o.type === 'PLAYER_LOCKED').length;
        const last = p === PLAYERS - 1;
        if (!last) {
          // a lock is a small delta to the room, never the whole room state again
          const toAll = r.out.filter((o) => o.to === 'all');
          for (const o of toAll) {
            expect(o.type).not.toBe('SNAPSHOT');
            expect(bytes(wire(r.state, o))).toBeLessThanOrEqual(MAX_LOCK_FRAME_BYTES);
          }
        }
        s = deliver(r, last ? 'reveal' : 'pre-reveal');
      }
      expect(s.phase).toBe('REVEAL');
      expect(lockFrames).toBeLessThanOrEqual(MAX_LOCK_FRAMES_PER_QUESTION);
      now = s.phaseEndsAt; // the reveal, plus the call before the last question
      s = deliver(tick(cfg, s, now), 'pre-reveal');
    }
    expect(s.phase).toBe('FINISHED');
    expect(snapshotsToAll).toBe(0);

    const worstLobby = Math.max(...lobbyBytes.values());
    const worstMatch = Math.max(...matchBytes.values());
    // Printed so the measured cost can be copied into docs when it changes.
    console.info(
      JSON.stringify({
        players: PLAYERS,
        questions: QUESTIONS,
        largestFrameBytes: largest,
        worstPlayerLobbyBytes: worstLobby,
        worstPlayerMatchBytes: worstMatch,
        roomMatchTotalBytes: [...matchBytes.values()].reduce((a, b) => a + b, 0),
        perType: Object.fromEntries(perType),
      }),
    );
    expect(worstLobby).toBeLessThanOrEqual(MAX_LOBBY_BYTES_PER_PLAYER);
    expect(worstMatch).toBeLessThanOrEqual(MAX_MATCH_BYTES_PER_PLAYER);
  });
});
