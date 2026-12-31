import { describe, expect, it } from 'vitest';
import { nameProblem } from '../src/lib/nickname-filter';

describe('nickname filter', () => {
  it.each(['幹你娘', '機 掰', '雞.巴.王', 'ＦＵＣＫ', 'f u c k', 'sh1t', 'b1tch', 'ㄍㄋㄋ', 'SEX', '支那人', '約砲王'])(
    'refuses %s',
    (name) => expect(nameProblem(name)).toBe('BLOCKED_WORD'),
  );
  it.each(['考考你官方', 'QuizMan', 'GM', 'GM 小明', '客服小姐', 'Adm1n', '系統'])('keeps %s for staff', (name) =>
    expect(nameProblem(name)).toBe('RESERVED'),
  );
  it.each(['加賴 abc123', 'line:abc', 'www.abc.tw', 'abc.com', '0912-345-678', '@my_ig_name'])(
    'refuses contact details in %s',
    (name) => expect(nameProblem(name)).toBe('CONTACT'),
  );
  it.each([
    'Sigma',
    'Ashita',
    'Essex',
    '幹部',
    '小幹勁',
    '玩家AB12C',
    '柯基隊長',
    '操場跑者',
    '阿賴',
    '考試小達人',
    'Dogma 3',
    'Cassie',
    'peacock',
    '1994',
  ])('allows %s', (name) => expect(nameProblem(name)).toBeNull());
  it('adds the words the Owner keeps in the settings', () => {
    expect(nameProblem('壞壞蛋', ['壞蛋'])).toBe('BLOCKED_WORD');
    expect(nameProblem('好人', ['', ' '])).toBeNull();
  });
});
