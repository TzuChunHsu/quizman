import { describe, expect, it } from 'vitest';
import { battleLayout, fitText, keyboardCover, OPTION_GAP, textLines } from './stage-fit.logic';

const SHORT = ['珍珠奶茶', '蚵仔煎', '臭豆腐', '大腸包小腸'];
const LONG = [
  '因為海拔高、氣溫低，水的沸點下降，食物不容易煮熟',
  '因為空氣中的氧氣比較少，火焰燒得比平地還要旺',
  '因為紫外線比較強，會把鍋子裡的水分直接分解掉',
  '因為地心引力變大，熱水比較容易沉到鍋子的底部',
];
const used = (l: ReturnType<typeof battleLayout>, n = 4) => {
  const rows = l.columns ? Math.ceil(n / 2) : n;
  return l.board + 9 + rows * l.optionHeight + (rows - 1) * OPTION_GAP;
};

describe('a battle page that never scrolls', () => {
  const heights = [300, 360, 430, 520, 600];
  it.each(heights)('fits %i px with short and long answers, with and without a picture', (height) => {
    for (const options of [SHORT, LONG])
      for (const media of [null, { width: 1200, height: 800 }, { width: 800, height: 1200 }]) {
        const l = battleLayout({ width: 366, height, prompt: '高山上煮飯為什麼常常煮不熟？', options, media });
        expect(used(l)).toBeLessThanOrEqual(height + 1);
        // no answer loses a word: its lines fit the key it is drawn on
        expect(l.option.lines * l.option.line).toBeLessThanOrEqual(l.optionHeight - 8);
        expect(l.option.size).toBeGreaterThanOrEqual(11);
        if (media) expect(l.picture).toBeGreaterThanOrEqual(48);
      }
  });
  it('gives a picture most of a normal phone', () => {
    const l = battleLayout({
      width: 366,
      height: 560,
      prompt: '這是哪一種小吃？',
      options: SHORT,
      media: { width: 800, height: 800 },
    });
    expect(l.columns).toBe(true);
    expect(l.picture).toBeGreaterThan(320);
  });
  it('uses full rows for long answers and big letters for short ones', () => {
    expect(battleLayout({ width: 366, height: 520, prompt: '為什麼？', options: LONG }).columns).toBe(false);
    expect(battleLayout({ width: 366, height: 520, prompt: '哪一個？', options: SHORT }).option.size).toBe(21);
  });
  it('shrinks text to its box and says when it cannot', () => {
    const box = { width: 200, height: 60, max: 24, min: 12 };
    expect(fitText('短', box).size).toBe(24);
    const long = fitText('很'.repeat(40), box);
    expect(long.size).toBeLessThan(20);
    expect(long.lines * long.line).toBeLessThanOrEqual(60);
    expect(fitText('很'.repeat(400), box).fits).toBe(false);
    expect(textLines('一二三四五六', 20, 60)).toBe(3);
  });
});

describe('keyboard', () => {
  const view = { top: 60, height: 750 };
  it('is out of the way when closed', () => expect(keyboardCover(view, 844, null)).toBe(0));
  it('covers from its top edge', () => expect(keyboardCover(view, 844, { screenY: 508, height: 336 })).toBe(302));
  it('still counts when Android reports the edge below the real one', () =>
    expect(keyboardCover(view, 844, { screenY: 844, height: 336 })).toBe(302));
  it('adds nothing when the window already shrank', () =>
    expect(keyboardCover({ top: 60, height: 448 }, 844, { screenY: 508, height: 336 })).toBe(0));
});
