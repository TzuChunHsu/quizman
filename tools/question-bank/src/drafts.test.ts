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

  const image = (key: string, file: string, answer: string, over: Partial<AuthoringQuestion> = {}) =>
    q(key, {
      factFamily: `ff-${key}`,
      promptType: 'IMAGE_TEXT',
      prompt: '這是什麼？',
      topics: ['fruit'],
      mc: undefined,
      text: { canonical: answer, aliases: [], negatives: [], profile: 'default-v1' },
      media: {
        file,
        alt: '桌上的一顆水果',
        license: 'CC-BY-4.0',
        holder: 'Someone',
        sourceUrl: 'https://commons.wikimedia.org/wiki/File:Example.jpg',
      },
      ...over,
    });
  const shaA = 'a'.repeat(64);
  const shaB = 'b'.repeat(64);

  it('imports image questions whose pictures were uploaded, and lets them share the words 「這是什麼？」', () => {
    const r = checkDraftCsv(sheet([image('i1', 'apple.jpg', '蘋果'), image('i2', 'pear.jpg', '梨子')]), now, {
      'apple.jpg': shaA,
      'pear.jpg': shaB,
    });
    expect(r.ok, JSON.stringify(r.problems)).toBe(true);
    expect(r.questions!.map((x) => x.media?.sha256)).toEqual([shaA, shaB]);
  });

  it('calls two image questions the same only with the same picture, answer and topics', () => {
    const files = { 'apple.jpg': shaA, 'apple-copy.jpg': shaA };
    const same = checkDraftCsv(
      sheet([image('i1', 'apple.jpg', '蘋果'), image('i2', 'apple-copy.jpg', '蘋果')]),
      now,
      files,
    );
    expect(same.ok).toBe(false);
    expect(same.problems).toContainEqual(
      expect.objectContaining({ key: 'i2', message: expect.stringContaining('same picture') }),
    );
    const otherAnswer = checkDraftCsv(
      sheet([image('i1', 'apple.jpg', '蘋果'), image('i2', 'apple-copy.jpg', '紅色', { topics: ['colors'] })]),
      now,
      files,
    );
    expect(otherAnswer.ok, JSON.stringify(otherAnswer.problems)).toBe(true);
  });

  it('across authors: one answer is one fact family in a topic, and one picture is one answer', () => {
    const files = { 'giraffe-1.jpg': shaA, 'giraffe-2.jpg': shaB };
    const twoFamilies = checkDraftCsv(
      sheet([
        image('g1', 'giraffe-1.jpg', '長頸鹿', { factFamily: 'ff-giraffe' }),
        image('g2', 'giraffe-2.jpg', '長頸鹿', { factFamily: 'ff-giraffe-2' }),
      ]),
      now,
      files,
    );
    expect(twoFamilies.ok).toBe(false);
    expect(twoFamilies.problems).toContainEqual(
      expect.objectContaining({ key: 'g2', message: expect.stringContaining('use that fact family') }),
    );
    const oneFamily = checkDraftCsv(
      sheet([
        image('g1', 'giraffe-1.jpg', '長頸鹿', { factFamily: 'ff-giraffe' }),
        image('g2', 'giraffe-2.jpg', '長頸鹿', { factFamily: 'ff-giraffe' }),
      ]),
      now,
      files,
    );
    expect(oneFamily.ok, JSON.stringify(oneFamily.problems)).toBe(true);
    const relabelled = checkDraftCsv(
      sheet([
        image('g1', 'giraffe-1.jpg', '長頸鹿', { factFamily: 'ff-giraffe' }),
        image('h1', 'giraffe-1.jpg', '馬', { factFamily: 'ff-horse' }),
      ]),
      now,
      files,
    );
    expect(relabelled.problems).toContainEqual(
      expect.objectContaining({ key: 'h1', message: expect.stringContaining('one picture has one answer') }),
    );
  });

  it('warns about one-character forms, which the duel would match inside other answers', () => {
    const r = checkDraftCsv(
      sheet([
        image('r1', 'rooster.jpg', '公雞', {
          text: { canonical: '公雞', aliases: ['雞', 'rooster'], negatives: ['母雞'], profile: 'default-v1' },
        }),
      ]),
      now,
      { 'rooster.jpg': shaA },
    );
    expect(r.ok, JSON.stringify(r.problems)).toBe(true);
    expect(r.problems).toContainEqual(
      expect.objectContaining({
        key: 'r1',
        level: 'warning',
        message: expect.stringContaining('one-character answer'),
      }),
    );
  });

  it('refuses an image question whose picture is missing or whose licence is not accepted', () => {
    const missing = checkDraftCsv(sheet([q('a'), image('img', 'peak.webp', '玉山')]), now);
    expect(missing.ok).toBe(false);
    expect(missing.questions).toBeUndefined();
    expect(missing.problems).toContainEqual(expect.objectContaining({ level: 'error', key: 'img', line: 3 }));
    const ai = image('ai', 'peak.webp', '玉山');
    ai.media!.license = 'AI-generated';
    const errorOf = (r: ReturnType<typeof checkDraftCsv>) => r.problems.find((p) => p.level === 'error')?.message;
    expect(errorOf(checkDraftCsv(sheet([ai]), now, { 'peak.webp': shaA }))).toMatch(/not accepted/);
    const noSource = image('ns', 'peak.webp', '玉山');
    delete noSource.media!.sourceUrl;
    expect(errorOf(checkDraftCsv(sheet([noSource]), now, { 'peak.webp': shaA }))).toMatch(/attribution/);
    const own = image('own', 'peak.webp', '玉山');
    own.media = { file: 'peak.webp', alt: '山的照片', license: 'OWN', holder: 'ZJ' };
    expect(checkDraftCsv(sheet([own]), now, { 'peak.webp': shaA }).ok).toBe(true);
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
