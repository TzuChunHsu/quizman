/**
 * The ranked season frame and nameplate (config rewards.season) ship with the app, so a reward looks right the moment
 * it is opened. Keyed by asset id, then variant name, like BUNDLED_COSMETICS.
 */
import { BUNDLED_COSMETICS } from './cosmetics-bundled';

const frame = require('../../assets/r4/ranked-season-frame.webp') as number;

export const APP_COSMETICS: Record<string, Record<string, number>> = {
  ...BUNDLED_COSMETICS,
  'frame-ranked-season': { full: frame, thumb: frame, icon: frame },
};

/** Inner opening of a bundled frame, as a share of its size. */
export const APP_FRAME_OPENING: Record<string, number> = { 'frame-ranked-season': 0.64 };

/** Nameplates bundled as three slices of one height. */
export const APP_PLATES: Record<
  string,
  {
    left: number;
    mid: number;
    right: number;
    leftWidth: number;
    rightWidth: number;
    height: number;
    nameX: number;
    colour: string;
  }
> = {
  'nameplate-ranked-season': {
    left: require('../../assets/r4/ranked-season-plate-left.webp') as number,
    mid: require('../../assets/r4/ranked-season-plate-mid.webp') as number,
    right: require('../../assets/r4/ranked-season-plate-right.webp') as number,
    leftWidth: 400,
    rightWidth: 544,
    height: 256,
    nameX: 60,
    colour: '#FFF4D6',
  },
};
