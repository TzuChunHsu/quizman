/**
 * Where everything stands on the VS page: the rival above on blue, me below on red, and between them the line that rises
 * 9 degrees to the right (`clash-rise` in tools/art/block_ui.py). A VS banner lies on that line, and the two faces break
 * out of it, the rival's upwards on the right, mine downwards on the left, right where every banner keeps a free ring.
 */
export const RISE_DEG = 9;
const RISE = Math.tan((RISE_DEG * Math.PI) / 180);
/** the line's height in the middle of the page, as a share of the page */
const SEAM = 0.481;

export interface VersusPage {
  /** the banner before it is turned */
  band: { left: number; top: number; width: number; height: number };
  plate: number;
  face: number;
  rivalPlate: number;
  myPlate: number;
  /** centres */
  rivalFace: { x: number; y: number };
  myFace: { x: number; y: number };
  /** the free corner between a plate and the banner: its middle and the badge that fits */
  rivalRank: { y: number; badge: number };
  myRank: { y: number; badge: number };
  seam: number;
}

const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));

export function versusPage(
  width: number,
  height: number,
  inset: { top: number; bottom: number },
  /** the count under my plate */
  foot = 76,
): VersusPage {
  const seam = height * SEAM;
  const bandHeight = clamp(height * 0.23, 128, 210);
  const bandWidth = width * 1.24;
  const plate = clamp(height * 0.1, 66, 90);
  const face = clamp(Math.min(height * 0.195, width * 0.42), 112, 176);
  const rivalPlate = inset.top + 60;
  const myPlate = height - inset.bottom - foot - plate;
  const at = (x: number) => seam - (x - width / 2) * RISE;
  const reach = bandHeight / 2 / Math.cos((RISE_DEG * Math.PI) / 180);
  const x = width * 0.225;
  // the corners: left of the rival's face above the banner, right of mine below it
  const above = { from: rivalPlate + plate, to: at(width * 0.16) - reach };
  const below = { from: at(width * 0.84) + reach, to: myPlate };
  const rank = (r: { from: number; to: number }) => ({
    y: (r.from + r.to) / 2,
    badge: Math.round(clamp((r.to - r.from - 14) / 1.16, 0, 96)),
  });
  return {
    band: { left: (width - bandWidth) / 2, top: seam - bandHeight / 2, width: bandWidth, height: bandHeight },
    plate,
    face,
    rivalPlate,
    myPlate,
    rivalFace: { x: width - x, y: at(width - x) - face * 0.32 },
    myFace: { x, y: at(x) + face * 0.32 },
    rivalRank: rank(above),
    myRank: rank(below),
    seam,
  };
}
