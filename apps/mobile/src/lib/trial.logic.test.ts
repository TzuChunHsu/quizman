import { expect, it } from 'vitest';
import { matches, plan, type TrialQuestion, type TrialCategory } from './trial.logic';
const bank: TrialQuestion[] = require('../../scripts/trial/questions.json');
const categories: TrialCategory[] = require('../../scripts/trial/categories.json');
it('keeps answer keys out of the committed runtime bundle', () => {
  expect(require('./trial-data.json')).toEqual({ questions: [], categories: [] });
});
it('has unique prompts, one answer per choice and three playable tiers', () => {
  expect(new Set(bank.map((q) => q.p)).size).toBe(540);
  for (const q of bank) {
    expect(new Set(q.o).size).toBe(4);
    expect(q.o.filter((a) => matches(a, [q.a, ...q.l]))).toEqual([q.a]);
  }
  for (const t of [0, 1, 2])
    for (const d of [0, 1, 2]) expect(bank.filter((q) => q.t === t && q.d === d)).toHaveLength(60);
});
it('draws ten different questions for each trial and recognises aliases', () => {
  for (const t of [-1, 0, 1, 2]) {
    const deck = plan(bank, t);
    expect(new Set(deck.map((q) => q.p)).size).toBe(10);
    expect(deck.map((q) => q.d)).toEqual([0, 0, 0, 0, 1, 1, 1, 1, 2, 2]);
  }
  expect(matches(' Ａpple ', ['apple'])).toBe(true);
  expect(matches('臺灣', ['台灣'])).toBe(true);
  expect(matches(' ', [''])).toBe(false);
});
it('allows finishing each category with ten distinct answers', () => {
  expect(categories).toHaveLength(40);
  for (const c of categories) {
    expect(new Set(c.words.map((keys) => keys[0])).size).toBeGreaterThanOrEqual(10);
  }
});
