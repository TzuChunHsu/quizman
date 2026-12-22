/**
 * The tug of war as a small simulation, so what the animals do and where the rope moves always agree. Pure.
 * The rope has a fixed length: both animals stay the same distance from the knot, whoever is winning.
 */
export type TugSide = 'mine' | 'theirs';
export type TugPhase = 'ready' | 'heave' | 'result';

export interface TugWorld {
  /** the knot's offset from the middle, px; negative is my side */
  x: number;
  v: number;
  /** how hard the rope shakes right now, px */
  shake: number;
  /** seconds since the start, and since the last event */
  t: number;
  since: number;
  /** who the last reveal favoured */
  puller: TugSide | 'both' | null;
}

export const TUG_START: TugWorld = { x: 0, v: 0, shake: 0, t: 0, since: 9, puller: null };

/** One round of the back-and-forth in seconds; a multiplied question is more frantic. */
const round = (hot: boolean) => (hot ? 1.15 : 1.75);

/** -1 when my animal is heaving, 1 when the rival's is, 0 between two heaves. */
export function heaveBeat(t: number, hot: boolean): -1 | 0 | 1 {
  const s = Math.sin((t / round(hot)) * Math.PI * 2);
  return s < -0.3 ? -1 : s > 0.3 ? 1 : 0;
}

export function stepTug(w: TugWorld, dt: number, rest: number, phase: TugPhase, hot: boolean): TugWorld {
  const reach = phase === 'heave' ? (hot ? 9 : 6) : 0;
  const aim = rest + reach * heaveBeat(w.t, hot);
  const v = (w.v + (aim - w.x) * 95 * dt) * Math.exp(-8.5 * dt);
  return {
    ...w,
    x: w.x + v * dt,
    v,
    shake: w.shake * Math.exp(-3.6 * dt),
    t: w.t + dt,
    since: w.since + dt,
  };
}

/** A lock-in is a short tug, a reveal a hard one. */
export function hitTug(w: TugWorld, side: TugSide | 'both', strength: 1 | 2 | 3): TugWorld {
  const way = side === 'mine' ? -1 : side === 'theirs' ? 1 : 0;
  return {
    ...w,
    v: w.v + way * 110 * strength,
    shake: 1.5 + strength,
    since: 0,
    puller: strength > 1 ? side : w.puller,
  };
}

/** Pose order of the strip: 0 stance, 1 crouch, 2 lunge, 3 and 4 full strain, 5 dragged, 6 step, 7 stance. */
export function tugPose(side: TugSide, w: TugWorld, phase: TugPhase, hot: boolean): number {
  const flick = Math.floor(w.t * 7) % 2;
  if (phase === 'ready') return 0;
  if (phase === 'result' && w.puller) {
    if (w.puller === 'both') return w.since < 1.3 ? 3 + flick : 0;
    if (w.puller === side) return w.since < 1.5 ? 3 + flick : 7;
    return w.since < 1.1 ? 5 : 2;
  }
  const beat = heaveBeat(w.t, hot);
  if (!beat) return side === 'mine' ? 0 : 7;
  return beat < 0 === (side === 'mine') ? 3 + flick : 2;
}

export interface RopeSegment {
  left: number;
  top: number;
  length: number;
  turn: number;
  /** where this piece starts on the rope, measured from the knot, so the strands never slide */
  along: number;
}

/** The rope as short pieces: a straight pull with a shiver that dies out at both grips, or a slack bow. */
export function ropeSegments(
  a: { x: number; y: number },
  b: { x: number; y: number },
  bend: { shake: number; sag: number; t: number },
  pieces = 14,
): RopeSegment[] {
  const at = (s: number) => ({
    x: a.x + (b.x - a.x) * s,
    y:
      a.y +
      (b.y - a.y) * s +
      Math.sin(Math.PI * s) * bend.sag +
      Math.sin(Math.PI * 3 * s) * Math.sin(bend.t * 46) * bend.shake,
  });
  const points = Array.from({ length: pieces + 1 }, (_, i) => at(i / pieces));
  let along = 0;
  const out = points.slice(1).map((q, i) => {
    const p = points[i]!;
    const length = Math.hypot(q.x - p.x, q.y - p.y);
    const piece = {
      left: (p.x + q.x) / 2 - length / 2,
      top: (p.y + q.y) / 2,
      length,
      turn: (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI,
      along,
    };
    along += length;
    return piece;
  });
  return out.map((p) => ({ ...p, along: p.along - along / 2 }));
}
