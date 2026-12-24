/**
 * System art bundled with the app for battles and loading (art inventory categories 06, 10 and 12-B). These are not
 * shop cosmetics: every player sees them, so they ship in the binary and need no download. Listed in
 * assets/BUNDLED_MANIFEST.json like every bundled file.
 */

/** The stage behind every page (tools/art/block_ui.py). */
export const ARENA = require('../../assets/block/arena.webp') as number;
/** The stage a question is asked on when the player has no battle background equipped. */
export const STAGE_DEFAULT = require('../../assets/block/arena-battle.webp') as number;
/** Red against blue, behind the two players of a match. */
export const CLASH = require('../../assets/block/clash.webp') as number;
/** The same stage for one player. */
export const SOLO = require('../../assets/block/solo.webp') as number;
export const CLASH_TALL = require('../../assets/block/clash-tall.webp') as number;

/** Result ribbons (cui-26), 720×270 with the middle left blank for the verdict. */
export const RESULT_BANNER = {
  win: require('../../assets/feedback/result_banner_win.webp') as number,
  lose: require('../../assets/feedback/result_banner_lose.webp') as number,
  draw: require('../../assets/battle/result-banner-draw.webp') as number,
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
