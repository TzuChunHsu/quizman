import { expect, it } from 'vitest';
import { SCOREBOARD_ASPECT, SCOREBOARD_TEXT_FRAME } from './scoreboard-frame.logic';

it('keeps all text frame corners within the inset scoreboard polygon on compact and wide screens', () => {
  const pct = (value: string) => parseFloat(value) / 100;
  for (const width of [240, 320, 421, 680]) {
    const height = width / SCOREBOARD_ASPECT;
    const left = width * pct(SCOREBOARD_TEXT_FRAME.left);
    const right = width * (1 - pct(SCOREBOARD_TEXT_FRAME.right));
    const top = height * pct(SCOREBOARD_TEXT_FRAME.top);
    const bottom = height * (1 - pct(SCOREBOARD_TEXT_FRAME.bottom));
    // Reference points measured from the visible non-metal surface in the source image.
    expect(left).toBeGreaterThan(width * 0.12);
    expect(right).toBeLessThan(width * 0.63);
    expect(top).toBeGreaterThan(height * 0.21);
    expect(bottom).toBeLessThan(height * 0.9);
    expect(bottom - top).toBeGreaterThanOrEqual(50);
  }
});
