import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectCategory, seededRng, startCs, createCsState, tickCs, submitCs, currentPlayerId } from '@ka/game-engine';
import { describe, expect, it } from 'vitest';
import {
  buildBundle,
  buildCategoryIndex,
  capacityOf,
  CapacityPolicyZ,
  CategoryZ,
  contentHash,
  judgeCategory,
  validateCategory,
  validateCategoryBank,
  type CapacityPolicy,
} from './category-bank';

const policy: CapacityPolicy = {
  schemaVersion: 1,
  openSetMinimumByDifficulty: { EASY: 6, NORMAL: 4, HARD: 3 },
};
const small: CapacityPolicy = {
  ...policy,
  openSetMinimumByDifficulty: { EASY: 4, NORMAL: 4, HARD: 3 },
};

function cat(over: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    id: 'veg',
    nameZhTW: '蔬菜',
    nameEn: 'Vegetables',
    boundaryZhTW: '常見可食用蔬菜。',
    difficulty: 'EASY',
    ageRating: 'ALL',
    sources: [{ text: '待查證' }],
    license: 'TBD-ai-draft',
    origin: 'AI_DRAFT',
    review: { status: 'UNREVIEWED', reviewer: null, reviewedAt: null },
    publishStatus: 'DRAFT',
    enabled: false,
    version: 1,
    answers: [
      { id: 'veg.0001', canonical: '番茄', synonyms: ['西紅柿'], variants: [] },
      { id: 'veg.0002', canonical: '高麗菜', synonyms: ['甘藍', '包心菜'], variants: ['高丽菜'] },
      { id: 'veg.0003', canonical: '臺灣山蘇', synonyms: ['山蘇'], variants: ['山苏'] },
      { id: 'veg.0004', canonical: '小黃瓜', synonyms: ['胡瓜'], aliases: ['cucumber'], variants: ['小黄瓜'] },
    ],
    confusables: [{ value: '香蕉', reason: '水果' }],
    banned: [{ value: '大便', reason: '不雅' }],
    ...over,
  };
}

