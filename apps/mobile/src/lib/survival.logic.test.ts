import { describe, expect, it } from 'vitest';
import {
  categoryName,
  availableModes,
  randomCategoryLimit,
  cuesFor,
  eventLine,
  hostPose,
  hostSize,
  isMyTurn,
  myRejection,
  parseCatalog,
  pickerCategories,
  parseCsView,
  parseStandings,
  survivalRoomRequest,
  survivalLobbyLines,
  survivalSeatSteps,
  turnLine,
  type CsEventView,
  type CsView,
} from './survival.logic';

const view = (over: Partial<CsView> = {}): CsView => ({
  phase: 'TURN',
  settings: { categoryId: 'random', outcome: 'LAST_SURVIVOR', maxPlayers: 4, turnSeconds: 15, allowSpectators: true },
  categoryId: 'fruits',
  order: ['a', 'b', 'c'],
  players: [
    { id: 'a', alive: true, eliminatedReason: null, eliminatedOrder: null, accepted: 2 },
    { id: 'b', alive: false, eliminatedReason: 'TIMEOUT', eliminatedOrder: 1, accepted: 1 },
    { id: 'c', alive: true, eliminatedReason: null, eliminatedOrder: null, accepted: 1 },
  ],
  currentPlayerId: 'c',
  turnDeadline: 10_000,
  revealUntil: null,
  accepted: [],
  finalDuel: true,
  settledReason: null,
  placements: null,
  ...over,
});

describe('category survival catalog', () => {
  it('keeps the mode hidden unless the server says it is enabled', () => {
    expect(parseCatalog(null)).toBeNull();
    expect(parseCatalog({ enabled: false, categories: [], turnSecondsOptions: [15] })).toBeNull();
    expect(parseCatalog({ enabled: true, categories: [], turnSecondsOptions: [] })).toBeNull();
    const c = parseCatalog({
      enabled: true,
      turnSecondsOptions: [10, 15, 'x'],
      defaultTurnSeconds: 99,
      categories: [{ id: 'fruits', nameZhTW: '水果', maxPlayers: 6 }, { bad: true }],
    });
    expect(c?.turnSecondsOptions).toEqual([10, 15]);
    expect(c?.defaultTurnSeconds).toBe(10);
    expect(c?.categories.map((x) => x.id)).toEqual(['fruits']);
  });

  it('hides empty banks but keeps custom-only rooms and caps random rooms at the largest playable bank', () => {
    const empty = { enabled: true, turnSecondsOptions: [15], categories: [], consensusEnabled: true };
    expect(availableModes(parseCatalog(empty))).toEqual([]);
    expect(availableModes(parseCatalog({ ...empty, customEnabled: true }))).toEqual(['CUSTOM_CATEGORY']);
    const catalog = parseCatalog({
      ...empty,
      categories: [
        { id: 'a', nameZhTW: '水果', maxPlayers: 4 },
        { id: 'b', nameZhTW: '城市', maxPlayers: 3 },
        { id: 'c', nameZhTW: '動物', maxPlayers: 0 },
      ],
    })!;
    expect(availableModes(catalog)).toEqual(['SYSTEM_STRICT', 'SYSTEM_CONSENSUS']);
    expect(survivalSeatSteps(8, { maxPlayers: randomCategoryLimit(catalog.categories) })).toEqual([2, 3, 4]);
  });

  it('never offers more seats than the room, the mode or the category allows', () => {
    expect(survivalSeatSteps(12)).toEqual([2, 3, 4, 5, 6, 7, 8]);
    expect(survivalSeatSteps(12, { maxPlayers: 4 })).toEqual([2, 3, 4]);
    expect(survivalSeatSteps(3, { maxPlayers: 8 })).toEqual([2, 3]);
    expect(survivalSeatSteps(1)).toEqual([2]);
  });

  it('builds the create-room body the API validates', () => {
    expect(survivalRoomRequest({ categoryId: 'random', outcome: 'FIRST_OUT', turnSeconds: 20, maxPlayers: 5 })).toEqual(
      { mode: 'CATEGORY_SURVIVAL', categoryId: 'random', outcome: 'FIRST_OUT', turnSeconds: 20, maxPlayers: 5 },
    );
  });
});

