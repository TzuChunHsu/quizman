import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG, sha256 } from '@ka/shared';
import type { CategoryBank } from '@ka/game-engine';
import { RoomDO, PURGE_AFTER_MS } from '../../realtime/src/room-do';
import type { RealtimeEnv } from '../../realtime/src/api-client';
import { createRoomState, type Effect } from '../../realtime/src/room-core';
import { publishSynthetic, SECRETS, setup, uid, type Harness } from './helpers';

const bank: CategoryBank = {
  schemaVersion: 1,
  id: 'fixture-fruits',
  nameZhTW: '水果',
  nameEn: 'Fruits',
  boundaryZhTW: '常見水果',
  categoryType: 'OPEN',
  difficulty: 'EASY',
  ageRating: 'ALL',
  coverAssetId: null,
  iconAssetId: null,
  profile: 'default-v1',
  closedSet: null,
  volatile: false,
  sources: [{ text: 'synthetic regression fixture' }],
  license: 'CC0',
  origin: 'HUMAN',
  isTestData: true,
  review: { status: 'APPROVED', reviewer: 'fixture', reviewedAt: '2026-12-01T00:00:00Z' },
  publishStatus: 'PUBLISHED',
  enabled: true,
  version: 1,
  answers: [{ id: 'fixture-fruits.0001', canonical: '番茄', synonyms: [], aliases: [] }],
  confusables: [],
  banned: [],
};
const cfg = { ...DEFAULT_CONFIG, flags: { ...DEFAULT_CONFIG.flags, csCommunityCollection: true } };
const releaseId = 'fixture-candidate-transport';
type CandidateBatch = Extract<Effect, { kind: 'CS_CANDIDATES_FLUSH' }>;
type Pending = {
  id: string;
  batch: CandidateBatch;
  attempts: number;
  nextAttemptAt?: number;
  participantIds: string[];
};

function finishedRoom(terminalAt: number, item: Pending, keepStatusPending = false) {
  const matchId = item.batch.matchId;
  const state = createRoomState({
    roomId: matchId,
    matchId,
    code: null,
    kind: 'ROOM',
    hostId: item.participantIds[0]!,
    settings: {
      answerMode: 'MULTIPLE_CHOICE',
      topicIds: [],
      difficulty: 'MIXED',
      questionCount: 10,
      timeLimitMs: 15_000,
      maxPlayers: 2,
      comboClimax: true,
      speedEnabled: true,
      pressureTrial: false,
    },
    releaseId,
    configHash: 'fixture',
    now: terminalAt,
    cfg,
  });
  type Initial = {
    state: typeof state;
    pendingSettlement: boolean;
    terminalAt: number;
    pendingRoomStatus?: 'CLOSED';
    candidateOutbox: Pending[];
  };
  let data = new Map<string, unknown>([
    [
      'room',
      {
        state: { ...state, phase: 'FINISHED', endedAt: terminalAt },
        pendingSettlement: false,
        terminalAt,
        pendingRoomStatus: keepStatusPending ? 'CLOSED' : undefined,
        candidateOutbox: [item],
      } satisfies Initial,
    ],
  ]);
  let alarm: number | null = null;
  const context = {
    storage: {
      get: async (k: string) => structuredClone(data.get(k)),
      list: async () => new Map(),
      transaction: async (run: (tx: DurableObjectTransaction) => Promise<void>) => {
        const next = structuredClone(data);
        let nextAlarm = alarm;
        await run({
          put: async (k: string, value: unknown) => next.set(k, structuredClone(value)),
          delete: async (k: string) => next.delete(k),
          setAlarm: async (time: number) => {
            nextAlarm = time;
          },
          deleteAlarm: async () => {
            nextAlarm = null;
          },
        } as unknown as DurableObjectTransaction);
        data = next;
        alarm = nextAlarm;
      },
    },
    getWebSockets: () => [],
  } as unknown as DurableObjectState;
  return {
    wake: (env: RealtimeEnv) => new RoomDO(context, env).alarm(),
    pending: () => structuredClone((data.get('room') as Initial | undefined)?.candidateOutbox),
    purged: () => data.get('purged'),
    alarm: () => alarm,
  };
}

