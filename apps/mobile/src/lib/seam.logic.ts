/**
 * The white line between red and blue (docs/DESIGN_SYSTEM.md §Battle). It leans, so where it stands depends on how far
 * down the screen one looks. The picture is laid so that the line runs through the middle of the gap between the two
 * name plates; these numbers say how wide that gap must be. They describe `clash` in tools/art/block_ui.py.
 */
export const CLASH_ART = {
  /** the picture is wider than the screen, so it can move sideways and still cover it */
  width: 507 / 390,
  aspect: 640 / 507,
} as const;

/** points the line moves to the left for every point down; the same on every screen */
const LEAN = 0.182;
/** the same slope for a box that is cut along the line */
export const SEAM_DEG = (Math.atan(LEAN) * 180) / Math.PI;
/** half of the line, as a share of the screen's width */
const HALF = 4 / 390;
const CLEAR = 4;

/** How far the line has moved to the left, `dy` points below the middle of the plates. */
export const seamShift = (dy: number): number => Math.round(dy * LEAN);

/** The room between two boxes of this height that stand on either side of the line, so neither touches it. */
export const seamGap = (height: number, screenWidth: number): number =>
  Math.ceil(2 * ((height / 2) * LEAN + HALF * screenWidth + CLEAR));

/** Where the picture goes in its box: the line crosses the box's middle (plus `dx`) at height `y`. */
export function clashPlace(screenWidth: number, y: number, dx = 0) {
  const width = screenWidth * CLASH_ART.width;
  const height = width * CLASH_ART.aspect;
  return { width, height, marginLeft: dx - width / 2, top: y - height / 2 };
}
