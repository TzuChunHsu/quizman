import { describe, expect, it } from 'vitest';
import { IME_SETTLE_MS, lengthHintText, returnShouldSubmit } from './ime.logic';

describe('text answer submit guard (KI-UX-03)', () => {
  it('ignores a return press that confirms an IME candidate', () => {
    // the candidate commit changes the text in the same tick as the return press
    expect(returnShouldSubmit('臺北', 1000, 1000 + 20)).toBe(false);
    expect(returnShouldSubmit('臺北', 1000, 1000 + IME_SETTLE_MS - 1)).toBe(false);
  });
  it('submits a settled answer on return', () => {
    expect(returnShouldSubmit('臺北', 1000, 1000 + IME_SETTLE_MS)).toBe(true);
    expect(returnShouldSubmit('臺北', 1000, 5000)).toBe(true);
  });
  it('never submits blank input', () => {
    expect(returnShouldSubmit('  ', 0, 10_000)).toBe(false);
    expect(returnShouldSubmit('', 0, 10_000)).toBe(false);
  });
  it('describes the length hint in plain words', () => {
    expect(lengthHintText({ kind: 'exact', min: 4, max: 4 })).toBe('4 個字');
    expect(lengthHintText({ kind: 'range', min: 2, max: 6 })).toBe('2–6 個字');
    expect(lengthHintText({ kind: 'range', max: 8 })).toBe('最多 8 個字');
    expect(lengthHintText(undefined)).toBeNull();
  });
});
