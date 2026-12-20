export const SPRITE_COLUMNS = 4;
export const SPRITE_ROWS = 2;
export const SPRITE_FRAMES = SPRITE_COLUMNS * SPRITE_ROWS;
export const SPRITE_MS = 500;

/**
 * Dwell on each cell, using a sub-millisecond interpolation seam for native Animated.
 * The sheet moves on the compositor; no JS callback or React render runs per frame.
 */
export function frameTrack(size: number) {
  const inRange: number[] = [];
  const x: number[] = [];
  const y: number[] = [];
  for (let i = 0; i < SPRITE_FRAMES; i++) {
    inRange.push(i, i === SPRITE_FRAMES - 1 ? SPRITE_FRAMES : i + 0.9999);
    const col = i % SPRITE_COLUMNS;
    const row = Math.floor(i / SPRITE_COLUMNS);
    x.push(col ? -col * size : 0, col ? -col * size : 0);
    y.push(row ? -row * size : 0, row ? -row * size : 0);
  }
  return { inRange, x, y };
}

export function spriteTime(now: number, startAt: number | undefined) {
  const elapsed = startAt === undefined ? 0 : Math.min(SPRITE_MS, Math.max(0, now - startAt));
  return { progress: (elapsed * SPRITE_FRAMES) / SPRITE_MS, remaining: SPRITE_MS - elapsed };
}
