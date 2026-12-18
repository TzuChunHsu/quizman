/**
 * QuizMan icon set — original artwork drawn for this app (docs/DESIGN_SYSTEM.md §Iconography, ASSET_RIGHTS IC-01).
 * 24×24 grid, 2 pt round strokes for interface icons; filled, multi-colour marks for the three resources so they
 * read as game items, not as text. Icons are decorative (react-native-svg is not an accessibility element): the control that holds
 * one always carries its own label.
 */
import Svg, { Circle, G, Path, Rect, Text as SvgText } from 'react-native-svg';
import { usePalette } from '../theme';

export type IconName =
  | 'school'
  | 'book'
  | 'buzzer'
  | 'store'
  | 'idcard'
  | 'gear'
  | 'back'
  | 'close'
  | 'check'
  | 'cross'
  | 'lock'
  | 'clock'
  | 'trophy'
  | 'users'
  | 'door'
  | 'pin'
  | 'refresh'
  | 'share'
  | 'chevron'
  | 'star'
  | 'heart'
  | 'flame'
  | 'wifiOff'
  | 'wrench'
  | 'history'
  | 'chart'
  | 'medal'
  | 'keyboard'
  | 'grid'
  | 'plus'
  | 'search'
  | 'bell'
  | 'flag'
  | 'play'
  | 'link'
  | 'sparkle'
  | 'pencil'
  | 'trash'
  | 'chat'
  | 'logout'
  | 'info'
  | 'home'
  | 'mail'
  | 'gift'
  | 'image'
  | 'textLines'
  | 'mic'
  | 'stop';

