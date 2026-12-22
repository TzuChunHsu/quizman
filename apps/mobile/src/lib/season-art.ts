/**
 * The ranked season frame and nameplate (config rewards.season) ship with the app, so a reward looks right the moment
 * it is opened. Keyed by asset id, then variant name, like BUNDLED_COSMETICS.
 */
import { BUNDLED_COSMETICS } from './cosmetics-bundled';

const frame = require('../../assets/r4/ranked-season-frame.webp') as number;
const frame2 = require('../../assets/r5/season-frame-s2.webp') as number;

export const APP_COSMETICS: Record<string, Record<string, number>> = {
  ...BUNDLED_COSMETICS,
  'frame-ranked-season': { full: frame, thumb: frame, icon: frame },
  'frame-ranked-season-2': { full: frame2, thumb: frame2, icon: frame2 },
  // corgi coats for the rope; their moving strips are in tug-pets.ts
  'tug_pet-coat-ink': { static: require('../../assets/battle/tug/coat-ink-still.webp') },
  'tug_pet-coat-cocoa': { static: require('../../assets/battle/tug/coat-cocoa-still.webp') },
  'tug_pet-coat-slate': { static: require('../../assets/battle/tug/coat-slate-still.webp') },
  'tug_pet-coat-cream': { static: require('../../assets/battle/tug/coat-cream-still.webp') },
  'tug_pet-coat-sakura': { static: require('../../assets/battle/tug/coat-sakura-still.webp') },
  'tug_pet-coat-night': { static: require('../../assets/battle/tug/coat-night-still.webp') },
};

/** Inner opening of a bundled frame, as a share of its size. */
export const APP_FRAME_OPENING: Record<string, number> = {
  'frame-ranked-season': 0.64,
  'frame-ranked-season-2': 0.645,
};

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
  'nameplate-ranked-season-2': {
    left: require('../../assets/r5/season-plate-s2-left.webp') as number,
    mid: require('../../assets/r5/season-plate-s2-mid.webp') as number,
    right: require('../../assets/r5/season-plate-s2-right.webp') as number,
    leftWidth: 440,
    rightWidth: 591,
    height: 256,
    nameX: 60,
    colour: '#EAF7EC',
  },
};
