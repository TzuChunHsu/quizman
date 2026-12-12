import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  buildBundle,
  buildCategoryIndex,
  capacityOf,
  CapacityPolicyZ,
  CategoryZ,
  contentHash,
  judgeCategoryAnswer,
  validateCategory,
  validateCategoryBank,
  type CapacityPolicy,
} from './category-bank';

const policy: CapacityPolicy = {
  schemaVersion: 1,
  roomMaxPlayers: 12,
  minTurnsPerPlayer: 3,
  openSetMinimumByDifficulty: { EASY: 6, NORMAL: 4, HARD: 3 },
};
const small: CapacityPolicy = {
  ...policy,
  roomMaxPlayers: 2,
  minTurnsPerPlayer: 2,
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
    expect(capacityOf(closed, policy)).toMatchObject({ status: 'CAPACITY_LIMITED', maxSupportedPlayers: 7 });
    const incomplete = CategoryZ.parse(cat({ answers, closedSet: { expectedTotal: 23, asOf: '2026-12' } }));
    expect(capacityOf(incomplete, policy).status).toBe('INSUFFICIENT');
    const open = CategoryZ.parse(cat({ answers }));
    expect(capacityOf(open, policy)).toMatchObject({ status: 'INSUFFICIENT', required: 36 });
    expect(capacityOf(open, { ...policy, roomMaxPlayers: 6 })).toMatchObject({
      status: 'CAPACITY_OK',
      maxSupportedPlayers: 6,
    });
  });

  it('flags duplicate category ids across the bank', () => {
    const r = validateCategoryBank([cat(), cat()], small);
    expect(r.issues.some((i) => i.message === 'duplicate category id')).toBe(true);
  });
});

describe('reference category judge', () => {
  const index = buildCategoryIndex(CategoryZ.parse(cat()));

  it('maps synonyms, aliases and variants to one answer id', () => {
    expect(judgeCategoryAnswer(index, '西紅柿', new Set())).toMatchObject({ result: 'ACCEPTED', answerId: 'veg.0001' });
    expect(judgeCategoryAnswer(index, ' Cucumber ', new Set())).toMatchObject({ answerId: 'veg.0004' });
    expect(judgeCategoryAnswer(index, '小黄瓜', new Set())).toMatchObject({ answerId: 'veg.0004' });
    // the matcher's approved Taiwan variant map folds 臺 and 台
    expect(judgeCategoryAnswer(index, '台灣山蘇', new Set())).toMatchObject({ answerId: 'veg.0003' });
    expect(judgeCategoryAnswer(index, '高麗菜！', new Set())).toMatchObject({ answerId: 'veg.0002' });
  });

  it('rejects a synonym of an answer already used as a duplicate', () => {
    expect(judgeCategoryAnswer(index, '番茄', new Set(['veg.0001']))).toMatchObject({
      result: 'DUPLICATE',
      answerId: 'veg.0001',
    });
  });

  it('separates confusable, banned, unknown and not-submitted input', () => {
    expect(judgeCategoryAnswer(index, '香蕉', new Set())).toEqual({ result: 'CONFUSABLE' });
    expect(judgeCategoryAnswer(index, '大便', new Set())).toEqual({ result: 'BANNED' });
    expect(judgeCategoryAnswer(index, '番', new Set())).toEqual({ result: 'NOT_IN_CATEGORY' });
    expect(judgeCategoryAnswer(index, '   ', new Set())).toMatchObject({ result: 'NOT_SUBMITTED' });
    expect(judgeCategoryAnswer(index, 'x'.repeat(65), new Set())).toMatchObject({ result: 'NOT_SUBMITTED' });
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
