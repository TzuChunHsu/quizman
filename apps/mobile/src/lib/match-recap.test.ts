import { describe, expect, it } from 'vitest';
import { recapInvite, recapPages, type ReviewQuestion } from './match-recap.logic';

const q = (i: number): ReviewQuestion => ({
  questionIndex: i,
  questionId: `q${i}`,
  promptText: '題目',
  media: null,
  options: [
    { id: 'a', text: '對的' },
    { id: 'b', text: '錯的' },
  ],
  correctOptionId: 'a',
  answer: '對的',
  explanation: '因為',
  source: { text: '百科', url: null },
});

describe('match recap', () => {
  it('shows my wrong choice, a blank, and who got it', () => {
    const pages = recapPages([q(0), q(1), q(2)], {
      mine: [true, false, false],
      theirs: [false, true, true],
      picks: new Map([
        [0, 'a'],
        [1, 'b'],
        [2, null],
      ]),
    });
    expect(pages.map((p) => [p.mine, p.theirs, p.picked, p.blank])).toEqual([
      [true, false, null, false],
      [false, true, '錯的', false],
      [false, true, null, true],
    ]);
  });
  it('works without marks or picks (極限攻防, or a reconnect that lost them)', () => {
    expect(recapPages([q(0)], { picks: new Map() })[0]).toMatchObject({ mine: null, picked: null, blank: false });
    expect(recapPages([q(0)], { mine: [false], picks: new Map() })[0]).toMatchObject({ mine: false, blank: false });
  });
  it('invites by what was missed', () => {
    expect(recapInvite([true, false, false])).toContain('2 題');
    expect(recapInvite([true])).toContain('全部答對');
    expect(recapInvite(undefined)).toContain('答案');
  });
});
