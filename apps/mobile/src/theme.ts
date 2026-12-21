import { createContext, useContext, useMemo } from 'react';
import { stageChrome as ink } from './lib/stage-chrome';
import { pickPalette, type Palette } from './lib/theme.logic';

/** Explicit cosmetic previews can supply a palette without changing the stage or native navigation. */
export const HomePaletteContext = createContext<Palette | null>(null);

export function useScheme() {
  return 'dark' as const;
}
export function usePalette(): Palette {
  const scheme = useScheme();
  return useContext(HomePaletteContext) ?? pickPalette(scheme);
}

/** Cache the stage styles once, with optional local overrides for cosmetic previews. */
export function makeThemedStyles<T>(build: (palette: Palette) => T) {
  const dark = build(pickPalette('dark'));
  return function useStyles() {
    const custom = useContext(HomePaletteContext);
    return useMemo(() => (custom ? build(custom) : dark), [custom]);
  };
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

/**
 * Radii carry meaning: `plate` for printed things (score sheets, stamps, signs), `tile` for interactive
 * surfaces, `pill` for counters and chips, `sheet` for bottom sheets. Nothing uses one radius for everything.
 */
export const radius = { sm: 4, plate: 6, md: 10, tile: 14, lg: 18, sheet: 24, pill: 999 };

/** Type scale (pt). Display sizes use the QuizMan Round face; body uses the platform CJK face. */
export const font = { caption: 12, small: 13, body: 16, lead: 18, title: 22, display: 28, hero: 36, mega: 56 };

/** The display face (jf open huninn subset, OFL 1.1, renamed per the licence). Loaded in app/_layout.tsx. */
export const DISPLAY_FONT = 'QuizManRound';

export const stageHeaderOptions = {
  headerStyle: { backgroundColor: ink.shell },
  headerTintColor: ink.ink,
  headerTitleStyle: { fontFamily: DISPLAY_FONT, fontSize: 19, color: ink.ink },
  headerShadowVisible: false,
} as const;

/** Minimum touch target (Apple HIG 44 pt, Material 48 dp). */
export const touch = 48;

/** Motion tokens (ms). Reduced Motion replaces movement with a short cross-fade or no animation. */
export const motion = { tap: 90, quick: 160, standard: 240, reveal: 420, celebrate: 900 };

/** Elevation: a thin solid lip under the object (2026Q4: kept shallow, no heavy emboss), never a blurred glow. */
export const lip = { sm: 1, md: 2, lg: 3 };
