import { describe, expect, it } from 'vitest';
import { battleLayout, fitText, keyboardCover, OPTION_GAP, pitHeight, textLines } from './stage-fit.logic';

const SHORT = ['珍珠奶茶', '蚵仔煎', '臭豆腐', '大腸包小腸'];
const LONG = [
  '因為海拔高、氣溫低，水的沸點下降，食物不容易煮熟',
  '因為空氣中的氧氣比較少，火焰燒得比平地還要旺',
  '因為紫外線比較強，會把鍋子裡的水分直接分解掉',
  '因為地心引力變大，熱水比較容易沉到鍋子的底部',
];
const used = (l: ReturnType<typeof battleLayout>, n = 4) => {
  return l.board + 9 + n * l.optionHeight + (n - 1) * OPTION_GAP;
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
  it('draws the same four rows for every question of a match', () => {
    const at = (options: string[], media: { width: number; height: number } | null) =>
      battleLayout({ width: 366, height: 520, prompt: '哪一個？', options, media });
    const all = [
      at(SHORT, null),
      at(LONG, null),
      at(SHORT, { width: 800, height: 800 }),
      at(LONG, { width: 3, height: 2 }),
    ];
    expect(new Set(all.map((l) => l.optionHeight)).size).toBe(1);
    expect(new Set(all.map((l) => l.board)).size).toBe(1);
    expect(at(SHORT, null).option.size).toBe(20);
  });
  it('gives a picture the larger half of a normal phone', () => {
    const l = battleLayout({
      width: 366,
      height: 560,
      prompt: '這是哪一種小吃？',
      options: SHORT,
      media: { width: 800, height: 800 },
    });
    expect(l.picture).toBeGreaterThan(260);
  });
  it('shrinks the pit on short screens, never the answers', () => {
    expect([900, 780, 700, 640].map(pitHeight)).toEqual([92, 76, 58, 46]);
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
