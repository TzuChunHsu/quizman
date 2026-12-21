import { keepFinalTopicReveal } from './play-stage.logic';
import { describe, expect, it, vi } from 'vitest';
import {
  canRefundUnopenedTopic,
  shouldConfirmTopicExit,
  finishAfterReconcile,
  playableQuestionLayout,
  questionPosition,
  stageTimerPolicy,
} from './play-stage.logic';

describe('the playable stage', () => {
  it('keeps the timer running through the exit prompt and submission, but not after judging', () => {
    expect(stageTimerPolicy({ open: true, locked: true, revealed: false })).toEqual({
      running: true,
      acceptsAnswer: false,
    });
    expect(stageTimerPolicy({ open: true, locked: false, revealed: true })).toEqual({
      running: false,
      acceptsAnswer: false,
    });
  });

  it('lets auth redirects through and refunds only unopened topic runs', () => {
    const unopened = { mode: 'TOPIC' as const, state: 'NEXT_READY' as const, questionIndex: 0 };
    expect(shouldConfirmTopicExit(true, unopened)).toBe(true);
    expect(shouldConfirmTopicExit(false, unopened)).toBe(false);
    expect(shouldConfirmTopicExit(true, { ...unopened, state: 'FINISHED' })).toBe(false);
    expect(canRefundUnopenedTopic(unopened)).toBe(true);
    expect(canRefundUnopenedTopic({ ...unopened, questionIndex: 1 })).toBe(false);
    expect(canRefundUnopenedTopic({ ...unopened, state: 'QUESTION_OPEN' })).toBe(false);
  });

  it('never jumps to the next number on reveal or after returning to an earlier stage', () => {
    expect(questionPosition(12, 3, 10)).toBe('第 3 / 10 題');
    expect(questionPosition(8, undefined, 10)).toBe('第 9 / 10 題');
  });

  it('budgets the real keyboard-constrained viewport without forcing columns for long answer text', () => {
    const stage = { height: 286, width: 314, fontScale: 1, answerLengths: [2, 4, 12, 3] };
    expect(playableQuestionLayout(stage)).toMatchObject({ twoColumns: true, tight: true });
    expect(playableQuestionLayout({ ...stage, answerLengths: [2, 40, 2, 2] }).twoColumns).toBe(false);
    expect(playableQuestionLayout({ ...stage, fontScale: 1.8 }).twoColumns).toBe(false);
    expect(playableQuestionLayout({ ...stage, height: 550 }).twoColumns).toBe(false);
    expect(playableQuestionLayout({ ...stage, answerLengths: [] }).boardMinimum).toBeLessThan(120);
  });

  it('reserves two lines and the full row gaps before allocating space to the board', () => {
    const stage = { height: 640, width: 346, fontScale: 1, answerLengths: [3, 4, 6, 10] };
    const full = playableQuestionLayout(stage);
    expect(full.sheetMinimum).toBe(4 * (23 * 2 + 24 + 5) + 3 * 10 + 8);
    expect(playableQuestionLayout({ ...stage, fontScale: 1.3 }).sheetMinimum).toBeGreaterThan(full.sheetMinimum);
    const compact = playableQuestionLayout({ ...stage, height: 340, media: { width: 320, height: 180 } });
    expect(compact.twoColumns).toBe(true);
    expect(compact.sheetMinimum).toBe(52 * 2 + 10 + 8);
  });

  it('finishes using one newly reconciled revision if the deadline expired during confirmation', async () => {
    const stale = new Error('stale revision');
    const snapshot = vi.fn().mockResolvedValue({ revision: 4 });
    const finish = vi.fn().mockRejectedValueOnce(stale).mockResolvedValueOnce('settled');
    expect(await finishAfterReconcile(3, finish, snapshot, (err) => err === stale)).toBe('settled');
    expect(finish.mock.calls).toEqual([[3], [4]]);
    expect(snapshot).toHaveBeenCalledTimes(1);
  });

  it('does not retry unrelated errors or a conflict that did not advance the revision', async () => {
    const stale = new Error('conflict');
    const finish = vi.fn().mockRejectedValue(stale);
    const snapshot = vi.fn().mockResolvedValue({ revision: 3 });
    await expect(finishAfterReconcile(3, finish, snapshot, () => false)).rejects.toBe(stale);
    expect(snapshot).not.toHaveBeenCalled();
    await expect(finishAfterReconcile(3, finish, snapshot, () => true)).rejects.toBe(stale);
    expect(finish).toHaveBeenCalledTimes(2);
  });
});

it('keeps a freshly settled final topic answer on stage until the reveal is acknowledged', () => {
  expect(keepFinalTopicReveal('TOPIC', 'FINISHED', true)).toBe(true);
  expect(keepFinalTopicReveal('TOPIC', 'FINISHED', false)).toBe(false);
  expect(keepFinalTopicReveal('CLASSIC', 'FINISHED', true)).toBe(false);
});
