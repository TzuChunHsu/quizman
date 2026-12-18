import { describe, expect, it } from 'vitest';
import { authoringToCsv } from './csv';
import { checkDraftCsv, MAX_IMPORT_ROWS } from './drafts';
import type { AuthoringQuestion } from './validate';

const now = Date.parse('2026-12-11T00:00:00Z');
const q = (key: string, over: Partial<AuthoringQuestion> = {}): AuthoringQuestion => ({
  key,
  factFamily: `ff-${key}`,
  category: 'science',
  topics: [],
  difficulty: 'EASY',
  promptType: 'TEXT',
  prompt: `第 ${key} 題：水在攝氏幾度結冰？`,
  explanation: '標準大氣壓下，純水在攝氏 0 度結冰。',
  source: { text: '國中自然課本', url: 'https://example.org/water' },
  license: 'CC-BY-4.0',
  volatile: false,
  verifiedAt: null,
  reviewer: null,
  mc: { options: [`0 度 ${key}`, `10 度 ${key}`, `-10 度 ${key}`, `100 度 ${key}`], correctIndex: 0 },
  rankedEligible: false,
  locale: 'zh-TW',
  origin: 'HUMAN',
  ...over,
});
const sheet = (qs: AuthoringQuestion[]) => authoringToCsv(qs).csv;

describe('browser CSV import check (KI-QB-01)', () => {
  it('returns every row as a draft when there is no error', () => {
    const r = checkDraftCsv(sheet([q('a'), q('b', { prompt: '地球繞太陽一圈大約需要多少天？' })]), now);
    expect(r.ok).toBe(true);
    expect(r.errors).toBe(0);
    expect(r.questions!.map((x) => x.key)).toEqual(['a', 'b']);
    expect(r.questions!.every((x) => x.verifiedAt === null && x.reviewer === null)).toBe(true);
  });

  it('drops a reviewer and verification date with a warning: only the CMS reviewer sets them', () => {
    const r = checkDraftCsv(sheet([q('a', { verifiedAt: '2026-12-01T00:00:00Z', reviewer: 'someone' })]), now);
    expect(r.ok).toBe(true);
    expect(r.questions![0]).toMatchObject({ verifiedAt: null, reviewer: null });
    expect(r.problems).toContainEqual(expect.objectContaining({ level: 'warning', key: 'a', line: 2 }));
  });

  it('refuses image prompts, and then returns no questions at all', () => {
    const img = q('img', {
      promptType: 'IMAGE_TEXT',
      prompt: '圖中這座山是哪一座？',
      media: { file: 'peak.webp', alt: '一座高山的照片', license: 'CC-BY-4.0', holder: 'Someone' },
    });
    const r = checkDraftCsv(sheet([q('a'), img]), now);
    expect(r.ok).toBe(false);
    expect(r.questions).toBeUndefined();
    expect(r.problems).toContainEqual(expect.objectContaining({ level: 'error', key: 'img', line: 3 }));
  });

  it('names the CSV line of a broken row and writes nothing', () => {
    const csv = sheet([q('a'), q('b', { prompt: '地球繞太陽一圈大約需要多少天？' })]).replace('\r\nb,', '\r\nb,,');
    const r = checkDraftCsv(csv, now);
    expect(r.ok).toBe(false);
    expect(r.questions).toBeUndefined();
    expect(r.problems[0]).toMatchObject({ line: 3, level: 'error' });
  });

  it('refuses an empty sheet and a sheet over the row limit', () => {
    expect(checkDraftCsv('', now).ok).toBe(false);
    const header = sheet([q('a')]).split('\r\n')[0]!;
    expect(checkDraftCsv(header + '\r\n', now).ok).toBe(false);
    const many = Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) =>
      q(`k${i}`, { prompt: `第 ${i} 個問題：這是哪一個數字 ${i}？`, factFamily: `f${i}` }),
    );
    const r = checkDraftCsv(sheet(many), now);
    expect(r.ok).toBe(false);
    expect(r.problems.some((p) => p.message.includes(`at most ${MAX_IMPORT_ROWS}`))).toBe(true);
  });
});
it('round trips the audience metadata without granting publication rights', () => {
  const fields = {
    audience: 'general' as const,
    familiarity_score: 87,
    editorial_quality_score: 90,
    knowledge_depth: 2,
    niche_tags: ['fan'],
  };
  const result = checkDraftCsv(authoringToCsv([q('c', fields)]).csv, now);
  expect(result.questions?.[0]).toMatchObject(fields);
  expect(result.questions?.[0]).not.toHaveProperty('classic_eligible');
  expect(checkDraftCsv(authoringToCsv([q('bad', { ...fields, knowledge_depth: 6 })]).csv, now).ok).toBe(false);
});
