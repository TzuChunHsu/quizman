/**
 * Campus "exam paper" visual language (plan §05, §19.5) — see docs/UI_DESIGN.md.
 *
 * Paper (cream, ruled lines, red margin) for content; chalkboard green with chalk text for headers; red pen for
 * grading; stickers for earned progress. Contrast (WCAG): ink on paper 13.9:1, chalk on board 8.0:1, and red, green,
 * blue and gold text on paper ≥ 4.5:1 (docs/UI_DESIGN.md). Colour is never the only signal: right/wrong, selected
 * and disabled states always carry a glyph or text as well.
 */
export const colors = {
  paper: '#FBF8F1',
  paperDeep: '#F3EEDF',
  paperDark: '#1E1D1A',
  line: '#DCE6F0', // ruled line on the exam sheet
  margin: '#EFB7B3', // red margin line on the exam sheet
  ink: '#1F2933',
  inkMuted: '#52606D',
  rule: '#D9E2EC',
  red: '#C62828', // red pen: grading, stamps, active tab
  redSoft: '#FDECEA',
  green: '#2E7D32',
  greenSoft: '#E8F5E9',
  blue: '#1565C0',
  blueSoft: '#E3F2FD',
  gold: '#8F5E0A', // ≥ 4.5:1 on paper, goldSoft and under white text
  goldSoft: '#FFF6DB',
  chalk: '#2F4F3E', // chalkboard
  chalkDeep: '#233D30',
  chalkText: '#F4F1E8',
  chalkYellow: '#F6E27A',
  wood: '#8D6E63', // board frame
  sticker: ['#F2B705', '#F48FB1', '#4FC3F7', '#81C784', '#FFB74D'],
  white: '#FFFFFF',
};

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 };
export const radius = { sm: 6, md: 10, lg: 16, pill: 999 };
export const font = { body: 16, small: 13, title: 22, hero: 30 };
/** Minimum touch target (Apple HIG 44 pt, Material 48 dp). */
export const touch = 48;