describe.skipIf(!process.env.TEST_DATABASE_URL)('candidate delivery through signed API and PostgreSQL', () => {
  let h: Harness;
  const participants = [uid(), uid()].sort();
  beforeAll(async () => {
    h = await setup('candidate_delivery_chain', {
      overrides: {
        categoryBanks: {
          current: async (id) => (!id || id === bank.id ? [bank] : []),
          exact: async (id, version) => (id === bank.id && version === bank.version ? bank : null),
        },
      },
    });
    await publishSynthetic(h, { releaseId, seq: 1, config: { flags: { csCommunityCollection: true } } });
  }, 60_000);
  afterAll(async () => h?.close());

  function makePending(matchId = uid(), answer = '蓮霧'): Pending {
    return {
      id: uid(),
      attempts: 0,
      participantIds: participants,
      batch: {
        kind: 'CS_CANDIDATES_FLUSH',
        matchId,
        items: [
          {
            receiptKey: 'fixture-' + uid(),
            categoryId: bank.id,
            normalizedAnswer: answer,
            displayAnswer: answer,
            bankVersion: bank.version,
            normalizationVersion: bank.profile,
            acceptedAtMs: h.clock.now(),
          },
        ],
      },
    };
  }

  function binding(fetch: (req: Request) => Promise<Response>): RealtimeEnv {
    return {
      API: { fetch },
      ROOMS: {} as DurableObjectNamespace,
      MATCHMAKER: {} as DurableObjectNamespace,
      SERVICE_SIGNING_SECRET: SECRETS.serviceSigning,
      TICKET_SECRET: SECRETS.ticket,
    };
  }

  it('recovers a persisted pending batch after database failure and a lost post-commit ACK', async () => {
    const start = h.clock.now();
    const time = vi.spyOn(Date, 'now').mockImplementation(h.clock.now);
    const logs = vi.spyOn(console, 'error').mockImplementation(() => {});
    const item = makePending();
    const key = item.batch.items[0]!.receiptKey;
    const room = finishedRoom(start, item);
    const confirmations: unknown[] = [];
    const bodies: Request[] = [];
    let loseAck = true;
    const transport = binding(async (req) => {
      const candidate = new URL(req.url).pathname === '/internal/survival/candidates';
      if (candidate) bodies.push(req.clone());
      const res = await h.app.fetch(req);
      if (candidate) {
        confirmations.push({ status: res.status, body: await res.clone().json() });
        if (res.ok && loseAck) {
          loseAck = false;
          throw new Error('synthetic ACK lost after API completed');
        }
      }
      return res;
    });
    const rows =
      () => h.admin`SELECT accepted_count, distinct_match_count, distinct_account_count, distinct_group_hash_count
      FROM game.cs_candidate_answers WHERE category_id=${bank.id} AND normalized_answer='蓮霧'`;
    try {
      await h.admin.unsafe(`CREATE FUNCTION game.fixture_candidate_failure() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN RAISE EXCEPTION 'synthetic PostgreSQL write failure'; END $$;
        CREATE TRIGGER fixture_candidate_failure BEFORE INSERT ON game.cs_candidate_receipts
        FOR EACH ROW EXECUTE FUNCTION game.fixture_candidate_failure();`);
      try {
        await room.wake(transport);
        expect(confirmations[0]).toMatchObject({ status: 500 });
        expect(await rows()).toEqual([]);
        expect(room.pending()?.[0]).toMatchObject({ id: item.id, attempts: 1, nextAttemptAt: start + 5_000 });
        expect(room.alarm()).toBe(start + 5_000);
      } finally {
        await h.admin.unsafe(
          'DROP TRIGGER fixture_candidate_failure ON game.cs_candidate_receipts; DROP FUNCTION game.fixture_candidate_failure();',
        );
      }
      h.clock.advance(4_999);
      await room.wake(transport);
      expect(bodies).toHaveLength(1);
      h.clock.advance(1);
      await room.wake(transport);
      expect(confirmations[1]).toMatchObject({ status: 200, body: { data: { accepted: 1 } } });
      expect(room.pending()?.[0]).toMatchObject({ id: item.id, attempts: 2, nextAttemptAt: start + 15_000 });
      expect(await rows()).toEqual([
        { accepted_count: 1, distinct_match_count: 1, distinct_account_count: 2, distinct_group_hash_count: 1 },
      ]);

      await h.admin`UPDATE game.cs_candidate_receipts SET expires_at=now() - interval '1 minute' WHERE receipt_key=${key}`;
      h.clock.advance(10_000);
      await room.wake(transport);
      expect(confirmations[2]).toMatchObject({
        status: 200,
        body: { data: { accepted: 0, skippedDuplicates: 1, skippedIneligible: 0 } },
      });
      expect(room.pending()).toEqual([]);
      const firstBodies = await Promise.all(bodies.map((req) => req.json()));
      expect(firstBodies).toEqual(Array(3).fill(firstBodies[0]));
      expect(firstBodies[0]).toMatchObject({
        releaseId,
        matchId: item.batch.matchId,
        groupHash: await sha256(participants.join(',')),
      });
      expect(await rows()).toEqual([
        { accepted_count: 1, distinct_match_count: 1, distinct_account_count: 2, distinct_group_hash_count: 1 },
      ]);

      await finishedRoom(h.clock.now(), makePending(item.batch.matchId)).wake(transport);
      await finishedRoom(h.clock.now(), makePending()).wake(transport);
      expect(await rows()).toEqual([
        { accepted_count: 3, distinct_match_count: 2, distinct_account_count: 2, distinct_group_hash_count: 1 },
      ]);
      expect(await h.admin`SELECT 1 FROM game.cs_candidate_receipts WHERE receipt_key=${key}`).toHaveLength(1);
    } finally {
      logs.mockRestore();
      time.mockRestore();
      h.clock.t = start;
    }
  });

  it('schedules the candidate privacy deadline even while unrelated room status retries are pending', async () => {
    const start = h.clock.now();
    const time = vi.spyOn(Date, 'now').mockImplementation(h.clock.now);
    const logs = vi.spyOn(console, 'error').mockImplementation(() => {});
    const room = finishedRoom(start, makePending(uid(), '楊梅'), true);
    let attempts = 0;
    const api = binding(async (req) => {
      const path = new URL(req.url).pathname;
      if (path === '/internal/survival/candidates') attempts++;
      return path.endsWith('/status') || path === '/internal/survival/candidates'
        ? Response.json({ error: { code: 'TEMPORARY_UNAVAILABLE' } }, { status: 503 })
        : h.app.fetch(req);
    });
    try {
      h.clock.advance(PURGE_AFTER_MS - 1);
      await room.wake(api);
      expect(attempts).toBe(1);
      expect(room.pending()?.[0]).toMatchObject({ attempts: 1 });
      expect(room.alarm()).toBe(start + PURGE_AFTER_MS);
      h.clock.advance(1);
      await room.wake(api);
      expect(attempts).toBe(1);
      expect(room.pending()).toEqual([]);
      expect(room.purged()).toBeUndefined();
      expect(room.alarm()).toBeGreaterThan(h.clock.now());
    } finally {
      logs.mockRestore();
      time.mockRestore();
      h.clock.t = start;
    }
  });

  it('ends pending room delivery at 24 hours without expiring PostgreSQL receipt evidence', async () => {
    const start = h.clock.now();
    const time = vi.spyOn(Date, 'now').mockImplementation(h.clock.now);
    const logs = vi.spyOn(console, 'error').mockImplementation(() => {});
    const pending = makePending(uid(), '桑椹');
    const key = pending.batch.items[0]!.receiptKey;
    const room = finishedRoom(start, pending);
    let calls = 0;
    const api = binding(async (req) => {
      const res = await h.app.fetch(req);
      if (new URL(req.url).pathname !== '/internal/survival/candidates') return res;
      calls++;
      expect(res.status).toBe(200);
      throw new Error('synthetic ACK lost');
    });
    try {
      h.clock.advance(PURGE_AFTER_MS - 1);
      await room.wake(api);
      expect(calls).toBe(1);
      expect(room.pending()?.[0]).toMatchObject({ attempts: 1 });
      expect(room.alarm()).toBe(start + PURGE_AFTER_MS);
      h.clock.advance(1);
      await room.wake(api);
      expect(calls).toBe(1);
      expect(room.pending()).toBeUndefined();
      expect(room.purged()).toBe(start);
      expect(room.alarm()).toBeNull();
      expect(
        await h.admin`SELECT 1 FROM game.cs_candidate_receipts WHERE receipt_key=${key}
        AND expires_at > created_at + interval '1 day'`,
      ).toHaveLength(1);
    } finally {
      logs.mockRestore();
      time.mockRestore();
      h.clock.t = start;
    }
  });
});
