/**
 * QuizMan 2026Q4 palettes (docs/UI_REBRAND_GUIDE.md): an editorial light theme and a premium dark theme.
 *
 * Token names are kept from the 2026-12-11 design system so every screen moves at once. Background-only roles have
 * their own `*Fill` tokens, because in dark mode a colour that reads as text on a dark surface (navy, buzzerDeep,
 * correct, ink) cannot also carry white text as a fill. Contrast for every text/background pair is checked in
 * theme.test.ts (WCAG 2.2 AA, 4.5:1).
 *
 * One primary colour (buzzer, the action) and one accent (chalk, the stage light). Gold is muted, never casino.
 */
import { stageChrome } from './stage-chrome';

export type Scheme = 'light' | 'dark';

const shared = {
  white: '#FFFFFF',
  teamRed: stageChrome.action,
  /** named teamWhite for history; the blue corner */
  teamWhite: '#2457A8',
  teamBlue: '#2457A8',
  /** 搶答紅 the one primary action colour: white text 5.0:1 in both themes */
  buzzer: stageChrome.action,
  /** 招牌黃 the stage accent */
  chalk: '#F5C451',
  /** the battle stage stays dark in both themes (spotlight question card) */
  boardText: '#F4F2EC',
};

export const PALETTES = {
  light: {
    ...shared,
    floor: '#EBEFF5',
    plaster: '#FFFFFF',
    wainscot: '#EEEAE2',
    wainscotDeep: '#1F7A55',
    navy: '#1F2A44',
    navyDeep: '#12182A',
    navySoft: '#E7EAF1',
    navyFill: '#1F2A44',
    corgi: '#EE7F2D',
    corgiSoft: '#FDEBDB',
    corgiDeep: '#9C4A0C',
    buzzerDeep: '#9A2E14',
    buzzerSoft: '#FBE7E1',
    buzzerFill: '#9A2E14',
    chalkDeep: '#7D5F00',
    board: '#102440',
    boardDeep: '#0C0F17',
    gold: '#8C6D33',
    goldSoft: '#F7EEDB',
    ink: '#16181D',
    inkSoft: '#555B66',
    inkFill: '#16181D',
    line: '#E3DFD6',
    correct: '#1E7A47',
    correctSoft: '#E0F2E6',
    correctFill: '#1E7A47',
    wrong: '#B3261E',
    wrongSoft: '#FCE6E2',
    scrim: 'rgba(18,20,26,0.55)',
  },
  dark: {
    ...shared,
    floor: stageChrome.shell,
    plaster: stageChrome.panel,
    wainscot: '#1E2D45',
    wainscotDeep: '#62CC98',
    navy: '#D2DCF0',
    navyDeep: stageChrome.deep,
    navySoft: stageChrome.selected,
    navyFill: '#243552',
    corgi: '#F08A3A',
    corgiSoft: '#36251A',
    corgiDeep: '#F3A260',
    buzzerDeep: '#FF8B6E',
    buzzerSoft: '#3A1E17',
    buzzerFill: '#A8361A',
    chalkDeep: '#E6BC4A',
    board: stageChrome.panelInset,
    boardDeep: stageChrome.deep,
    gold: stageChrome.gold,
    goldSoft: '#332A1A',
    ink: stageChrome.ink,
    inkSoft: stageChrome.soft,
    inkFill: '#222F45',
    line: '#2D3D56',
    correct: '#5BC98A',
    correctSoft: '#15301F',
    correctFill: '#1E7A47',
    wrong: '#F0756C',
    wrongSoft: '#3A1B19',
    scrim: 'rgba(5, 9, 18, 0.72)',
  },
} as const;

export type Palette = { [K in keyof (typeof PALETTES)['light']]: string };

/** The palette for a system colour scheme; anything unknown falls back to light. */
export function pickPalette(scheme: string | null | undefined): Palette {
  return scheme === 'dark' ? PALETTES.dark : PALETTES.light;
}

/** WCAG relative-luminance contrast ratio of two #RRGGBB colours. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const h = hex.replace('#', '');
    const [r, g, bl] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
    const f = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(bl!);
  };
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Text-on-background pairs every theme must meet at 4.5:1. */
export const CONTRAST_PAIRS: Array<[keyof Palette, keyof Palette]> = [
  ['ink', 'floor'],
  ['ink', 'plaster'],
  ['ink', 'wainscot'],
  ['inkSoft', 'floor'],
  ['inkSoft', 'plaster'],
  ['navy', 'plaster'],
  ['navy', 'floor'],
  ['navy', 'navySoft'],
  ['white', 'navyFill'],
  ['white', 'buzzer'],
  ['white', 'buzzerFill'],
  ['white', 'correctFill'],
  ['white', 'inkFill'],
  ['white', 'teamRed'],
  ['white', 'teamBlue'],
  ['buzzerDeep', 'plaster'],
  ['corgiDeep', 'plaster'],
  ['corgiDeep', 'corgiSoft'],
  ['correct', 'correctSoft'],
  ['correct', 'plaster'],
  ['wrong', 'wrongSoft'],
  ['wrong', 'plaster'],
  ['chalk', 'board'],
  ['boardText', 'board'],
  ['chalkDeep', 'plaster'],
  ['wainscotDeep', 'plaster'],
  ['gold', 'plaster'],
];

/** Keep the existing lobby layout and semantic colors; unsafe tokens fall back to the built-in palette. */
export function homeThemePalette(fallback: string, tokens: Record<string, string>): Palette {
  const base = pickPalette(fallback === 'minimal-dark' ? 'dark' : 'light');
  const next = { ...base };
  const mapping = {
    floor: 'background',
    plaster: 'surface',
    wainscot: 'surfaceAlt',
    ink: 'textPrimary',
    inkSoft: 'textSecondary',
    navy: 'textPrimary',
    line: 'border',
    buzzer: 'accentFill',
  } as const;
  for (const [key, token] of Object.entries(mapping)) {
    const value = tokens[token];
    if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) return base;
    next[key as keyof Palette] = value;
  }
  return CONTRAST_PAIRS.every(([fg, bg]) => contrast(next[fg], next[bg]) >= 4.5) ? next : base;
}
