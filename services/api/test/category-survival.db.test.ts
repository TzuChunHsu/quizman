/**
 * Category Survival (逛三園, spec §23) API surface while the mode is behind flags.categorySurvival:
 * room creation, the host's category picker, and the bank pin the Room DO asks for at start.
 * No bank has passed human review yet, so the bundled published list is empty; the bank rules are checked with an
 * in-test bank built from a draft and marked reviewed here only (never written to content/).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { seededRng, type CategoryBank } from '@ka/game-engine';
import { DEFAULT_CONFIG, type GameConfig } from '@ka/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import { PUBLISHED_CATEGORY_BANKS } from '../src/content/category-banks.generated';
import { assertCategoryListed, pinCategoryBank, survivalCatalog } from '../src/services/category-banks';
import { validateSurvivalSettings } from '../src/services/matches';
import { SECRETS, call, publishSynthetic, setup, signedCall, token, uid, type Harness } from './helpers';

const draft = (id: string): CategoryBank =>
  JSON.parse(readFileSync(resolve(__dirname, `../../../content/category-bank/categories/${id}.json`), 'utf8'));

/** A draft treated as published and human-reviewed, for these tests only. */
const reviewed = (id: string, answers?: number): CategoryBank => {
  const b = draft(id);
  return {
    ...b,
    origin: 'HUMAN',
    review: { status: 'APPROVED', reviewer: 'test-reviewer', reviewedAt: '2026-12-12T00:00:00Z' },
    publishStatus: 'PUBLISHED',
    enabled: true,
    answers: answers === undefined ? b.answers : b.answers.slice(0, answers),
  };
};

const on = (patch: Partial<GameConfig['survival']> = {}): GameConfig => ({
  ...DEFAULT_CONFIG,
  flags: { ...DEFAULT_CONFIG.flags, categorySurvival: true },
  survival: { ...DEFAULT_CONFIG.survival, ...patch },
});

const req = {
  mode: 'CATEGORY_SURVIVAL' as const,
  categoryId: 'fruits',
  outcome: 'LAST_SURVIVOR' as const,
  maxPlayers: 4,
};

