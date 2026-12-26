import { describe, expect, it } from 'vitest';
import {
  arenaFit,
  arenaHeight,
  answerText,
  balancedWidth,
  battleLayout,
  fitPrompt,
  fitName,
  fitText,
  keyboardCover,
  OPTION_GAP,
  OPTION_LIP,
  promptParts,
  TEXT_ONLY_MAX,
  textLines,
} from './stage-fit.logic';

const SHORT = ['珍珠奶茶', '蚵仔煎', '臭豆腐', '大腸包小腸'];
const LONG = [
  '因為海拔高、氣溫低，水的沸點下降，食物不容易煮熟',
  '因為空氣中的氧氣比較少，火焰燒得比平地還要旺',
  '因為紫外線比較強，會把鍋子裡的水分直接分解掉',
  '因為地心引力變大，熱水比較容易沉到鍋子的底部',
];
const used = (l: ReturnType<typeof battleLayout>, n = 4) => {
  return l.board + n * l.optionHeight + (n - 1) * OPTION_GAP;
};

describe('a battle page that never scrolls', () => {
  const heights = [300, 360, 430, 520, 600];
  it.each(heights)('fits %i px with short and long answers, with and without a picture', (height) => {
    for (const options of [SHORT, LONG])
      for (const media of [null, { width: 1200, height: 800 }, { width: 800, height: 1200 }]) {
        const l = battleLayout({ width: 390, height, prompt: '高山上煮飯為什麼常常煮不熟？', options, media });
        expect(used(l)).toBeLessThanOrEqual(height + 1);
        // no answer loses a word: its lines fit the key it is drawn on
        expect(l.option.lines * l.option.line).toBeLessThanOrEqual(l.optionHeight - OPTION_LIP);
        expect(l.option.size).toBeGreaterThanOrEqual(12);
        if (media) expect(l.picture).toBeGreaterThanOrEqual(48);
      }
  });
  it('draws the same four rows for every question of a match', () => {
    const at = (options: string[], media: { width: number; height: number } | null) =>
      battleLayout({ width: 390, height: 520, prompt: '哪一個？', options, media });
    const all = [
      at(SHORT, null),
      at(LONG, null),
      at(SHORT, { width: 800, height: 800 }),
      at(LONG, { width: 3, height: 2 }),
    ];
    expect(new Set(all.map((l) => l.optionHeight)).size).toBe(1);
    expect(new Set(all.map((l) => l.board)).size).toBe(1);
    expect(at(SHORT, null).option.size).toBe(25);
  });
  it('gives a picture the larger half of a normal phone', () => {
    const l = battleLayout({
      width: 390,
      height: 560,
      prompt: '這是哪一種小吃？',
      options: SHORT,
      media: { width: 800, height: 800 },
    });
    expect(l.picture).toBeGreaterThan(235);
  });
  it('gives the players a quarter of the page and less on a short one', () => {
    // 360x640, 360x740, 390x844 and 430x932 without their safe areas
    const usable = [616, 700, 763, 839];
    expect(usable.map(arenaHeight)).toEqual([124, 154, 177, 190]);
    for (const u of usable) {
      const height = arenaHeight(u);
      const a = arenaFit(height);
      expect(a.header + a.tug).toBe(height);
      // the animals always get room to be seen, and the words fit beside the face
      expect(a.tug).toBeGreaterThanOrEqual(56);
      expect(a.name * 1.25 + 20 + a.score * 1.12).toBeLessThanOrEqual(a.header + 1);
      // progress row and clock off: the question and four keys keep two thirds of the page
      expect((u - 42 - 34 - height) / u).toBeGreaterThan(0.64);
    }
  });
  it('shrinks what stands beside the line when a preview is narrower than a phone', () => {
    const phone = arenaFit(180);
    expect(arenaFit(180, 360)).toEqual(phone);
    const sheet = arenaFit(180, 290);
    // half the preview without the line and the edge still holds the face and a three-digit score
    expect(sheet.face + sheet.score * 1.8).toBeLessThan(290 / 2 - 36);
    expect(sheet.height).toBe(phone.height);
  });
  it('never cuts a name: smaller letters first, then two lines', () => {
    expect(fitName('柯基隊長', 120, 25)).toMatchObject({ numberOfLines: 1, font: { fontSize: 25 } });
    expect(fitName('台北知識王', 100, 25)).toMatchObject({ numberOfLines: 1, font: { fontSize: 19 } });
    for (const name of ['台北最強知識王小籠包', 'QuizMaster_2026', '字'.repeat(16)]) {
      const f = fitName(name, 90, 25);
      expect(f.numberOfLines).toBe(2);
      expect(textLines(name, f.font.fontSize, 90)).toBeLessThanOrEqual(2);
      expect(f.font.fontSize).toBeGreaterThanOrEqual(10);
    }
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

describe('an answer in two languages', () => {
  it('breaks before its bracket, and only when it needs a second line', () => {
    expect(answerText('頭層皮（Full-Grain Leather）', true)).toBe('頭層皮\n（Full\u2011Grain Leather）');
    expect(answerText('頭層皮（Full-Grain Leather）', false)).toBe('頭層皮（Full\u2011Grain Leather）');
    // a bracket in the middle belongs to its sentence
    expect(answerText('古希臘（希臘化）寫實人體與衣褶雕塑傳統', true)).not.toContain('\n');
    const l = battleLayout({
      width: 390,
      height: 520,
      prompt: '哪一種皮最耐用？',
      options: ['再生壓合皮（Bonded Leather）', '頭層皮（Full-Grain Leather）', '牛皮', '羊皮'],
    });
    expect(l.answers.slice(2)).toEqual(['牛皮', '羊皮']);
    expect(l.option.size).toBeGreaterThanOrEqual(20);
  });
});

describe('a question without a picture', () => {
  const box = (height: number) => ({ width: 338, height, max: TEXT_ONLY_MAX, min: 13 });
  it('fills the card with a short question and shrinks a long one, on a small phone with the keyboard open too', () => {
    expect(fitText('海角＿號', box(200)).size).toBe(TEXT_ONLY_MAX);
    for (const height of [70, 120, 200]) {
      const long = fitText('劉德華、張學友、黎明，四大天王還有哪一位？', box(height));
      expect(long.fits).toBe(true);
      expect(long.size).toBeGreaterThanOrEqual(18);
    }
  });
  it('breaks into even lines without needing one more', () => {
    for (const text of ['中國片名《肖申克的救贖》，台灣叫什麼？', '劉德華、張學友、黎明，四大天王還有哪一位？'])
      for (const size of [20, 27, 36]) {
        const lines = textLines(text, size, 338);
        const width = balancedWidth(text, size, lines, 338);
        expect(width).toBeLessThanOrEqual(338);
        expect(textLines(text, size, width)).toBe(lines);
      }
    // no question ends with one or two characters on a line of their own
    const long =
      '衣索比亞與厄利垂亞的傳統主食，以苔麩粉加水發酵製成酸香海綿狀薄餅，並同時充當盛菜的餐盤與餐具，稱為何？';
    const lines = textLines(long, 26, 338);
    const width = balancedWidth(long, 26, lines, 338);
    expect(textLines(long.slice(0, -3), 26, width)).toBe(lines);
    // a quoted name stays whole with both its marks
    const name = '哪一個歐洲國家的傳統點心「Stroopwafel」以兩片薄脆華夫餅夾焦糖糖漿？';
    expect(balancedWidth(name, 34, textLines(name, 34, 324), 324)).toBeGreaterThan(8.4 * 34);
  });
  it('breaks after a comma when every clause then fits on one large line', () => {
    const film = fitPrompt('中國片名《肖申克的救贖》，台灣叫什麼？', box(200));
    expect(film.text.split('\n')).toEqual(['中國片名《肖申克的救贖》，', '台灣叫什麼？']);
    expect(film).toMatchObject({ lines: 2, fits: true });
    expect(film.size).toBeGreaterThanOrEqual(22);
    // one line already, no comma, no room for large clauses: left to wrap freely
    expect(fitPrompt('海角＿號', box(200)).text).toBe('海角＿號');
    expect(fitPrompt('中國片名《肖申克的救贖》，台灣叫什麼？', box(40)).text).not.toContain('\n');
  });
  it('never makes a short question small just to keep a clause on one line', () => {
    const q = fitPrompt('在日本發生交通事故或竊盜案件，緊急聯繫當地警察應撥幾號？', {
      width: 334,
      height: 250,
      max: TEXT_ONLY_MAX,
      min: 12,
    });
    expect(q.size).toBeGreaterThanOrEqual(30);
    expect(q.fits).toBe(true);
  });
  it('finds the blanks', () => {
    expect(promptParts('海角＿號')).toEqual([
      { text: '海角', blank: false },
      { text: '＿', blank: true },
      { text: '號', blank: false },
    ]);
    expect(promptParts('一家烤肉___').at(-1)).toEqual({ text: '___', blank: true });
    expect(promptParts('這是什麼？')).toEqual([{ text: '這是什麼？', blank: false }]);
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
