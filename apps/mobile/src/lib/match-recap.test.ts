import { describe, expect, it } from 'vitest';
import {
  recapScore,
  reviewInterval,
  retryDeck,
  recapInvite,
  recapPages,
  type ReviewQuestion,
} from './match-recap.logic';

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

it('stops polling on settled data, permanent errors and repeated failed or empty responses', () => {
  expect(reviewInterval(0, 0, 0)).toBe(1500);
  expect(reviewInterval(0, 1, 0, 503)).toBe(3000);
  for (const result of [
    reviewInterval(0, 1, 0, 403),
    reviewInterval(0, 1, 0, 429),
    reviewInterval(0, 3, 0),
    reviewInterval(7, 0, 0),
    reviewInterval(6, 1, 0),
    reviewInterval(1, 0, 1),
  ])
    expect(result).toBe(false);
});
it('counts only recorded marks and never retries unknown, correct, typed or incomplete questions', () => {
  const pages = recapPages(
    [q(0), q(1), q(2), { ...q(3), options: [] }, { ...q(4), correctOptionId: 'missing' }, q(5)],
    { mine: [true, false, false, false, false], picks: new Map() },
  );
  expect(recapScore(pages)).toEqual({ total: 5, correct: 1 });
  expect(retryDeck(pages).map((p) => p.questionIndex)).toEqual([1, 2]);
});
it('caps local retries at three unique questions and preserves the original option order for review', () => {
  const pages = recapPages([q(0), q(0), q(1), q(2), q(3)], { mine: [false, false, false, false], picks: new Map() });
  const deck = retryDeck(pages);
  expect(deck.map((p) => p.questionId)).toEqual(['q0', 'q1', 'q2']);
  expect(deck[0]?.options.map((o) => o.id)).toEqual(['b', 'a']);
  expect(pages[0]?.options[0]?.id).toBe('a');
});
