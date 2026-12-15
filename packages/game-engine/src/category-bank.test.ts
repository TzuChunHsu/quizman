import { describe, expect, it } from 'vitest';
import {
  bankPlayable,
  buildCategoryIndex,
  categoryKey,
  judgeCategory,
  type CategoryAnswer,
  type CategoryBank,
} from './category-bank';

function bank(over: Partial<CategoryBank> = {}): CategoryBank {
  const answers: CategoryAnswer[] = Array.from({ length: 24 }, (_, i) => ({
    id: `vegetables.${String(i + 1).padStart(4, '0')}`,
    canonical: `項目${i}號`,
  }));
  answers[0] = { id: 'vegetables.0001', canonical: '番茄', synonyms: ['西紅柿'], aliases: ['Tomato'] };
  answers[1] = {
    id: 'vegetables.0002',
    canonical: '馬鈴薯',
    synonyms: ['土豆', '洋芋', '薯仔'],
    aliases: ['Potato', 'じゃがいも'],
    variants: ['马铃薯'],
  };
  answers[2] = { id: 'vegetables.0003', canonical: '臺灣山蘇' };
  return {
    schemaVersion: 1,
    id: 'vegetables',
    nameZhTW: '蔬菜',
    nameEn: 'Vegetables',
    boundaryZhTW: '一般當作蔬菜食用的植物。',
    difficulty: 'EASY',
    ageRating: 'ALL',
    coverAssetId: null,
    iconAssetId: null,
    profile: 'default-v1',
    closedSet: null,
    volatile: false,
    sources: [{ text: '待查證' }],
    license: 'TBD-ai-draft',
    origin: 'AI_DRAFT',
    isTestData: false,
    review: { status: 'UNREVIEWED', reviewer: null, reviewedAt: null },
    publishStatus: 'DRAFT',
    enabled: false,
    version: 1,
    answers,
    confusables: [{ value: '玉米', reason: 'treated as a grain' }],
    banned: [{ value: '大麻', reason: 'not allowed' }],
    ...over,
  };
}

describe('category judge', () => {
  const index = buildCategoryIndex(bank());

  it('maps canonical, synonyms, aliases and variants to one answer id', () => {
    expect(judgeCategory('西紅柿', index, new Set())).toEqual({
      kind: 'VALID',
      answerId: 'vegetables.0001',
      canonical: '番茄',
    });
    expect(judgeCategory(' tomato ', index, new Set())).toMatchObject({ answerId: 'vegetables.0001' });
    expect(judgeCategory('马铃薯', index, new Set())).toMatchObject({ answerId: 'vegetables.0002' });
    for (const alias of ['薯仔', 'POTATO', 'じゃがいも']) {
      expect(judgeCategory(alias, index, new Set())).toMatchObject({ answerId: 'vegetables.0002' });
      expect(judgeCategory(alias, index, new Set(['vegetables.0002']))).toMatchObject({ kind: 'DUPLICATE' });
    }
    expect(judgeCategory('台灣山蘇', index, new Set())).toMatchObject({ answerId: 'vegetables.0003' });
    expect(index.size).toBe(24);
  });

  it('a synonym of a used answer is a duplicate', () => {
    expect(judgeCategory('洋芋', index, new Set(['vegetables.0002']))).toEqual({
      kind: 'DUPLICATE',
      answerId: 'vegetables.0002',
      canonical: '馬鈴薯',
    });
  });

  it('separates confusable, banned, unknown, empty and malformed input', () => {
    expect(judgeCategory('玉米', index, new Set())).toEqual({ kind: 'INVALID', reason: 'CONFUSABLE' });
    expect(judgeCategory('大麻', index, new Set())).toEqual({ kind: 'INVALID', reason: 'BANNED' });
    expect(judgeCategory('番', index, new Set())).toEqual({ kind: 'INVALID', reason: 'NOT_IN_CATEGORY' });
    expect(judgeCategory('   ', index, new Set())).toEqual({ kind: 'INVALID', reason: 'EMPTY' });
    expect(judgeCategory('x'.repeat(300), index, new Set())).toEqual({ kind: 'INVALID', reason: 'MALFORMED' });
  });

  it('refuses to index an ambiguous bank', () => {
    const b = bank();
    b.answers[1]!.aliases = ['番茄'];
    expect(() => buildCategoryIndex(b)).toThrow(/resolves to/);
    const c = bank({ confusables: [{ value: 'Tomato', reason: 'x' }] });
    expect(() => buildCategoryIndex(c)).toThrow(/is accepted/);
    const d = bank();
    d.answers[3]!.id = d.answers[4]!.id;
    expect(() => buildCategoryIndex(d)).toThrow(/duplicate answer id/);
    expect(() => categoryKey('x', 'nope')).toThrow(/unknown normalization profile/);
  });
});

describe('bank playability', () => {
  const approved: Partial<CategoryBank> = {
    origin: 'HUMAN',
    review: { status: 'APPROVED', reviewer: 'Reviewer', reviewedAt: '2026-12-12' },
    publishStatus: 'PUBLISHED',
    enabled: true,
  };

  it('never plays an AI draft, an unpublished or a test category', () => {
    expect(bankPlayable(bank(), 2)).toEqual({ ok: false, reason: 'NOT_PUBLISHED' });
    expect(bankPlayable(bank({ ...approved, origin: 'AI_DRAFT' }), 2)).toEqual({ ok: false, reason: 'NOT_APPROVED' });
    expect(bankPlayable(bank({ ...approved, isTestData: true }), 2)).toEqual({ ok: false, reason: 'TEST_DATA' });
  });

  it('enforces integer room limits independently of answer count', () => {
    for (const size of [1, 2.5, NaN]) expect(bankPlayable(bank(approved), size).ok).toBe(false);
    expect(bankPlayable(bank({ ...approved, answers: [] }), 8).ok).toBe(false);
    expect(bankPlayable(bank(approved), 8)).toEqual({ ok: true });
    expect(bankPlayable(bank(approved), 9)).toEqual({ ok: false, reason: 'INVALID_PLAYERS' });
  });
});
