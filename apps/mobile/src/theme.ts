/**
 * QuizMan design tokens: 「讓我考考你！」 (docs/DESIGN_SYSTEM.md, revision 2026-12-11b).
 *
 * A modern quiz-battle game with a Taiwanese street accent, for adults as much as students. Weighting from the Owner:
 * half modern casual competitive game, a quarter Taiwan local culture (night-market light boxes, transit line colours,
 * convenience-store counters, festival red), some internet humour (the 「讓我考考你」 speech bubble), and only a
 * little nostalgic school (red-pen grading, 好寶寶貼紙, 滿分考卷, 福利社, 愛的小手).
 *
 * The brand comes from the Owner's icon: a corgi host in a navy bow tie pressing a red buzzer. One bold element per
 * screen: the red buzzer is the primary action, and only the primary action. The game stage is night blue with a
 * sign-yellow light strip, like a quiz-show set or a night-market sign; reading content sits on plain white.
 *
 * Contrast (WCAG 2.2, checked in docs/DESIGN_SYSTEM.md): ink on floor 14.0:1, navy on floor 12.0:1, white on navy
 * 13.7:1, white on buzzer 5.0:1, inkSoft on floor 6.5:1, sign yellow on the stage 9.8:1, correct/wrong text on their
 * tints ≥ 4.6:1. White never sits on corgi orange (2.7:1); orange is a fill and a frame, `corgiDeep` carries text.
 * Colour is never the only signal: right/wrong, selected and locked states always carry a mark or text too.
 */
export const palette = {
  /** plain city-concrete background; no texture or pattern */
  floor: '#EEF0F4',
  /** panels that hold reading content */
  plaster: '#FFFFFF',
  /** steel-blue tint for secondary panels; `wainscotDeep` is the green line colour */
  wainscot: '#E2E7F1',
  wainscotDeep: '#1F7A55',
  /** 夜幕藍 night navy: headers, HUD, identity, body emphasis */
  navy: '#1B2A5C',
  navyDeep: '#111A3A',
  navySoft: '#DFE5F3',
  /** 柯基橘 corgi orange: XP, highlights, brand warmth */
  corgi: '#E9862C',
  corgiSoft: '#FCE8D2',
  corgiDeep: '#A4520E',
  /** 搶答紅 buzzer red: the primary action, and red-pen grading marks */
  buzzer: '#D42A2A',
  buzzerDeep: '#9B1717',
  buzzerSoft: '#FBE3E1',
  /** 招牌黃 sign yellow: stars, Fever, the stage light strip */
  chalk: '#FFC83D',
  chalkDeep: '#8A6A00',
  /** the game stage (question surface, scoreboards): night blue, not a chalkboard */
  board: '#18234D',
  boardDeep: '#101836',
  boardText: '#F6F4EC',
  /** 獎狀金 certificate gold */
  gold: '#B8862B',
  goldSoft: '#FFF3D1',
  ink: '#17213A',
  inkSoft: '#4A5570',
  line: '#CDD3DE',
  white: '#FFFFFF',
  correct: '#1F7A46',
  correctSoft: '#DDF2E4',
  wrong: '#B3261E',
  wrongSoft: '#FCE4E1',
  /** red/blue match sides for VS and room seats */
  teamRed: '#D42A2A',
  /** the second side; named teamWhite for history, now the blue corner. White text on it is 6.2:1 */
  teamWhite: '#1F5FB8',
  teamBlue: '#1F5FB8',
  scrim: 'rgba(17,26,58,0.6)',
};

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

/**
 * Legacy names used by screens that have not been redrawn yet; they map onto the new palette so every screen
 * already sits in the same world. New code uses `palette`.
 */
export const colors = {
  paper: palette.floor,
  paperDeep: palette.wainscot,
  paperDark: palette.navyDeep,
  line: palette.line,
  margin: palette.buzzerSoft,
  ink: palette.ink,
  inkMuted: palette.inkSoft,
  rule: palette.line,
  red: palette.buzzer,
  redSoft: palette.buzzerSoft,
  green: palette.correct,
  greenSoft: palette.correctSoft,
  blue: palette.navy,
  blueSoft: palette.navySoft,
  gold: palette.chalkDeep,
  goldSoft: palette.goldSoft,
  chalk: palette.board,
  chalkDeep: palette.boardDeep,
  chalkText: palette.boardText,
  chalkYellow: palette.chalk,
  wood: palette.navyDeep,
  sticker: ['#FFD54A', '#F6A6B8', '#7CC6EE', '#8FD19E', '#F7B267'],
  white: palette.white,
};

/** 4-pt spacing scale. */
export const space = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 };

/**
 * Radii carry meaning: `plate` for printed things (score sheets, stamps, signs), `tile` for interactive
 * surfaces, `pill` for counters and chips, `sheet` for bottom sheets. Nothing uses one radius for everything.
 */
export const radius = { sm: 4, plate: 6, md: 10, tile: 14, lg: 18, sheet: 24, pill: 999 };

/** Type scale (pt). Display sizes use the QuizMan Round face; body uses the platform CJK face. */
export const font = { caption: 12, small: 13, body: 16, lead: 18, title: 22, display: 28, hero: 36, mega: 56 };

/** The display face (jf open huninn subset, OFL 1.1, renamed per the licence). Loaded in app/_layout.tsx. */
export const DISPLAY_FONT = 'QuizManRound';

/** Minimum touch target (Apple HIG 44 pt, Material 48 dp). */
export const touch = 48;

/** Motion tokens (ms). Reduced Motion replaces movement with a short cross-fade or no animation. */
export const motion = { tap: 90, quick: 160, standard: 240, reveal: 420, celebrate: 900 };

/** Elevation is a solid offset "print" shadow (a lip under the object), not a blurred glow. */
export const lip = { sm: 2, md: 4, lg: 6 };