const strokes: Record<IconName, string> = {
  mic: 'M12 3.5a2.8 2.8 0 0 0-2.8 2.8v5.4a2.8 2.8 0 0 0 5.6 0V6.3A2.8 2.8 0 0 0 12 3.5zM6.5 11.2a5.5 5.5 0 0 0 11 0M12 16.8v3.7M8.8 20.5h6.4',
  stop: 'M7 7h10v10H7z',
  home: 'M3.5 11.5 12 4.5l8.5 7M6 10v10h12V10M10 20v-5.5h4V20',
  mail: 'M3.5 6h17v12.5h-17zM3.8 6.5 12 13l8.2-6.5',
  image: 'M3.5 5h17v14h-17zM3.5 16l5-5 4 4 3-3 5 5M15.5 9.5a1.5 1.5 0 1 0 0 .01',
  textLines: 'M4 6h16M4 10h16M4 14h11M4 18h8',
  gift: 'M4.5 11h15v9h-15zM3.5 7.5h17V11h-17zM12 7.5V20M12 7.5C10.5 4.5 7 4.2 7 6.2s3.2 1.3 5 1.3c1.8 0 5 .7 5-1.3s-3.5-1.7-5 1.3',
  school: 'M3 21h18M5 21V10l7-5 7 5v11M9 21v-5h6v5M12 5V2.5h3',
  book: 'M4 5.5C6.5 4 9.5 4 12 5.5v14c-2.5-1.5-5.5-1.5-8 0v-14ZM12 5.5c2.5-1.5 5.5-1.5 8 0v14c-2.5-1.5-5.5-1.5-8 0',
  buzzer: 'M5 17h14v3H5zM7 17v-3a5 5 0 0 1 10 0v3M12 4v2M5.5 6.5 7 8M18.5 6.5 17 8',
  store:
    'M4 10v10h16V10M3 10l2-6h14l2 6M3 10c0 1.7 1.3 3 3 3s3-1.3 3-3c0 1.7 1.3 3 3 3s3-1.3 3-3c0 1.7 1.3 3 3 3s3-1.3 3-3M10 20v-5h4v5',
  idcard:
    'M3 6h18v13H3zM3 9.5h18M7 13.5a2 2 0 1 0 4 0 2 2 0 1 0-4 0M14 13h4M14 16h3M6.5 17.5c.5-1.3 1.5-2 2.5-2s2 .7 2.5 2',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM12 2.5v3M12 18.5v3M21.5 12h-3M5.5 12h-3M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1M18.7 18.7l-2.1-2.1M7.4 7.4 5.3 5.3',
  back: 'M15 5l-7 7 7 7',
  close: 'M6 6l12 12M18 6 6 18',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  cross: 'M6.5 6.5l11 11M17.5 6.5l-11 11',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3M12 14.5v2.5',
  clock: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17ZM12 7.5V12l3 2',
  trophy:
    'M8 4h8v5a4 4 0 0 1-8 0V4ZM8 6H5v1.5A3 3 0 0 0 8 10.5M16 6h3v1.5a3 3 0 0 1-3 3M12 13v4M8.5 20h7M9.5 17h5v3h-5z',
  users:
    'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3.5 19.5c.6-3 2.8-5 5.5-5s4.9 2 5.5 5M16 5.5a3 3 0 0 1 0 5.5M17.5 14.7c1.6.7 2.7 2.4 3 4.8',
  door: 'M6 21V4h12v17M4 21h16M14.5 12.5v1',
  pin: 'M12 21v-6M8 4h8l-1 5 3 3H6l3-3-1-5Z',
  refresh: 'M19.5 8.5A8 8 0 0 0 5 9M4.5 15.5A8 8 0 0 0 19 15M19.5 4v4.5H15M4.5 20v-4.5H9',
  share: 'M12 15V3.5M7.5 8 12 3.5 16.5 8M5 12v8h14v-8',
  chevron: 'M9 5l7 7-7 7',
  star: 'M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.8L12 3.5Z',
  heart: 'M12 20s-7.5-4.4-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.6-7.5 10-7.5 10Z',
  flame:
    'M12 21c-3.6 0-6-2.4-6-5.7 0-3.6 3.2-5.2 3.6-9.3 2.3 1.2 4 3.5 4.1 5.7.8-.6 1.3-1.6 1.4-2.7 1.8 1.5 2.9 3.8 2.9 6.3 0 3.3-2.4 5.7-6 5.7Z',
  wifiOff:
    'M3.5 3.5l17 17M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 4.4-2.5M14.6 10.5A10 10 0 0 1 19 13M2 9.5a15 15 0 0 1 4.3-2.6M10.5 6.1A15 15 0 0 1 22 9.5M12 20h.01',
  wrench: 'M14.5 4.5a4.5 4.5 0 0 0 5 6.2L12 18.2a2.1 2.1 0 1 1-3-3l7.5-7.5a4.5 4.5 0 0 1-2-3.2ZM4 20l3-3',
  history: 'M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4M12 8v4.5l3 1.5',
  chart: 'M4 20V4M4 20h16M8 16v-4M12 16V8M16 16v-6',
  trash: 'M4.5 6.5h15M9.5 6.5V4h5v2.5M6.5 6.5l1 13.5h9l1-13.5M10 10.5v6M14 10.5v6',
  chat: 'M4 5h16v11H9l-5 4V5ZM8 9.5h8M8 12.5h5',
  logout: 'M14 4H5v16h9M10 12h10M16.5 8.5 20 12l-3.5 3.5',
  info: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17ZM12 11v5.5M12 7.5h.01',
  pencil: 'M4 20l1-4.5L15.5 5a2.1 2.1 0 0 1 3 3L8 18.5 4 20ZM13.5 7l3 3',
  medal:
    'M8 3h8l-2.5 6h-3L8 3ZM12 9.5a5 5 0 1 0 0 10 5 5 0 0 0 0-10ZM12 12l.9 1.9 2 .3-1.5 1.4.4 2-1.8-1-1.8 1 .4-2-1.5-1.4 2-.3L12 12Z',
  keyboard: 'M3 7h18v11H3zM6.5 10.5h1M10 10.5h1M13.5 10.5h1M17 10.5h.5M7.5 14.5h9',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  plus: 'M12 5v14M5 12h14',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM15.5 15.5 20 20',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15L6 16ZM10 20.5a2 2 0 0 0 4 0',
  flag: 'M5 21V4M5 4.5c4-2 7 2 11 0v8c-4 2-7-2-11 0',
  play: 'M8 5.5v13l10.5-6.5L8 5.5Z',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  sparkle:
    'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3ZM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16Z',
};

export function Icon({
  name,
  size = 24,
  color: inputcolor,
  strokeWidth = 2,
  fill,
}: {
  name: IconName;
  size?: number;
  color?: string;
  strokeWidth?: number;
  /** solid fill (stars, hearts, flames) */
  fill?: string;
}) {
  const palette = usePalette();
  const color = inputcolor === undefined ? palette.navy : inputcolor;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        d={strokes[name]}
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill={fill ?? 'none'}
      />
    </Svg>
  );
}

export type ResourceKind = 'play_credit' | 'coins' | 'gems';

/**
 * Resource marks. 靈感 = an open palm with a small heart (the classroom "hand of love" — here a token of
 * encouragement, never a punishment); 柯基幣 = a scalloped gold sticker with a star; 汪鑽 = a test paper
 * with a red-pen 100.
 */