describe('category answer bank validator', () => {
  it('accepts a well-formed AI draft and reports its capacity', () => {
    const r = validateCategory(cat(), small);
    expect(r.issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(r.capacity?.status).toBe('CAPACITY_OK');
    expect(r.issues.some((i) => i.message.includes('needs human review'))).toBe(true);
  });

  it('detects alias collisions across answers, after normalisation', () => {
    const bad = cat({
      answers: [
        { id: 'veg.0001', canonical: '番茄', synonyms: ['西紅柿'] },
        { id: 'veg.0002', canonical: '小番茄', synonyms: ['西 紅 柿'] }, // same key once spaces are removed
      ],
    });
    const r = validateCategory(bad, small);
    expect(r.issues.some((i) => i.level === 'error' && i.message.includes('alias collision'))).toBe(true);
  });

  it('refuses a confusable or banned value that is also accepted', () => {
    const r = validateCategory(cat({ confusables: [{ value: '甘藍', reason: 'x' }] }), small);
    expect(r.issues.some((i) => i.message.includes('collides with accepted answer veg.0002'))).toBe(true);
    const r2 = validateCategory(cat({ banned: [{ value: 'CUCUMBER', reason: 'x' }] }), small);
    expect(r2.issues.some((i) => i.message.includes('collides'))).toBe(true);
  });

  it('refuses bad answer ids, duplicate ids and invisible characters', () => {
    const r = validateCategory(
      cat({
        answers: [
          { id: 'other.0001', canonical: '番茄' },
          { id: 'veg.0002', canonical: '茄子' },
          { id: 'veg.0002', canonical: '洋蔥​' },
        ],
      }),
      small,
    );
    const msgs = r.issues.filter((i) => i.level === 'error').map((i) => i.message);
    expect(msgs.some((m) => m.includes('must start with veg.'))).toBe(true);
    expect(msgs.some((m) => m.includes('duplicate answer id'))).toBe(true);
    expect(msgs.some((m) => m.includes('INVISIBLE_CHAR'))).toBe(true);
  });

  it('keeps AI drafts, test data and short categories out of publication', () => {
    const approvedDraft = cat({
      review: { status: 'APPROVED', reviewer: 'someone', reviewedAt: '2026-12-01' },
      publishStatus: 'PUBLISHED',
      enabled: true,
    });
    expect(validateCategory(approvedDraft, small).issues.some((i) => i.message.includes('cannot be APPROVED'))).toBe(
      true,
    );
    const invented = cat({ review: { status: 'UNREVIEWED', reviewer: 'AI', reviewedAt: null } });
    expect(validateCategory(invented, small).issues.some((i) => i.message.includes('must not carry a reviewer'))).toBe(
      true,
    );
    const human = {
      origin: 'HUMAN',
      license: 'CC-BY-4.0',
      review: { status: 'APPROVED', reviewer: 'editor-1', reviewedAt: '2026-12-01' },
      publishStatus: 'PUBLISHED',
      enabled: true,
    };
    expect(validateCategory(cat(human), small).issues.filter((i) => i.level === 'error')).toEqual([]);
    const testData = validateCategory(cat({ ...human, isTestData: true }), small);
    expect(testData.issues.some((i) => i.message.includes('can never be published'))).toBe(true);
    const tooSmall = validateCategory(cat(human), policy);
    expect(tooSmall.capacity?.status).toBe('INSUFFICIENT');
    expect(tooSmall.issues.some((i) => i.message.includes('insufficient capacity must stay DRAFT'))).toBe(true);
    const unpublishedEnabled = validateCategory(cat({ ...human, publishStatus: 'DRAFT' }), small);
    expect(unpublishedEnabled.issues.some((i) => i.message.includes('enabled requires publishStatus'))).toBe(true);
  });

  it('computes capacity for closed and open sets', () => {
    const answers = Array.from({ length: 22 }, (_, i) => ({
      id: `veg.${String(i + 1).padStart(4, '0')}`,
      canonical: `答案${i + 1}`,
    }));
    const closed = CategoryZ.parse(cat({ answers, closedSet: { expectedTotal: 22, asOf: '2026-12' } }));
    expect(capacityOf(closed, policy)).toMatchObject({ status: 'CAPACITY_OK', required: 22 });
    const incomplete = CategoryZ.parse(cat({ answers, closedSet: { expectedTotal: 23, asOf: '2026-12' } }));
    expect(capacityOf(incomplete, policy).status).toBe('INSUFFICIENT');
    const open = CategoryZ.parse(cat({ answers }));
    expect(capacityOf(open, policy).status).toBe('CAPACITY_OK');
    expect(capacityOf({ ...closed, closedSet: { expectedTotal: 21, asOf: '2026-12' } }, policy).status).toBe(
      'INSUFFICIENT',
    );
  });

  it('flags duplicate category ids across the bank', () => {
    const r = validateCategoryBank([cat(), cat()], small);
    expect(r.issues.some((i) => i.message === 'duplicate category id')).toBe(true);
  });
});

describe('category judge (shared with the server)', () => {
  const index = buildCategoryIndex(CategoryZ.parse(cat()));

  it('maps synonyms, aliases and variants to one answer id', () => {
    expect(judgeCategory('西紅柿', index, new Set())).toMatchObject({ kind: 'VALID', answerId: 'veg.0001' });
    expect(judgeCategory(' Cucumber ', index, new Set())).toMatchObject({ answerId: 'veg.0004' });
    expect(judgeCategory('小黄瓜', index, new Set())).toMatchObject({ answerId: 'veg.0004' });
    // the matcher's approved Taiwan variant map folds 臺 and 台
    expect(judgeCategory('台灣山蘇', index, new Set())).toMatchObject({ answerId: 'veg.0003' });
    expect(judgeCategory('高麗菜！', index, new Set())).toMatchObject({ answerId: 'veg.0002' });
  });

  it('rejects a synonym of an answer already used as a duplicate', () => {
    expect(judgeCategory('番茄', index, new Set(['veg.0001']))).toMatchObject({
      kind: 'DUPLICATE',
      answerId: 'veg.0001',
    });
  });

  it('separates confusable, banned, unknown and not-submitted input', () => {
    expect(judgeCategory('香蕉', index, new Set())).toEqual({ kind: 'INVALID', reason: 'CONFUSABLE' });
    expect(judgeCategory('大便', index, new Set())).toEqual({ kind: 'INVALID', reason: 'BANNED' });
    expect(judgeCategory('番', index, new Set())).toEqual({ kind: 'INVALID', reason: 'NOT_IN_CATEGORY' });
    expect(judgeCategory('   ', index, new Set())).toMatchObject({ kind: 'INVALID' });
    expect(judgeCategory('x'.repeat(65), index, new Set())).toMatchObject({ kind: 'INVALID' });
  });

  it('hashes content stably regardless of key order', () => {
    expect(contentHash({ a: 1, b: [1, { c: 2, d: 3 }] })).toBe(contentHash({ b: [1, { d: 3, c: 2 }], a: 1 }));
    const b = buildBundle([CategoryZ.parse(cat())], small, '2026-12-12T00:00:00Z');
    expect(b.items[0]).toMatchObject({ id: 'veg', version: 1 });
    expect(b.bankHash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('committed category bank', () => {
  const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../content/category-bank');
  const pol = CapacityPolicyZ.parse(JSON.parse(readFileSync(join(root, 'capacity-policy.json'), 'utf8')));
  const files = readdirSync(join(root, 'categories')).filter((f) => f.endsWith('.json'));
  const raw = files.map((f) => JSON.parse(readFileSync(join(root, 'categories', f), 'utf8')) as { id: string });

  it.each([2, 3, 4, 5, 6, 7, 8])(
    'runs every bank with %i players in both outcomes without publishing drafts',
    (size) => {
      const rng = seededRng(size);
      const ids = Array.from({ length: size }, (_, i) => String(i));
      for (const item of raw) {
        const draft = CategoryZ.parse(item);
        expect(selectCategory([draft], 'random', size, rng)).toBeNull();
        // In-memory fixture only. Do not modify the draft or persist review data.
        const fixture = {
          ...draft,
          enabled: true,
          origin: 'HUMAN',
          publishStatus: 'PUBLISHED',
          review: { status: 'APPROVED', reviewer: 'test-fixture', reviewedAt: '2026-12-12' },
        } as const;
        expect(selectCategory([draft, fixture], 'random', size, rng)).toBe(fixture);
        expect(selectCategory([fixture], draft.id, size, rng)).toBe(fixture);
        const index = buildCategoryIndex(draft);
        for (const outcome of ['FIRST_OUT', 'LAST_SURVIVOR'] as const) {
          const lobby = createCsState({
            categoryId: draft.id,
            outcome,
            maxPlayers: size,
            turnSeconds: 15,
            allowSpectators: true,
          });
          let state = tickCs(startCs(lobby, ids, index, 0, rng).state, 3000).state;
          let now = 3000;
          for (const answer of draft.answers)
            state = submitCs(state, currentPlayerId(state)!, answer.canonical, index, (now += 500)).state;
          expect(state.settledReason).toBe('BANK_EXHAUSTED');
          expect(state.players.filter((p) => p.alive)).toHaveLength(size);
          expect(tickCs(state, now + 60000).events).toEqual([]);
        }
      }
    },
  );
  it('has at least 40 categories, each named after its id', () => {
    expect(files.length).toBeGreaterThanOrEqual(40);
    raw.forEach((c, i) => expect(`${c.id}.json`).toBe(files[i]));
  });

  it('validates without errors and keeps every AI draft unpublished', () => {
    const r = validateCategoryBank(raw, pol);
    expect(r.issues.filter((i) => i.level === 'error')).toEqual([]);
    for (const x of r.results) {
      expect(x.category?.origin).toBe('AI_DRAFT');
      expect(x.category?.publishStatus).toBe('DRAFT');
      expect(x.category?.enabled).toBe(false);
      expect(x.category?.review).toEqual({ status: 'UNREVIEWED', reviewer: null, reviewedAt: null });
    }
  });
});

describe('V5 category type fields', () => {
  it('accepts an explicit type that agrees with closedSet and rules text, and rejects a mismatch or CUSTOM', () => {
    const open = validateCategory(
      cat({ categoryType: 'OPEN', acceptanceRulesZhTW: '常見蔬菜皆可', exclusionRulesZhTW: '水果不算' }),
      small,
    );
    expect(open.issues.filter((i) => i.level === 'error')).toEqual([]);
    const mismatch = validateCategory(cat({ categoryType: 'CLOSED' }), small);
    expect(mismatch.issues.some((i) => i.message.includes('must have a closedSet'))).toBe(true);
    expect(validateCategory(cat({ categoryType: 'CUSTOM' }), small).category).toBeNull();
  });
});