describe('category survival stage', () => {
  it('drops malformed server views', () => {
    expect(parseCsView({ phase: 'TURN' })).toBeNull();
    expect(parseCsView(view())?.categoryId).toBe('fruits');
  });

  it('lines up who answers and the two after them, without the ones who are out', () => {
    const at = (currentPlayerId: string | null, over: Partial<CsView> = {}) =>
      turnLine(view({ currentPlayerId, ...over }));
    expect(at('a')).toEqual({ now: 'a', next: 'c', after: 'a' });
    expect(at('c')).toEqual({ now: 'c', next: 'a', after: 'c' });
    // nobody has been called yet
    expect(at(null).now).toBe('a');
    const all = view().players.map((p) => ({ ...p, alive: true }));
    expect(at('b', { players: all })).toEqual({ now: 'b', next: 'c', after: 'a' });
    // the last one standing
    expect(at('a', { players: all.map((p) => ({ ...p, alive: p.id === 'a' })) })).toEqual({
      now: 'a',
      next: null,
      after: 'a',
    });
  });

  it('names the category from the catalog and falls back to the id', () => {
    const cats = [{ id: 'fruits', nameZhTW: '水果' }] as never;
    expect(categoryName(view(), cats)).toBe('水果');
    expect(categoryName(view({ categoryId: 'cars' }), cats)).toBe('cars');
    expect(categoryName(view({ categoryId: null }), cats)).toBe('分類揭曉中…');
  });

  it('plays my own rejection sounds but not other players’', () => {
    const events: CsEventView[] = [
      { type: 'rejected', playerId: 'b', result: 'INVALID' },
      { type: 'rejected', playerId: 'me', result: 'DUPLICATE', canonical: '蘋果' },
      { type: 'turn', playerId: 'me', deadline: 1, turnMs: 15000, finalDuel: false },
    ];
    expect(cuesFor(events, 'me')).toEqual(['cs_duplicate', 'cs_your_turn']);
    expect(myRejection(events, 'me')).toContain('蘋果');
    expect(myRejection(events, 'b')).toContain('不在本分類');
    expect(myRejection(events, 'x')).toBeNull();
  });

  it('respects hide-others for someone else’s turn and answers', () => {
    const events: CsEventView[] = [
      { type: 'accepted', playerId: 'b', canonical: '香蕉', tookMs: 900 },
      { type: 'turn', playerId: 'c', deadline: 1, turnMs: 15000, finalDuel: false },
    ];
    expect(cuesFor(events, 'me')).toEqual(['cs_valid', 'cs_spotlight']);
    expect(cuesFor(events, 'me', true)).toEqual([]);
  });

  it('plays the winner or loser sound from the settled placements', () => {
    const settled: CsEventView = {
      type: 'settled',
      reason: 'LAST_SURVIVOR',
      placements: [
        { playerId: 'a', rank: 1, won: true, accepted: 3 },
        { playerId: 'b', rank: 2, won: false, accepted: 1 },
      ],
    };
    expect(cuesFor([settled], 'a')).toEqual(['cs_survivor']);
    expect(cuesFor([settled], 'b')).toEqual(['cs_first_out']);
    expect(cuesFor([settled], 'spectator')).toEqual([]);
  });

  it('writes ticker lines from the viewer’s side', () => {
    const name = (id: string) => (id === 'b' ? '小明' : id);
    expect(eventLine({ type: 'eliminated', playerId: 'b', reason: 'PASS' }, 'me', name)).toBe('小明 出局（放棄）');
    expect(eventLine({ type: 'accepted', playerId: 'me', canonical: '芒果', tookMs: 1 }, 'me', name)).toBe(
      '你：芒果 ✓',
    );
    expect(eventLine({ type: 'rejected', playerId: 'b', result: 'INVALID' }, 'me', name)).toBeNull();
  });

  it('sorts end standings by rank and drops malformed rows', () => {
    const rows = parseStandings([
      { userId: 'b', nickname: 'B', rank: 2, won: false, accepted: 1, eliminatedReason: 'TIMEOUT' },
      { userId: 'a', nickname: 'A', rank: 1, won: true, accepted: 3, eliminatedReason: 'NOPE' },
      { nickname: 'no id' },
    ]);
    expect(rows.map((r) => r.userId)).toEqual(['a', 'b']);
    expect(rows[0]!.eliminatedReason).toBeNull();
    expect(rows[1]!.eliminatedReason).toBe('TIMEOUT');
  });
});

describe('category survival lobby', () => {
  it('describes the room from its settings', () => {
    const lines = survivalLobbyLines({ categoryId: 'random', outcome: 'FIRST_OUT', turnSeconds: 10 }, []);
    expect(lines[0]).toBe('分類：開局時隨機揭曉');
    expect(lines[1]).toContain('最先出局者輸');
    expect(lines[2]).toContain('10 秒');
    expect(
      survivalLobbyLines({ categoryId: 'fruits', outcome: 'LAST_SURVIVOR', turnSeconds: 15 }, [
        { id: 'fruits', nameZhTW: '水果' },
      ])[0],
    ).toBe('分類：水果');
  });
});

describe('category search in the room form', () => {
  const all = ['水果', '狗的品種', '貓的品種'].map((nameZhTW, i) => ({ id: `c${i}`, nameZhTW }) as never);
  const ids = (q: string, chosen = 'random') => pickerCategories(all, q, chosen).map((c) => c.id);
  it('lists matches, and keeps the chosen category in sight', () => {
    expect(ids('')).toEqual(['c0', 'c1', 'c2']);
    expect(ids('品種')).toEqual(['c1', 'c2']);
    expect(ids('品種 貓')).toEqual(['c2']);
    expect(ids('品種', 'c0')).toEqual(['c0', 'c1', 'c2']);
    expect(ids('火車')).toEqual([]);
  });
});

describe('the host corgi', () => {
  it('cheers a counted answer, and wonders at a refused one or the last seconds', () => {
    expect(hostPose({ cheering: true, refused: true, left: 1000 })).toBe('cheer');
    expect(hostPose({ cheering: false, refused: true, left: 9000 })).toBe('puzzled');
    expect(hostPose({ cheering: false, refused: false, left: 4000 })).toBe('puzzled');
    expect(hostPose({ cheering: false, refused: false, left: 9000 })).toBe('listen');
    expect(hostPose({ cheering: false, refused: false, left: null })).toBe('listen');
  });
  it('takes the room the words leave and stays away when there is none', () => {
    expect(hostSize(260, 0)).toBe(200);
    expect(hostSize(260, 81)).toBe(167);
    expect(hostSize(260, 400)).toBe(84);
    expect(hostSize(150, 0)).toBe(0);
  });
});

describe('whose turn', () => {
  it('comes from the server state', () => {
    expect(isMyTurn(view(), 'c')).toBe(true);
    expect(isMyTurn(view(), 'a')).toBe(false);
    expect(isMyTurn(view({ phase: 'CATEGORY_REVEAL' }), 'c')).toBe(false);
  });
});
