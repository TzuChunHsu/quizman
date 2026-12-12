import { describe, expect, it } from 'vitest';
import {
  bankPlayable,
  buildCategoryIndex,
  judgeCategory,
  normalizeCategoryInput,
  validateCategoryBank,
  type CategoryBank,
} from './category-bank';

function bank(over: Partial<CategoryBank> = {}): CategoryBank {
  const answers = Array.from({ length: 24 }, (_, i) => ({
    id: `item-${i}`,
    canonical: `項目${i}號`,
    aliases: [] as string[],
  }));
  answers[0] = { id: 'tomato', canonical: '番茄', aliases: ['西紅柿', 'Tomato'] };
  answers[1] = { id: 'potato', canonical: '馬鈴薯', aliases: ['土豆', '洋芋'] };
  return {
    schemaVersion: 1,
    categoryId: 'vegetables',
    nameZh: '蔬菜',
    nameEn: 'Vegetables',
    difficulty: 'easy',
    minAge: 0,
    status: 'AI_DRAFT',
    version: 1,
    source: { kind: 'AI_DRAFT', notes: 'Generated draft; needs human review.' },
    reviewedBy: null,
    coverAssetId: 'cs-cover-vegetables',
    iconAssetId: 'cs-icon-vegetables',
    minPlayableAnswers: 20,
    answers,
    banned: ['大麻'],
    disputed: [{ text: '玉米', decision: 'REJECT', reason: 'Treated as a grain in this category.' }],
    ...over,
  };
}

const errors = (b: unknown) =>
  validateCategoryBank(b)
    .filter((i) => i.level === 'error')
    .map((i) => i.code);

describe('category bank validation', () => {
  it('accepts a well-formed AI draft', () => expect(errors(bank())).toEqual([]));

  it('rejects an alias that collides with another answer after normalisation', () => {
    const b = bank();
    b.answers[1]!.aliases.push(' tomato ');
    expect(errors(b)).toContain('ALIAS_COLLISION');
  });

  it('rejects duplicate ids and bad slugs', () => {
    const b = bank();
    b.answers[2]!.id = 'tomato';
    b.answers[3]!.id = 'Bad Id';
    expect(errors(b)).toEqual(expect.arrayContaining(['DUPLICATE_ID', 'ANSWER_ID']));
  });

  it('never lets an AI draft claim human approval', () => {
    expect(errors(bank({ status: 'APPROVED', reviewedBy: null }))).toContain('APPROVED_WITHOUT_REVIEW');
    expect(errors(bank({ status: 'APPROVED', reviewedBy: 'someone' }))).toContain('AI_DRAFT_APPROVED');
    expect(errors(bank({ reviewedBy: 'someone' }))).toContain('AI_DRAFT_REVIEWER');
  });

  it('rejects banned words and REJECT disputes that are accepted answers', () => {
    expect(errors(bank({ banned: ['番茄'] }))).toContain('BANNED_IS_ANSWER');
    expect(errors(bank({ disputed: [{ text: '土豆', decision: 'REJECT', reason: 'x' }] }))).toContain(
      'DISPUTED_REJECT',
    );
    expect(
      errors(bank({ disputed: [{ text: '玉米', decision: 'ACCEPT', answerId: 'tomato', reason: 'x' }] })),
    ).toContain('DISPUTED_ACCEPT');
  });

  it('warns when the bank is below its playable minimum', () => {
    const b = bank();
    b.answers = b.answers.slice(0, 5);
    const issues = validateCategoryBank(b);
    expect(issues.find((i) => i.code === 'BELOW_MIN_PLAYABLE')?.level).toBe('warning');
  });
});

describe('category judging', () => {
  const index = buildCategoryIndex(bank());

  it('maps synonyms, case and width variants to one answer id', () => {
    expect(judgeCategory('西紅柿', index, new Set())).toMatchObject({
      kind: 'VALID',
      answerId: 'tomato',
      canonical: '番茄',
    });
    expect(judgeCategory('ＴＯＭＡＴＯ', index, new Set())).toMatchObject({ kind: 'VALID', answerId: 'tomato' });
    expect(judgeCategory(' 番 茄！', index, new Set())).toMatchObject({ kind: 'VALID', answerId: 'tomato' });
  });

  it('treats a synonym of a used answer as a duplicate', () => {
    expect(judgeCategory('土豆', index, new Set(['potato']))).toMatchObject({ kind: 'DUPLICATE', answerId: 'potato' });
  });

  it('rejects unknown, banned, empty and malformed input without fuzzy matching', () => {
    expect(judgeCategory('番', index, new Set())).toEqual({ kind: 'INVALID', reason: 'NOT_IN_CATEGORY' });
    expect(judgeCategory('番茄醬', index, new Set())).toEqual({ kind: 'INVALID', reason: 'NOT_IN_CATEGORY' });
    expect(judgeCategory('大麻', index, new Set())).toEqual({ kind: 'INVALID', reason: 'BANNED' });
    expect(judgeCategory('   ', index, new Set())).toEqual({ kind: 'INVALID', reason: 'EMPTY' });
    expect(judgeCategory('a\u0000b', index, new Set())).toEqual({ kind: 'INVALID', reason: 'MALFORMED' });
    expect(judgeCategory('x'.repeat(500), index, new Set())).toEqual({ kind: 'INVALID', reason: 'MALFORMED' });
  });

  it('refuses to index an invalid bank', () => {
    expect(() => buildCategoryIndex(bank({ banned: ['番茄'] }))).toThrow(/invalid/);
  });

  it('normalises deterministically', () => {
    expect(normalizeCategoryInput('Tomato')).toBe(normalizeCategoryInput('ｔｏｍａｔｏ'));
  });
});

describe('bank playability', () => {
  it('only plays approved banks with enough answers for the room', () => {
    expect(bankPlayable(bank(), 2)).toEqual({ ok: false, reason: 'NOT_APPROVED' });
    const approved = bank({ status: 'APPROVED', reviewedBy: 'reviewer', source: { kind: 'MIXED', notes: 'reviewed' } });
    expect(bankPlayable(approved, 2)).toEqual({ ok: true });
    expect(bankPlayable(approved, 6)).toEqual({ ok: false, reason: 'TOO_FEW_ANSWERS' });
  });
});
