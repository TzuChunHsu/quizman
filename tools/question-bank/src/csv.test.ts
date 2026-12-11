import { describe, expect, it } from 'vitest';
import { authoringToCsv, csvToAuthoring, guardCell, lineOfKey, parseCsv, unguardCell } from './csv';
import { validateBank, type AuthoringQuestion } from './validate';
import samples from '../samples/sample-questions.json';

const opts = { now: Date.parse('2026-12-10T00:00:00Z'), volatileDays: 30, stableDays: 365 };

describe('CSV export (G01)', () => {
  it('round-trips the sample bank through CSV unchanged', () => {
    const bank = validateBank(samples, opts).questions;
    const out = authoringToCsv(bank);
    expect(out.errors).toEqual([]);
    expect(out.csv.startsWith('﻿key,fact_family,')).toBe(true);
    expect(out.csv.endsWith('\r\n')).toBe(true);
    const back = csvToAuthoring(out.csv);
    expect(back.errors).toEqual([]);
    expect(validateBank(back.records, opts).questions).toEqual(bank);
  });

  it('keeps Chinese, commas, quotes, newlines and media through a round trip', () => {
    const q: AuthoringQuestion = {
      key: 'img-1',
      factFamily: 'f',
      category: 'geography',
      topics: ['taiwan', 'mountain'],
      difficulty: 'HARD',
      promptType: 'IMAGE_TEXT',
      prompt: '圖中「這座山」位於哪個縣市，\n請寫出 "縣市" 名稱？',
      explanation: '說明, 含逗號\r\n與 "引號"',
      source: { text: '來源', url: 'https://example.org/a?b=1,2' },
      license: 'CC-BY-4.0',
      volatile: true,
      verifiedAt: '2026-12-01',
      reviewer: '審稿人',
      mc: { options: ['南投縣', '嘉義縣', '花蓮縣', '台中市'], correctIndex: 1 },
      text: { canonical: '嘉義縣', aliases: ['嘉義'], negatives: ['嘉義市'], profile: 'default-v1' },
      rankedEligible: true,
      media: {
        file: 'img/a.webp',
        alt: '山景照片',
        license: 'CC0',
        holder: '某人',
        sourceUrl: 'https://example.org/i',
      },
      locale: 'zh-TW',
      origin: 'HUMAN',
    };
    const back = csvToAuthoring(authoringToCsv([q]).csv);
    expect(back.errors).toEqual([]);
    const v = validateBank(back.records, opts);
    // The importer trims cells, so only the outer whitespace of a value can change; these values have none.
    expect(v.questions).toEqual([q]);
  });

  it('neutralises formula cells on export and restores them on import', () => {
    for (const v of ['=1+1', '+886', '-5°C', '@SUM(A1)', '\tx', '\rx']) expect(guardCell(v)).toBe(`'${v}`);
    for (const v of ['玉山', "'quoted", "it's", '1-2']) expect(guardCell(v)).toBe(v);
    expect(unguardCell("'=1+1")).toBe('=1+1');
    expect(unguardCell("'plain")).toBe("'plain");

    const [q] = validateBank(samples, opts).questions;
    const evil = {
      ...q!,
      prompt: '=HYPERLINK("https://evil.example","點我")',
      mc: { options: ['-1', '+2', '@3', '=4'], correctIndex: 0 },
      text: undefined,
    };
    const csv = authoringToCsv([evil], { bom: false }).csv;
    const cells = parseCsv(csv)[1]!;
    for (const c of cells) expect(c).not.toMatch(/^[=+\-@\t\r]/);
    expect(cells).toContain('\'=HYPERLINK("https://evil.example","點我")');
    const back = csvToAuthoring(csv);
    expect(back.records[0]).toMatchObject({ prompt: evil.prompt, mc: evil.mc });
  });

  it('refuses list values that contain the "|" separator', () => {
    const [q] = validateBank(samples, opts).questions;
    const out = authoringToCsv([{ ...q!, topics: ['a|b'] }]);
    expect(out.errors).toEqual([{ key: q!.key, message: 'topics value contains "|": a|b' }]);
  });
});

describe('CSV import row errors (G01)', () => {
  it('points every problem at its CSV row, also after a skipped row', () => {
    const bank = validateBank(samples, opts).questions.slice(0, 3);
    const lines = authoringToCsv(bank, { bom: false }).csv.trimEnd().split('\r\n');
    // Break row 2 (cell count), repeat row 3's key on row 4, and make row 4 fail validation.
    const broken = [lines[0], 'only,three,cells', lines[2], lines[3]!.replace(bank[2]!.key, bank[1]!.key)];
    const conv = csvToAuthoring(broken.join('\n'));
    expect(conv.lines).toEqual([3, 4]);
    expect(conv.errors).toEqual([
      { line: 2, message: expect.stringMatching(/^expected \d+ cells, got 3$/) },
      { line: 4, message: `duplicate key ${bank[1]!.key} (also line 3)` },
    ]);
    expect(lineOfKey(conv).get(bank[1]!.key)).toBe(3);
  });
});
