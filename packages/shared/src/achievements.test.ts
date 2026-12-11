import { describe, expect, it } from 'vitest';
import { ACHIEVEMENTS, MILESTONES, definitionProblems, milestoneAwardId } from './achievements';

describe('achievement and milestone definitions', () => {
  it('are well formed and carry no unapproved rewards', () => {
    expect(definitionProblems()).toEqual([]);
    expect(ACHIEVEMENTS.every((a) => a.reward === null)).toBe(true);
  });
  it('milestone award ids are stable', () => {
    expect(milestoneAwardId('answered', 0)).toBe('ms:answered:1');
    expect(MILESTONES.map((m) => m.id)).toEqual(['answered', 'right', 'exams', 'ranked']);
  });
});
