import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  graphemeCount,
  judgeKeyword,
  judgeText,
  normalizeAnswer,
  PROFILES,
  validateAnswerKey,
  validateInput,
  type TextAnswerKey,
} from './matcher';

const bubbleTea: TextAnswerKey = {
  canonical: '珍珠奶茶',
  aliases: ['珍奶', 'Bubble Tea'],
  negatives: ['奶茶', '紅茶'],
  profileId: 'default-v1',
};
const taipei101: TextAnswerKey = {
  canonical: '台北101',
  aliases: ['Taipei 101'],
  negatives: ['台北10', '台北'],
  profileId: 'default-v1',
};

describe('matcher golden fixtures (plan §02.3, §19.3)', () => {
  it('approved alias accepted; partial / substring rejected', () => {
    expect(judgeText('珍奶', bubbleTea).correct).toBe(true);
    expect(judgeText('奶茶', bubbleTea).correct).toBe(false);
    expect(judgeText('珍珠', bubbleTea).correct).toBe(false);
    expect(judgeText('我覺得是珍珠奶茶', bubbleTea).correct).toBe(false);
  });

  it('NFKC full-width digits, variant 臺→台, case and spaces', () => {
    expect(judgeText('臺北１０１', taipei101).correct).toBe(true);
    expect(judgeText('  taipei101 ', taipei101).correct).toBe(true);
    expect(judgeText('TAIPEI 101', taipei101).correct).toBe(true);
    expect(judgeText('台北10', taipei101).correct).toBe(false);
  });

  it('accepts reviewed multilingual aliases without a separate question or locale', () => {
    const key: TextAnswerKey = {
      canonical: '東京',
      aliases: ['东京', 'Tokyo', 'Tōkyō', 'とうきょう'],
      negatives: ['大阪', 'Osaka'],
      profileId: 'default-v1',
    };
    for (const answer of ['東京', '东京', 'TOKYO', 'Ｔｏｋｙｏ', 'Tōkyō', 'とうきょう']) {
      expect(judgeText(answer, key).correct).toBe(true);
    }
    expect(judgeText('大阪', key).correct).toBe(false);
    expect(judgeText('Tokyo Osaka', key).correct).toBe(false);
  });

  it('numbers keep decimal point: 1.5 ≠ 15', () => {
    const k: TextAnswerKey = { canonical: '1.5', aliases: [], negatives: ['15'], profileId: 'default-v1' };
    expect(judgeText('1.5', k).correct).toBe(true);
    expect(judgeText('15', k).correct).toBe(false);
    expect(judgeText('１.５', k).correct).toBe(true);
  });

  it('strict profile keeps variants and case', () => {
    const k: TextAnswerKey = { canonical: '臺', aliases: [], negatives: [], profileId: 'strict-v1' };
    expect(judgeText('台', k).correct).toBe(false);
    expect(judgeText('臺', k).correct).toBe(true);
  });

  it('approved punctuation stripped; empty after normalization is wrong', () => {
    expect(judgeText('「珍珠奶茶」！', bubbleTea).correct).toBe(true);
    expect(judgeText('，。', bubbleTea)).toMatchObject({ correct: false, matched: null });
  });

  it('composed vs decomposed Unicode are equal under NFC', () => {
    const k: TextAnswerKey = { canonical: 'café', aliases: [], negatives: [], profileId: 'nfc-loose-v1' };
    expect(judgeText('café', k).correct).toBe(true);
  });
});

describe('input validation', () => {
  it('rejects empty, control, invisible, lone surrogate, too long', () => {
    expect(validateInput('   ')).toBe('EMPTY');
    expect(validateInput('ab\u0007')).toBe('CONTROL_CHAR');
    expect(validateInput('ab​c')).toBe('INVISIBLE_CHAR');
    expect(validateInput('a‮b')).toBe('INVISIBLE_CHAR');
    expect(validateInput('\uD800x')).toBe('INVALID_UNICODE');
    expect(validateInput('字'.repeat(65))).toBe('TOO_LONG');
    expect(validateInput('字'.repeat(64))).toBe(null);
    expect(validateInput('😀'.repeat(65))).toBe('TOO_LONG');
    expect(validateInput('a'.repeat(64))).toBe(null);
  });
});

describe('publish gate', () => {
  it('positive/negative collision rejects the key', () => {
    const bad: TextAnswerKey = {
      canonical: '台北101',
      aliases: [],
      negatives: ['臺北１０１'],
      profileId: 'default-v1',
    };
    expect(validateAnswerKey(bad).map((i) => i.code)).toContain('POSITIVE_NEGATIVE_COLLISION');
    expect(validateAnswerKey(taipei101)).toEqual([]);
    expect(validateAnswerKey({ ...taipei101, aliases: ['臺北101'] }).map((i) => i.code)).toContain('DUPLICATE_ALIAS');
  });

  it('grapheme count for hints', () => {
    expect(graphemeCount('珍珠奶茶')).toBe(4);
    expect(graphemeCount('👨‍👩‍👧')).toBe(1);
  });
});

describe('properties', () => {
  it('normalization is idempotent for every profile', () => {
    for (const p of Object.values(PROFILES)) {
      fc.assert(
        fc.property(
          fc.string({ maxLength: 40 }),
          (s) => normalizeAnswer(normalizeAnswer(s, p), p) === normalizeAnswer(s, p),
        ),
      );
    }
  });
  it('canonical always judges correct when key is valid', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[a-z0-9一-龥]{1,20}$/),
        (s) => judgeText(s, { canonical: s, aliases: [], negatives: [], profileId: 'default-v1' }).correct,
      ),
    );
  });
});

describe('judgeKeyword (極限攻防)', () => {
  const key = (canonical: string, aliases: string[], negatives: string[] = []) => ({
    canonical,
    aliases,
    negatives,
    profileId: 'default-v1',
  });
  const t101 = key('台北101', ['101', '101大樓', 'Taipei 101'], ['台北車站']);
  const ok = (raw: string, k = t101, slack = 8) => judgeKeyword(raw, k, slack).correct;

  it('accepts any input that names a key word', () => {
    for (const raw of ['台北101', '101', '101大樓', '臺北101', '這是台北101', 'taipei101', '台北 101 大樓'])
      expect(ok(raw)).toBe(true);
    expect(ok('台北車站')).toBe(false);
    expect(ok('大樓')).toBe(false);
  });

  it('caps the words around the key word, so a guess list does not pass', () => {
    expect(ok('我覺得是101', t101, 8)).toBe(true);
    expect(ok('台北車站新光三越高雄八五大樓101', t101, 8)).toBe(false);
    expect(ok('這是101', t101, 0)).toBe(false);
    expect(ok('101', t101, 0)).toBe(true);
  });

  it('lets an approved wrong answer win unless it is part of the matched form', () => {
    const rooster = key('公雞', ['雞', 'rooster'], ['母雞', '火雞']);
    expect(ok('公雞', rooster)).toBe(true);
    expect(ok('一隻雞', rooster)).toBe(true);
    expect(ok('母雞', rooster)).toBe(false);
    expect(ok('公雞母雞', rooster)).toBe(false);
    const city = key('新竹市', [], ['新竹']);
    expect(ok('新竹市', city)).toBe(true);
    expect(ok('新竹', city)).toBe(false);
  });

  it('reports which form matched', () => {
    expect(judgeKeyword('101大樓', t101, 8).matched).toBe(1);
    expect(judgeKeyword('這是台北101', t101, 8).matched).toBe('canonical');
    expect(judgeKeyword('', t101, 8)).toMatchObject({ correct: false, matched: null });
  });
});
