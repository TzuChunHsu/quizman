import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { judgeStep, normalizeAnswer, TUTORIAL_STEPS } from './tutorial.logic';

describe('guest tutorial (KI-UX-01)', () => {
  it('judges choices by id and typed answers with the stated tolerance', () => {
    const tie = TUTORIAL_STEPS.find((x) => x.id === 't-tie');
    const typed = TUTORIAL_STEPS.find((x) => x.kind === 'text');
    expect(judgeStep(tie!, { optionId: 'b' })).toBe(true);
    expect(judgeStep(tie!, { optionId: 'a' })).toBe(false);
    expect(judgeStep(typed!, { text: ' 考考你！' })).toBe(true);
    expect(judgeStep(typed!, { text: '考考' })).toBe(false);
    expect(judgeStep(typed!, { text: '' })).toBe(false);
    expect(normalizeAnswer('ＡＢＣ　d')).toBe('abcd');
  });

  it('has the five fixed practice questions of plan §6, ending with typing', () => {
    expect(TUTORIAL_STEPS).toHaveLength(5);
    expect(new Set(TUTORIAL_STEPS.map((x) => x.id)).size).toBe(5);
    expect(TUTORIAL_STEPS.at(-1)!.kind).toBe('text');
  });

  it('every choice step has four options and a correct id among them', () => {
    for (const s of TUTORIAL_STEPS)
      if (s.kind === 'choice') {
        expect(s.options).toHaveLength(4);
        expect(s.options.map((o) => o.id)).toContain(s.correctId);
      }
  });

  it('never talks to the server: no API client, no endpoints, so no credits, score or rewards', () => {
    const screen = readFileSync(join(__dirname, '../../app/tutorial.tsx'), 'utf8');
    const logic = readFileSync(join(__dirname, 'tutorial.logic.ts'), 'utf8');
    for (const src of [screen, logic]) {
      expect(src).not.toMatch(/from '[./]*src\/lib\/api'|from '\.\/api'/);
      expect(src).not.toMatch(/\/v1\//);
      expect(src).not.toMatch(/\bfetch\(/);
    }
  });
});
