import { describe, expect, it } from 'vitest';
import type { CapacityPolicy } from './category-bank';
import { mergeApprovedCandidates } from './merge-candidates';

const policy: CapacityPolicy = { schemaVersion: 1, openSetMinimumByDifficulty: { EASY: 4, NORMAL: 4, HARD: 3 } };
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function bank(over: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    id: 'veg',
    nameZhTW: '蔬菜',
    nameEn: 'Vegetables',
    boundaryZhTW: '常見可食用蔬菜。',
    difficulty: 'EASY',
    ageRating: 'ALL',
    sources: [{ text: '農業部蔬菜名錄' }],
    license: 'CC0',
    origin: 'HUMAN',
    review: { status: 'APPROVED', reviewer: 'zj', reviewedAt: '2026-12-01T00:00:00Z' },
    publishStatus: 'PUBLISHED',
    enabled: true,
    version: 3,
    answers: [
      { id: 'veg.0001', canonical: '番茄', synonyms: ['西紅柿'] },
      { id: 'veg.0002', canonical: '高麗菜', synonyms: ['甘藍'] },
      { id: 'veg.0003', canonical: '山蘇' },
      { id: 'veg.0009', canonical: '小黃瓜', aliases: ['cucumber'] },
    ],
    confusables: [{ value: '香蕉', reason: '水果' }],
    banned: [{ value: '大便', reason: '不雅' }],
    ...over,
  };
}

function candidate(n: number, displayAnswer: string, over: Record<string, unknown> = {}) {
  return {
    candidateId: id(n),
    categoryId: 'veg',
    status: 'APPROVED',
    displayAnswer,
    canonicalAnswerId: null,
    reviewedAt: '2026-12-16T00:00:00.000Z',
    distinctMatchCount: 6,
    distinctAccountCount: 11,
    state: 'PENDING_NEXT_VERSION',
    detail: null,
    ...over,
  };
}

function handoff(candidates: unknown[], currentVersions: Record<string, number | null> = { veg: 3 }) {
  return {
    format: 'quizman-cs-reviewed-candidates',
    version: 1,
    generatedAt: '2026-12-17T00:00:00.000Z',
    currentVersions,
    candidates,
  };
}

const opts = { reviewer: 'zj', reviewedAt: '2026-12-17T01:00:00.000Z', policy };

describe('approved community answers → next private bank version', () => {
  it('appends new answers, merges aliases and synonyms, and bumps the version once', () => {
    const r = mergeApprovedCandidates(
      bank(),
      handoff([
        candidate(1, '茄子'),
        candidate(2, '蕃茄', { status: 'MERGED', canonicalAnswerId: 'veg.0001' }),
        candidate(3, 'cabbage', { status: 'MERGED', canonicalAnswerId: 'veg.0002' }),
        candidate(4, ' 地瓜葉 '),
        candidate(5, '番茄'),
        candidate(6, '香蕉'),
        candidate(7, '大便'),
        candidate(8, '空心菜', { state: 'CONFLICT', detail: 'listed as confusable' }),
        candidate(9, '茄子'),
        candidate(10, '芹菜', { categoryId: 'fruit' }),
        candidate(11, 'www.example.com'),
        candidate(12, '芋頭', { status: 'MERGED', canonicalAnswerId: 'veg.0404' }),
      ]),
      opts,
    );
    expect(r.bank?.version).toBe(4);
    expect(r.bank?.review).toEqual({ status: 'APPROVED', reviewer: 'zj', reviewedAt: opts.reviewedAt });
    const ids = r.bank!.answers.map((a) => a.id);
    expect(ids).toEqual(['veg.0001', 'veg.0002', 'veg.0003', 'veg.0009', 'veg.0010', 'veg.0011']);
    expect(r.bank!.answers[4]).toMatchObject({ canonical: '茄子', note: `community candidate ${id(1)}` });
    expect(r.bank!.answers[5]!.canonical).toBe('地瓜葉');
    expect(r.bank!.answers[0]!.synonyms).toEqual(['西紅柿', '蕃茄']);
    expect(r.bank!.answers[1]!.aliases).toEqual(['cabbage']);
    const by = Object.fromEntries(r.outcomes.map((o) => [o.candidateId, [o.result, o.answerId, o.reason]]));
    expect(by).toEqual({
      [id(1)]: ['ADDED', 'veg.0010', null],
      [id(2)]: ['MERGED', 'veg.0001', null],
      [id(3)]: ['MERGED', 'veg.0002', null],
      [id(4)]: ['ADDED', 'veg.0011', null],
      [id(5)]: ['SKIPPED', null, 'already accepted as veg.0001'],
      [id(6)]: ['SKIPPED', null, 'listed as confusable; remove it from that list in review first'],
      [id(7)]: ['SKIPPED', null, 'listed as banned; remove it from that list in review first'],
      [id(8)]: ['SKIPPED', null, 'hand-off state CONFLICT (listed as confusable)'],
      [id(9)]: ['SKIPPED', null, 'already accepted as veg.0010'],
      [id(11)]: ['SKIPPED', null, 'fails the content-safety check'],
      [id(12)]: ['SKIPPED', null, 'merge target veg.0404 is not in this bank'],
    });
  });

  it('does not change the input, and returns no version when nothing applies', () => {
    const input = bank();
    const before = JSON.stringify(input);
    const r = mergeApprovedCandidates(input, handoff([candidate(1, '番茄')]), opts);
    expect(r.bank).toBeNull();
    expect(JSON.stringify(input)).toBe(before);
  });

  it('refuses a stale hand-off, an unreviewed bank, a missing reviewer and malformed files', () => {
    expect(() => mergeApprovedCandidates(bank(), handoff([candidate(1, '茄子')], { veg: 2 }), opts)).toThrow(
      /version 2 of veg, but the input bank is version 3/,
    );
    expect(() =>
      mergeApprovedCandidates(
        bank({ origin: 'AI_DRAFT', review: { status: 'UNREVIEWED', reviewer: null, reviewedAt: null } }),
        handoff([candidate(1, '茄子')]),
        opts,
      ),
    ).toThrow();
    expect(() => mergeApprovedCandidates(bank(), handoff([candidate(1, '茄子')]), { ...opts, reviewer: ' ' })).toThrow(
      /reviewer/,
    );
    expect(() =>
      mergeApprovedCandidates(bank(), { ...handoff([candidate(1, '茄子')]), reviewedBy: 'x' }, opts),
    ).toThrow();
    expect(() =>
      mergeApprovedCandidates(bank(), handoff([candidate(1, '茄子', { state: 'PUBLISHED' })]), opts),
    ).toThrow();
  });
});
