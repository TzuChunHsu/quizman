import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FALLBACK_DECK, FEEDBACK_CATEGORIES, answerCategory, mergeDeck, pickLine } from './feedback-copy.logic';

describe('feedback copy deck', () => {
  it('the bundled deck matches the server default deck line for line', () => {
    const schema = readFileSync(join(__dirname, '../../../../packages/shared/src/config/schema.ts'), 'utf8');
    for (const c of FEEDBACK_CATEGORIES)
      for (const line of FALLBACK_DECK.feedback[c]) expect(schema, `${c}: ${line}`).toContain(`'${line}'`);
  });

  it('takes valid categories from the server and keeps the bundled lines for broken ones', () => {
    const d = mergeDeck({
      deckVersion: '2026-12-12.1',
      feedback: { correct: ['好樣的'], wrong: [], win: ['<b>x</b>'], lose: [42] },
    });
    expect(d.deckVersion).toBe('2026-12-12.1');
    expect(d.feedback.correct).toEqual(['好樣的']);
    expect(d.feedback.wrong).toEqual(FALLBACK_DECK.feedback.wrong);
    expect(d.feedback.win).toEqual(FALLBACK_DECK.feedback.win);
    expect(d.feedback.lose).toEqual(FALLBACK_DECK.feedback.lose);
    expect(mergeDeck(null)).toEqual(FALLBACK_DECK);
  });

  it('the same moment shows the same line, and a category never repeats back to back', () => {
    expect(pickLine(FALLBACK_DECK, 'correct', 'run-1:3')).toBe(pickLine(FALLBACK_DECK, 'correct', 'run-1:3'));
    let prev: string | undefined;
    const seen = new Set<string>();
    for (let q = 0; q < 50; q++) {
      const line = pickLine(FALLBACK_DECK, 'correct', `run-1:${q}`, prev);
      expect(line).not.toBe(prev);
      seen.add(line);
      prev = line;
    }
    expect(seen.size).toBeGreaterThan(3); // varied, not one line on loop
    const one = mergeDeck({ feedback: { draw: ['只有一句'] } });
    expect(pickLine(one, 'draw', 'a', '只有一句')).toBe('只有一句');
  });

  it('picks the reveal category from the presentation tiers only', () => {
    expect(answerCategory(false, 9, 3)).toBe('wrong');
    expect(answerCategory(true, 1, 5)).toBe('correct');
    expect(answerCategory(true, 3, 5)).toBe('streak');
    expect(answerCategory(true, 5, 5)).toBe('fever');
  });

  it('no line talks down to the player or about gender', () => {
    const banned = ['笨', '蠢', '白癡', '廢', '女生', '男生', '女人', '男人', '智障'];
    for (const c of FEEDBACK_CATEGORIES)
      for (const line of FALLBACK_DECK.feedback[c]) for (const w of banned) expect(line).not.toContain(w);
  });

  it('does not use Math.random', () => {
    expect(readFileSync(join(__dirname, 'feedback-copy.logic.ts'), 'utf8')).not.toMatch(/Math\.random\(/);
  });
});
