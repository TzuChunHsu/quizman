/**
 * System art bundled with the app for battles and loading (art inventory categories 06, 10 and 12-B). These are not
 * shop cosmetics: every player sees them, so they ship in the binary and need no download. Listed in
 * assets/BUNDLED_MANIFEST.json like every bundled file.
 */
import type { TugMood } from './battle-stage.logic';

/** Backdrop for the shared interface and player profile. */
export const ARENA_MAIN = require('../../assets/stage/arena-main.webp') as number;
/** Default 1v1 stage when the player has no battle background equipped. */
export const STAGE_DEFAULT = require('../../assets/battle/stage-default.webp') as number;
/** The official VS banner (vs-01): avatar slots centred at (210, 240) and (990, 240), radius 150, on 1200×480. */
export const VS_STAGE = require('../../assets/battle/vs-stage.webp') as number;
export const VS_STAGE_SLOTS = { width: 1200, height: 480, left: 210, right: 990, centreY: 240, radius: 150 } as const;

export const TUG_CORGI: Record<TugMood, number> = {
  even: require('../../assets/battle/tug-even.webp'),
  leading: require('../../assets/battle/tug-leading.webp'),
  sweating: require('../../assets/battle/tug-sweating.webp'),
  comeback: require('../../assets/battle/tug-comeback.webp'),
};

/** A tileable strip of the corgis' rope, 1224×48, cut from tug-even. */
export const TUG_ROPE = require('../../assets/battle/tug-rope.webp') as number;

/** Climax bars (cui-07 1.5×, cui-08 2×), 720×144 with a transparent edge. */
export const CLIMAX_BAR = {
  x15: require('../../assets/battle/climax-15x.webp') as number,
  x20: require('../../assets/battle/climax-20x.webp') as number,
};

/** Result ribbons (cui-26), 720×270 with the middle left blank for the verdict. */
export const RESULT_BANNER = {
  win: require('../../assets/feedback/result_banner_win.webp') as number,
  lose: require('../../assets/feedback/result_banner_lose.webp') as number,
  draw: require('../../assets/battle/result-banner-draw.webp') as number,
};

export const STATE_ART = {
  matchmaking: require('../../assets/battle/state-matchmaking.webp') as number,
  offline: require('../../assets/battle/state-offline.webp') as number,
  corgiPeek: require('../../assets/battle/corgi-peek.webp') as number,
};

/** Loading screens (ls-*), 720×1280 with a dark band in the bottom fifth for the progress bar and the tip. */
export const LOADING_SCENES: readonly number[] = [
  require('../../assets/loading/loading-01-corgi-stage.webp'),
  require('../../assets/loading/loading-02-night-market.webp'),
  require('../../assets/loading/loading-03-cozy-cafe.webp'),
  require('../../assets/loading/loading-04-rooftop-stars.webp'),
  require('../../assets/loading/loading-05-corgi-buzzer.webp'),
  require('../../assets/loading/loading-06-corgi-backstage.webp'),
];
