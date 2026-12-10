import { describe, expect, it } from 'vitest';
import { jaccard, validateBank } from './validate';
import samples from '../samples/sample-questions.json';

const opts = { now: Date.parse('2026-12-10T00:00:00Z'), volatileDays: 30, stableDays: 365 };
const base = {
  key: 'q1',
  factFamily: 'f1',
  category: 'geography',
  difficulty: 'EASY',
  prompt: '台灣最高的山是哪一座？',
  explanation: '玉山主峰海拔約 3,952 公尺。',
  source: { text: '內政部' },
  license: 'CC-BY-4.0',
  verifiedAt: '2026-11-01',
  reviewer: 'r1',
};

describe('question bank validator', () => {
  it('accepts a well-formed question', () => {
    const r = validateBank(
      [
        {
          ...base,
          mc: { options: ['玉山', '雪山', '合歡山', '阿里山'], correctIndex: 0 },
          text: { canonical: '玉山', aliases: ['新高山'], negatives: ['雪山'] },
        },
      ],
      opts,
    );
    expect(r.errors).toBe(0);
  });
  it('rejects duplicate options, alias/negative collisions and answer leaks', () => {
    const r = validateBank(
      [
        { ...base, key: 'a', mc: { options: ['玉山', '玉山', '合歡山', '阿里山'], correctIndex: 0 } },
        {
          ...base,
          key: 'b',
          prompt: '哪座山比玉山矮？',
          factFamily: 'f2',
          text: { canonical: '玉山', aliases: [], negatives: [] },
        },
        {
          ...base,
          key: 'c',
          prompt: '最高峰？',
          factFamily: 'f3',
          text: { canonical: '玉山', aliases: ['ＹＵ山'], negatives: ['玉　山'] },
        },
      ],
      opts,
    );
    const keys = r.issues.filter((i) => i.level === 'error').map((i) => i.key);
    expect(keys).toEqual(expect.arrayContaining(['a', 'b', 'c']));
  });
  it('flags duplicates, near-duplicates and unverified/stale items', () => {
    const r = validateBank(
      [
        { ...base, key: 'a', mc: { options: ['1', '2', '3', '4'], correctIndex: 0 } },
        { ...base, key: 'b', factFamily: 'x', mc: { options: ['1', '2', '3', '4'], correctIndex: 0 } },
        {
          ...base,
          key: 'c',
          factFamily: 'y',
          prompt: '台灣最高的山是哪一座山？',
          mc: { options: ['1', '2', '3', '4'], correctIndex: 0 },
        },
        {
          ...base,
          key: 'd',
          factFamily: 'z',
          prompt: '完全不同的問題內容在這裡',
          verifiedAt: null,
          reviewer: null,
          mc: { options: ['1', '2', '3', '4'], correctIndex: 0 },
        },
        {
          ...base,
          key: 'e',
          factFamily: 'w',
          prompt: '另一個時效性問題的內容',
          volatile: true,
          verifiedAt: '2026-01-01',
          mc: { options: ['1', '2', '3', '4'], correctIndex: 0 },
        },
      ],
      opts,
    );
    expect(r.issues.find((i) => i.key === 'b')?.message).toMatch(/duplicate/);
    expect(r.issues.find((i) => i.key === 'c')?.message).toMatch(/near-duplicate/);
    expect(r.issues.find((i) => i.key === 'd')?.message).toMatch(/UNVERIFIED/);
    expect(r.issues.find((i) => i.key === 'e')?.message).toMatch(/days old/);
    expect(jaccard('abc', 'abc')).toBe(1);
  });
  it('sample file parses without errors and is entirely UNVERIFIED', () => {
    const r = validateBank(samples as unknown[], opts);
    expect(r.errors).toBe(0);
    expect(r.issues.filter((i) => i.message.startsWith('UNVERIFIED')).length).toBe(r.questions.length);
  });
});
