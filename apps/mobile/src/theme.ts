/**
 * QuizMan design tokens — 「搶答鈴 × 台灣校園」 (docs/DESIGN_SYSTEM.md).
 *
 * The brand comes from the Owner's icon: a corgi host in a navy bow tie pressing a red buzzer. The world around it
 * is a Taiwanese school: terrazzo floors (磨石子), the two-tone classroom wall (white above, green wainscot below),
 * uniform navy with an embroidered student number (繡學號), classroom door plates (門牌), the sports-day red/white
 * teams (運動會紅白對抗), certificates (獎狀) and the school store's handwritten price list (福利社價目表).
 *
 * One bold element: the red buzzer is the primary action, and only the primary action. Everything else is quiet.
 *
 * Contrast (WCAG 2.2, checked in docs/DESIGN_SYSTEM.md): ink on floor 13.7:1, navy on floor 10.6:1, white on navy
 * 12.4:1, white on buzzer 5.0:1, inkSoft on floor 6.4:1, correct/wrong text on their tints ≥ 4.6:1. White never sits
 * on corgi orange (2.7:1); orange is a fill and a frame, `corgiDeep` carries text and icons. Colour is never
 * the only signal: right/wrong, selected and locked states always carry a mark or text too.
 */
export const palette = {
  /** 磨石子 floor: the app background (with assets/textures/terrazzo.png on top) */
  floor: '#ECEEE8',
  /** wall plaster above the wainscot: panels that hold reading content */
  plaster: '#FAFAF6',
  /** 牆裙綠 the classroom wainscot: secondary panels, selected chips */
  wainscot: '#CFE2D3',
  wainscotDeep: '#2F6B4F',
  /** 制服藍 uniform navy: headers, HUD, identity, body emphasis */
  navy: '#1D3263',
  navyDeep: '#132245',
  navySoft: '#DCE3F2',
  /** 柯基橘 corgi orange: XP, highlights, brand warmth */
  corgi: '#E9862C',
  corgiSoft: '#FCE8D2',
  corgiDeep: '#A4520E',
  /** 搶答紅 buzzer red: the primary action, and red-pen grading marks */
  buzzer: '#D42A2A',
  buzzerDeep: '#9B1717',
  buzzerSoft: '#FBE3E1',
  /** 粉筆黃 chalk yellow: stars, Fever */
  chalk: '#FFD54A',
  chalkDeep: '#8A6A00',
  /** 黑板 chalkboard: in-game question surface */
  board: '#21463A',
  boardDeep: '#183429',
  boardText: '#F3F1E7',
  /** 獎狀金 certificate gold */
  gold: '#B8862B',
  goldSoft: '#FFF3D1',
  ink: '#17213A',
  inkSoft: '#4A5570',
  line: '#C9CFC6',
  white: '#FFFFFF',
  correct: '#1F7A46',
  correctSoft: '#DDF2E4',
  wrong: '#B3261E',
  wrongSoft: '#FCE4E1',
  /** sports-day team colours (運動會) for VS and room seats */
  teamRed: '#D42A2A',
  teamWhite: '#F4F2EC',
  teamBlue: '#1D3263',
  scrim: 'rgba(19,34,69,0.55)',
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
 * Radii carry meaning: `plate` for door plates and ID cards (printed, nearly square), `tile` for interactive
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