describe('category survival rules (no database)', () => {
  it('ships with no published bank until a human review is recorded', () => {
    expect(PUBLISHED_CATEGORY_BANKS).toEqual([]);
  });

  it('is off by default: settings, pin and catalog all refuse or hide the mode', () => {
    expect(DEFAULT_CONFIG.flags.categorySurvival).toBe(false);
    expect(() => validateSurvivalSettings(DEFAULT_CONFIG, req, [reviewed('fruits')])).toThrow(/disabled/);
    expect(() =>
      pinCategoryBank(DEFAULT_CONFIG, { categoryId: 'fruits', playerCount: 2 }, seededRng(1), [reviewed('fruits')]),
    ).toThrow(/disabled/);
    expect(survivalCatalog(DEFAULT_CONFIG, [reviewed('fruits')])).toEqual({ enabled: false, categories: [] });
  });

  it('validates room settings: default turn length, allowed lengths, friend-room size cap, listed category', () => {
    const banks = [reviewed('fruits')];
    const s = validateSurvivalSettings(on(), req, banks);
    expect(s).toMatchObject({
      mode: 'CATEGORY_SURVIVAL',
      answerMode: 'TEXT_ENTRY',
      timeLimitMs: 15_000,
      maxPlayers: 4,
      survival: { categoryId: 'fruits', outcome: 'LAST_SURVIVOR', turnSeconds: 15, allowSpectators: true },
    });
    expect(() =>
      validateSurvivalSettings(on({ turnSecondsOptions: [15, 20] }), { ...req, turnSeconds: 10 }, banks),
    ).toThrow(/turn length/);
    // never above the existing friend-room cap (spec §23: no capacity increase)
    const cap = Math.min(DEFAULT_CONFIG.room.maxPlayers, DEFAULT_CONFIG.survival.maxPlayers);
    expect(() => validateSurvivalSettings(on(), { ...req, maxPlayers: cap + 1 }, banks)).toThrow(/players/);
    expect(() => validateSurvivalSettings(on(), { ...req, categoryId: 'animals' }, banks)).toThrow(/unknown/);
    expect(() => assertCategoryListed('random', [])).toThrow(/no published/);
  });

  it('pins a named bank by id and version, and refuses one that is too small for the players', () => {
    const fruits = reviewed('fruits');
    const p = pinCategoryBank(on(), { categoryId: 'fruits', playerCount: 4 }, seededRng(1), [fruits]);
    expect(p).toMatchObject({ categoryId: 'fruits', version: fruits.version });
    // 3 answers per player are required by default: 10 answers fit 3 players, not 4
    const small = reviewed('fruits', 10);
    expect(pinCategoryBank(on(), { categoryId: 'fruits', playerCount: 3 }, seededRng(1), [small]).categoryId).toBe(
      'fruits',
    );
    expect(() => pinCategoryBank(on(), { categoryId: 'fruits', playerCount: 4 }, seededRng(1), [small])).toThrow(
      /no published category/,
    );
  });

  it('never pins an unreviewed, AI draft, disabled or test bank', () => {
    const cases: CategoryBank[] = [
      draft('fruits'),
      { ...reviewed('fruits'), origin: 'AI_DRAFT' },
      { ...reviewed('fruits'), enabled: false },
      { ...reviewed('fruits'), isTestData: true },
      { ...reviewed('fruits'), review: { status: 'APPROVED', reviewer: null, reviewedAt: null } },
    ];
    for (const b of cases)
      expect(() => pinCategoryBank(on(), { categoryId: 'fruits', playerCount: 2 }, seededRng(1), [b])).toThrow();
  });

  it('random picks among fitting banks only, deterministically for a seed', () => {
    const banks = [reviewed('fruits'), reviewed('animals', 6)];
    for (let seed = 1; seed < 20; seed++)
      expect(pinCategoryBank(on(), { categoryId: 'random', playerCount: 4 }, seededRng(seed), banks).categoryId).toBe(
        'fruits',
      );
  });

  it('catalog shows names, art ids and the largest room each bank serves, never answers', () => {
    const c = survivalCatalog(on(), [reviewed('fruits'), reviewed('animals', 9)]);
    expect(c.enabled).toBe(true);
    const fruits = c.categories.find((x) => x.id === 'fruits')!;
    expect(fruits).toMatchObject({ nameZhTW: '水果', coverAssetId: 'cs-cover-fruits', iconAssetId: 'cs-icon-fruits' });
    expect(fruits.maxPlayers).toBe(Math.min(DEFAULT_CONFIG.room.maxPlayers, DEFAULT_CONFIG.survival.maxPlayers));
    expect(c.categories.find((x) => x.id === 'animals')!.maxPlayers).toBe(3);
    expect(JSON.stringify(c)).not.toMatch(/"answers"|aliases|canonical/);
  });
});

describe('category survival API (flag on, nothing published)', () => {
  let h: Harness;
  let releaseId: string;
  beforeAll(async () => {
    h = await setup('category_survival');
    releaseId = 'r-cs-1';
    await publishSynthetic(h, {
      releaseId,
      seq: 1,
      config: { ...TEST_CONFIG_LAYER, flags: { categorySurvival: true } } as never,
    });
  });
  afterAll(async () => h?.close());

  it('catalog is enabled and empty', async () => {
    const r = await call(h, 'GET', '/v1/survival/categories', { token: await token(h, uid()) });
    expect(r.status, JSON.stringify(r.body.error)).toBe(200);
    expect(r.body.data).toMatchObject({ enabled: true, defaultTurnSeconds: 15, categories: [] });
  });

  it('room creation refuses an unpublished category and a random pick with no bank', async () => {
    const t = await token(h, uid());
    const named = await call(h, 'POST', '/v1/rooms', { token: t, body: req });
    expect(named.status).toBe(400);
    expect(named.body.error?.code).toBe('VALIDATION_FAILED');
    const random = await call(h, 'POST', '/v1/rooms', { token: t, body: { ...req, categoryId: 'random' } });
    expect(random.status).toBe(409);
    expect(random.body.error?.code).toBe('POOL_UNAVAILABLE');
  });

  it('the pin route answers 409 (the room refunds the entry and returns to the lobby)', async () => {
    const r = await signedCall(
      h,
      'POST',
      '/internal/category-banks/pin',
      { matchId: uid(), categoryId: 'random', playerCount: 2, releaseId },
      SECRETS.serviceSigning,
    );
    expect(r.status).toBe(409);
    expect(r.body.error?.code).toBe('POOL_UNAVAILABLE');
  });
});