export function ResourceIcon({ kind, size = 22 }: { kind: ResourceKind; size?: number }) {
  const palette = usePalette();
  if (kind === 'play_credit')
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24">
        <Path
          d="M7 21c-2-1.6-3-3.7-3-6.2V9.3c0-.9.7-1.6 1.5-1.6S7 8.4 7 9.3V12V5.6C7 4.7 7.7 4 8.5 4S10 4.7 10 5.6V11V4.1c0-.9.7-1.6 1.5-1.6S13 3.2 13 4.1V11V5.1c0-.9.7-1.6 1.5-1.6S16 4.2 16 5.1V14l1.4-1.7c.6-.7 1.7-.8 2.3-.1.6.5.6 1.4.2 2l-3 4.6A6 6 0 0 1 12 21H7Z"
          fill={palette.corgiSoft}
          stroke={palette.corgiDeep}
          strokeWidth={1.5}
          strokeLinejoin="round"
        />
        <Path
          d="M10.5 17.3s-2.4-1.4-2.4-3.1c0-.8.6-1.4 1.3-1.4.5 0 .9.3 1.1.6.2-.3.6-.6 1.1-.6.7 0 1.3.6 1.3 1.4 0 1.7-2.4 3.1-2.4 3.1Z"
          fill={palette.buzzer}
        />
      </Svg>
    );
  if (kind === 'coins')
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24">
        <Path
          d="M12 1.8l2.1 1.6 2.6-.4 1 2.4 2.4 1-.4 2.6 1.6 2.1-1.6 2.1.4 2.6-2.4 1-1 2.4-2.6-.4L12 22.2l-2.1-1.6-2.6.4-1-2.4-2.4-1 .4-2.6L2.7 13l1.6-2.1-.4-2.6 2.4-1 1-2.4 2.6.4L12 1.8Z"
          fill={palette.chalk}
          stroke={palette.chalkDeep}
          strokeWidth={1.2}
        />
        <Path d="M12 6.8l1.5 3.1 3.4.5-2.5 2.4.6 3.4-3-1.6-3 1.6.6-3.4-2.5-2.4 3.4-.5L12 6.8Z" fill={palette.buzzer} />
      </Svg>
    );
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Rect
        x={4}
        y={2.5}
        width={16}
        height={19}
        rx={1.5}
        fill={palette.white}
        stroke={palette.navy}
        strokeWidth={1.4}
      />
      <Path d="M7 7h6M7 9.5h4" stroke={palette.line} strokeWidth={1.2} strokeLinecap="round" />
      <SvgText x={12.3} y={17.6} fontSize={8.5} fontWeight="900" fill={palette.buzzer} textAnchor="middle">
        100
      </SvgText>
      <Path d="M6 19.5c3-.8 9-.8 12.5-1.8" stroke={palette.buzzer} strokeWidth={1.2} strokeLinecap="round" />
    </Svg>
  );
}

/** Filled star used for ratings; `on=false` draws the empty outline. */
export function StarMark({ on, size = 18 }: { on: boolean; size?: number }) {
  const palette = usePalette();
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        d={strokes.star}
        fill={on ? palette.chalk : 'none'}
        stroke={on ? palette.chalkDeep : palette.line}
        strokeWidth={1.8}
        strokeLinejoin="round"
      />
    </Svg>
  );
}

/** Red-pen grading mark: ◯ for right, ✕ for wrong, drawn as a teacher would. */
export function GradeMark({ ok, size = 40 }: { ok: boolean; size?: number }) {
  const palette = usePalette();
  return (
    <Svg width={size} height={size} viewBox="0 0 40 40">
      {ok ? (
        <Path
          d="M20 5c9 0 15.5 6 15.5 14.5S29 35 19.5 35 4.5 29 4.5 20.5C4.5 12 11 6.5 22 6"
          stroke={palette.buzzer}
          strokeWidth={4}
          strokeLinecap="round"
          fill="none"
        />
      ) : (
        <G stroke={palette.buzzer} strokeWidth={4.5} strokeLinecap="round">
          <Path d="M9 8.5 31 32" />
          <Path d="M31.5 8 8.5 31.5" />
        </G>
      )}
    </Svg>
  );
}

/** Small round avatar placeholder (the corgi's paw) until cosmetics art ships (KI-UX-05). */
export function PawMark({ size = 24, color: inputcolor }: { size?: number; color?: string }) {
  const palette = usePalette();
  const color = inputcolor === undefined ? palette.corgiDeep : inputcolor;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Circle cx={12} cy={15} r={4.6} fill={color} />
      <Circle cx={6.3} cy={10.2} r={2.1} fill={color} />
      <Circle cx={9.6} cy={6.2} r={2.1} fill={color} />
      <Circle cx={14.4} cy={6.2} r={2.1} fill={color} />
      <Circle cx={17.7} cy={10.2} r={2.1} fill={color} />
    </Svg>
  );
}
