import { describe, expect, it } from 'vitest';
import { jaccard, validateBank } from './validate';
import { csvToAuthoring, parseCsv } from './csv';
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
  it('rejects option-dependent text prompts but permits them in MC-only questions', () => {
    const q = {
      ...base,
      prompt: '下列哪一座山是台灣最高峰？',
      mc: { options: ['玉山', '雪山', '合歡山', '阿里山'], correctIndex: 0 },
    };
    expect(validateBank([q], opts).issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(
      validateBank([{ ...q, text: { canonical: '玉山', negatives: ['雪山'] } }], opts).issues.some((i) =>
        i.message.includes('stand alone'),
      ),
    ).toBe(true);
  });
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

describe('CSV importer', () => {
  const header =
    'key,fact_family,category,topics,difficulty,prompt_type,prompt,media_file,media_alt,media_license,media_holder,explanation,source_text,license,verified_at,reviewer,origin,mc_option_1,mc_option_2,mc_option_3,mc_option_4,mc_correct,text_canonical,text_aliases,text_negatives,ranked_eligible';
  const row = (o: Partial<Record<string, string>> = {}) => {
    const d: Record<string, string> = {
      key: 'k1',
      fact_family: 'f1',
      category: 'geography',
      topics: 'taiwan|mountain',
      difficulty: 'EASY',
      prompt_type: 'TEXT',
      prompt: '"台灣最高的山峰是哪一座, 請作答？"',
      media_file: '',
      media_alt: '',
      media_license: '',
      media_holder: '',
      explanation: '"說明 ""引號"" 測試"',
      source_text: 'src',
      license: 'CC-BY-4.0',
      verified_at: '',
      reviewer: '',
      origin: 'HUMAN',
      mc_option_1: '玉山',
      mc_option_2: '雪山',
      mc_option_3: '合歡山',
      mc_option_4: '阿里山',
      mc_correct: '1',
      text_canonical: '玉山',
      text_aliases: '玉山主峰',
      text_negatives: '雪山',
      ranked_eligible: 'false',
      ...o,
    };
    return header
      .split(',')
      .map((h) => d[h]!)
      .join(',');
  };

  it('parses quotes, commas, doubled quotes, BOM and CRLF', () => {
    expect(parseCsv('\uFEFFa,"b,c","d""e"\r\n1,2,3\r\n')).toEqual([
      ['a', 'b,c', 'd"e'],
      ['1', '2', '3'],
    ]);
    expect(() => parseCsv('a,"b')).toThrow(/unterminated/);
  });

  it('maps a row to the authoring schema and validates it', () => {
    const c = csvToAuthoring(`${header}\n${row()}\n`);
    expect(c.errors).toEqual([]);
    const r = validateBank(c.records, { now: Date.parse('2026-12-01'), volatileDays: 30, stableDays: 365 });
    expect(r.errors).toBe(0);
    expect(r.questions[0]).toMatchObject({
      prompt: '台灣最高的山峰是哪一座, 請作答？',
      explanation: '說明 "引號" 測試',
      topics: ['taiwan', 'mountain'],
      mc: { correctIndex: 0 },
      text: { canonical: '玉山', aliases: ['玉山主峰'], negatives: ['雪山'] },
    });
    expect(r.issues.some((i) => i.message.startsWith('UNVERIFIED'))).toBe(true);
  });

  it('rejects unknown/missing columns, bad mc_correct and duplicate keys', () => {
    expect(
      csvToAuthoring('key,foo\nk,1\n')
        .errors.map((e) => e.message)
        .join(),
    ).toMatch(/unknown columns: foo/);
    expect(csvToAuthoring(`${header}\n${row({ mc_correct: '5' })}\n`).errors[0]!.message).toMatch(/1–4/);
    expect(csvToAuthoring(`${header}\n${row()}\n${row()}\n`).errors[0]!.message).toMatch(/duplicate key/);
  });

  it('blocks unverified, AI-draft and placeholder rows from ranked pools', () => {
    const now = { now: Date.parse('2026-12-01'), volatileDays: 30, stableDays: 365 };
    const unverified = validateBank(csvToAuthoring(`${header}\n${row({ ranked_eligible: 'true' })}\n`).records, now);
    expect(unverified.issues.map((i) => i.message)).toContain('rankedEligible requires verifiedAt and reviewer');
    const ai = validateBank(
      csvToAuthoring(
        `${header}\n${row({ origin: 'AI_DRAFT', ranked_eligible: 'true', verified_at: '2026-11-30', reviewer: 'r' })}\n`,
      ).records,
      now,
    );
    expect(ai.issues.map((i) => i.message)).toContain('AI_DRAFT questions can never be ranked-eligible');
    const ph = validateBank(
      csvToAuthoring(`${header}\n${row({ origin: 'PLACEHOLDER', verified_at: '2026-11-30', reviewer: 'r' })}\n`)
        .records,
      now,
    );
    expect(ph.issues.map((i) => i.message)).toContain('PLACEHOLDER questions cannot be marked verified');
  });

  it('requires media for IMAGE prompts and rejects alt text that leaks the answer', () => {
    const now = { now: 0, volatileDays: 30, stableDays: 365 };
    const noMedia = validateBank(csvToAuthoring(`${header}\n${row({ prompt_type: 'IMAGE' })}\n`).records, now);
    expect(noMedia.issues.map((i) => i.message).join()).toMatch(/IMAGE prompt needs media/);
    const leak = validateBank(
      csvToAuthoring(
        `${header}\n${row({ prompt_type: 'IMAGE_TEXT', prompt: '這座山是哪一座？', media_file: 'img/a.webp', media_alt: '玉山的照片', media_license: 'CC-BY', media_holder: 'x' })}\n`,
      ).records,
      now,
    );
    expect(leak.issues.map((i) => i.message)).toContain('image alt text contains the answer');
    const alias = validateBank(
      csvToAuthoring(
        `${header}\n${row({ prompt_type: 'IMAGE_TEXT', prompt: '這座山是哪一座？', media_file: 'img/a.webp', media_alt: '新高山的照片', media_license: 'CC-BY', media_holder: 'x', text_canonical: '玉山', text_aliases: '新高山' })}\n`,
      ).records,
      now,
    );
    expect(alias.issues.map((i) => i.message)).toContain('image alt text contains the answer');
  });

  it('catches MC answer leaks and distractors the typed answer key would accept (G02)', () => {
    const mc = (key: string, extra: Record<string, unknown>) => ({ ...base, key, factFamily: key, ...extra });
    const r = validateBank(
      [
        mc('leak-prompt', {
          prompt: '玉山是台灣最高的山嗎？請選出最高的山',
          mc: { options: ['玉山', '雪山', '合歡山', '阿里山'], correctIndex: 0 },
        }),
        mc('leak-option', {
          prompt: '台灣的首都在哪個城市？',
          mc: { options: ['台北', '台北縣', '台中', '高雄'], correctIndex: 0 },
        }),
        mc('alias-clash', {
          prompt: '日治時期稱為新高山的是？',
          mc: { options: ['玉山', '新高山', '雪山', '阿里山'], correctIndex: 0 },
          text: { canonical: '玉山', aliases: ['新高山'], negatives: [] },
        }),
        mc('alt-leak', {
          prompt: '照片中是哪一座山？',
          promptType: 'IMAGE_TEXT',
          media: { file: 'img/yushan.webp', alt: '玉山主峰的雪景', license: 'CC0', holder: 'r1' },
          mc: { options: ['玉山', '雪山', '合歡山', '阿里山'], correctIndex: 0 },
        }),
      ],
      opts,
    );
    const by = (k: string) => r.issues.filter((i) => i.key === k).map((i) => `${i.level}: ${i.message}`);
    expect(by('leak-prompt')).toContain('error: prompt contains the correct MC option');
    expect(by('leak-option')).toContain(
      'warning: MC option 2 contains the correct option — players can guess it from the wording',
    );
    expect(by('alias-clash')).toContain('error: MC option 2 is a wrong option but the TEXT answer key accepts it');
    expect(by('alt-leak')).toContain('error: image alt text contains the correct MC option');
    expect(r.promptTypes).toEqual({ TEXT: 3, IMAGE_TEXT: 1 });
  });
});
