/**
 * The arena palette (docs/DESIGN_SYSTEM.md): one bright blue stage for every page. Background-only roles have their own
 * `*Fill` tokens, because a colour that reads as text on blue (navy, buzzerDeep, correct, ink) cannot also carry white
 * text as a fill. Contrast for every text/background pair is checked in theme.test.ts (WCAG 2.2 AA, 4.5:1).
 */
import { stageChrome } from './stage-chrome';

export const PALETTE = {
  white: '#FFFFFF',
  teamRed: stageChrome.action,
  teamBlue: '#2459D6',
  /** the one alarm colour: white text on it */
  buzzer: stageChrome.action,
  /** the stage light */
  chalk: stageChrome.gold,
  boardText: '#FFFFFF',
  floor: stageChrome.shell,
  plaster: stageChrome.panel,
  wainscot: '#19379B',
  wainscotDeep: '#8BF5C2',
  navy: '#DCE6FF',
  navyDeep: stageChrome.panelInset,
  navySoft: stageChrome.selected,
  navyFill: stageChrome.selected,
  corgi: '#FF9A35',
  corgiSoft: '#6B3410',
  corgiDeep: '#FFCB96',
  buzzerDeep: '#FFB8AD',
  buzzerSoft: '#7A1B2A',
  buzzerFill: '#C4243A',
  chalkDeep: '#FFE08A',
  board: '#122C86',
  boardDeep: stageChrome.deep,
  gold: stageChrome.gold,
  goldSoft: '#5A4310',
  ink: stageChrome.ink,
  inkSoft: stageChrome.soft,
  inkFill: '#0F2675',
  line: stageChrome.seam,
  correct: '#7DF5B8',
  correctSoft: '#0C5636',
  correctFill: '#0F7A44',
  wrong: '#FFB8AD',
  wrongSoft: '#7A1B2A',
  scrim: 'rgba(5, 12, 52, 0.78)',
} as const;

export type Palette = { [K in keyof typeof PALETTE]: string };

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

/** Text-on-background pairs the palette must meet at 4.5:1. */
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
