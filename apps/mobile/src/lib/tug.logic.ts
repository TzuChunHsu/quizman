/** Which pose each animal strikes, and where the rope between them lies. Pure, so the animation can be tested. */
export type TugState = 'strain' | 'power' | 'slip' | 'ready';

/** Pose order of the strip: 0 stance, 1 crouch, 2 lunge, 3–4 full strain, 5 dragged, 6 step, 7 stance. */
const POSES: Record<TugState, readonly number[]> = {
  ready: [0],
  strain: [0, 1, 0, 6, 3, 1, 7, 2],
  power: [3, 4, 3, 1, 4, 3],
  slip: [5, 2, 5, 6],
};

export function poseAt(state: TugState, tick: number, offset = 0): number {
  const run = POSES[state];
  return run[(tick + offset) % run.length]!;
}

/** What one side is doing: a reveal decides who drags whom; otherwise both strain, the leader a little harder. */
export function tugState(
  side: 'mine' | 'theirs',
  phase: { playing: boolean; puller: 'mine' | 'theirs' | 'both' | null; share: number },
): TugState {
  if (phase.puller === 'both') return 'power';
  if (phase.puller) return phase.puller === side ? 'power' : 'slip';
  if (!phase.playing) return 'ready';
  const own = side === 'mine' ? phase.share : 1 - phase.share;
  return own < 0.3 ? 'slip' : own > 0.62 ? 'power' : 'strain';
}

/** A straight strip from one point to the other: its box and its turn in degrees. */
export function ropeLine(a: { x: number; y: number }, b: { x: number; y: number }) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.max(0, Math.hypot(dx, dy));
  return {
    left: (a.x + b.x) / 2 - length / 2,
    top: (a.y + b.y) / 2,
    length,
    turn: (Math.atan2(dy, dx) * 180) / Math.PI,
  };
}
