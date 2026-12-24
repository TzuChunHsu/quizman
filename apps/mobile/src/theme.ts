import { stageChrome as ink } from './lib/stage-chrome';
import { PALETTE, type Palette } from './lib/theme.logic';

const palette: Palette = PALETTE;
/** The game has one stage palette. */
export function usePalette(): Palette {
  return palette;
}

/** Build the stage styles once. */
export function makeThemedStyles<T>(build: (palette: Palette) => T) {
  const styles = build(palette);
  return () => styles;
}

/**
 * Line colours (路線色): topic categories and mode entries are told apart like transit lines, a coloured roundel
 * and stripe. Hues only, no transit logos or station signage. Each carries white text at ≥ 4.5:1.
 */
export const lines = {
  red: '#C8283A',
  blue: '#1F5FB8',
  green: '#1F7A55',
  orange: '#B85B0F',
  brown: '#8A5A2B',
  purple: '#6A3FA0',
};

/** 4-pt spacing scale. */
export const space = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 };

/**
 * Tablet layout (operations-ready §8): page content keeps a phone-like reading column, centred, instead of
 * stretching to the full width of an iPad or an Android tablet. Phones are narrower than this and are unchanged.
 */
export const CONTENT_MAX_WIDTH = 680;
/** The same column as a style, for the content container of a page. */
export const contentColumn = { width: '100%', maxWidth: CONTENT_MAX_WIDTH, alignSelf: 'center' } as const;

/** Corners are cut or slanted (src/components/block.tsx); what stays rounded is small. */
export const radius = { sm: 4, plate: 6, md: 8, tile: 10, lg: 12, sheet: 16, pill: 8 };

/** Type scale (pt). Everything a player reads at a glance is set in the display face. */
export const font = { caption: 13, small: 14, body: 16, lead: 19, title: 24, display: 30, hero: 38, mega: 58 };

/** The display face (Chiron Hei HK 900 subset, OFL 1.1, renamed per the licence). Loaded in app/_layout.tsx. It has one
 * weight: never set `fontWeight` beside it, or the platform thickens it again. */
export const DISPLAY_FONT = 'QuizManBlock';

/** Minimum touch target (Apple HIG 44 pt, Material 48 dp). */
export const touch = 48;

/** Motion tokens (ms). Reduced Motion replaces movement with a short cross-fade or no animation. */
export const motion = { tap: 90, quick: 160, standard: 240, reveal: 420, celebrate: 900 };

/** Depth: a solid edge under the object, never a blurred glow. */
export const lip = { sm: 3, md: 5, lg: 7 };
