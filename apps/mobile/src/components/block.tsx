/**
 * The shapes of the arena UI (docs/DESIGN_SYSTEM.md): thick pieces with two corners cut off, keys that lean 9 degrees
 * and a gold rim for what matters. Only shapes: what stands on them is always upright, in a plain rectangle, so a
 * slanted piece never costs its text any room.
 */
import { Image } from 'expo-image';
import { useCallback, useId, useLayoutEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
  ScrollView,
  type ScrollViewProps,
} from 'react-native';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { ARENA } from '../lib/battle-art';
import { stageChrome as ink } from '../lib/stage-chrome';
import { tapFeedback } from '../lib/tap';
import { DISPLAY_FONT, font } from '../theme';

export const LEAN = { transform: [{ skewX: '-9deg' }] } as const;
/** tall pieces lean less, or their corners would leave the page */
const SLANT = { transform: [{ skewX: '-4deg' }] } as const;

/** Faces, from their lit top to their bottom, the edge under them and the ink that reads on them. */
export const TONE = {
  gold: { top: '#FFE56F', bottom: '#FFB21A', lip: '#9C5600', text: '#4A2300' },
  blue: { top: '#5088FB', bottom: '#2C60DD', lip: '#0F2F8A', text: '#FFFFFF' },
  panel: { top: '#2A57CE', bottom: '#1B3FA9', lip: '#0B2169', text: '#FFFFFF' },
  deep: { top: '#17348F', bottom: '#102878', lip: '#091852', text: '#FFFFFF' },
  red: { top: '#F0505C', bottom: '#CB2238', lip: '#7A0E20', text: '#FFFFFF' },
  green: { top: '#22A35F', bottom: '#0F7A44', lip: '#07482A', text: '#FFFFFF' },
  teal: { top: '#1A9A8E', bottom: '#0B7A70', lip: '#064A44', text: '#FFFFFF' },
  purple: { top: '#9A55EE', bottom: '#7032C6', lip: '#3E167C', text: '#FFFFFF' },
  orange: { top: '#E8701E', bottom: '#BE4A0A', lip: '#6E2804', text: '#FFFFFF' },
  cream: { top: '#FFFDF6', bottom: '#FFF1CC', lip: '#7F4905', text: '#13225E' },
} as const;
export type Tone = keyof typeof TONE;

export const face = (tone: Tone) => `linear-gradient(180deg, ${TONE[tone].top} 0%, ${TONE[tone].bottom} 100%)`;

type Sized = { offsetWidth?: number; offsetHeight?: number };

/** A view's own size, known before its first paint, so a drawn background never appears a frame late. */
export function useSize() {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const put = useCallback(
    (w: number, h: number) =>
      setSize((old) => (Math.abs(old.w - w) < 0.6 && Math.abs(old.h - h) < 0.6 ? old : { w, h })),
    [],
  );
  useLayoutEffect(() => {
    const node = ref.current as unknown as Sized | null;
    if (node?.offsetWidth && node.offsetHeight) put(node.offsetWidth, node.offsetHeight);
  });
  const onLayout = useCallback(
    (e: LayoutChangeEvent) => put(e.nativeEvent.layout.width, e.nativeEvent.layout.height),
    [put],
  );
  return { ref, size, onLayout };
}

/** A box without its top-left and bottom-right corners. */
const cutPath = (x: number, y: number, w: number, h: number, c: number) =>
  `M${x + c} ${y}H${x + w}V${y + h - c}L${x + w - c} ${y + h}H${x}V${y + c}Z`;

/**
 * A thick piece with two corners cut off. `gold` puts the rim around it; `lip` is the edge below. The children keep
 * a plain rectangle to stand in.
 */
export function CutPanel({
  children,
  tone = 'panel',
  gold,
  cut = 18,
  lip = 6,
  style,
  onPress,
  label,
  disabled,
  selected,
}: {
  children?: ReactNode;
  tone?: Tone;
  gold?: boolean;
  cut?: number;
  lip?: number;
  /** layout of the piece and its inside (padding, gap, direction) */
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  label?: string;
  disabled?: boolean;
  selected?: boolean;
}) {
  const box = useSize();
  const inside = (
    <>
      <CutShape size={box.size} tone={tone} gold={gold} cut={cut} lip={lip} />
      {children}
    </>
  );
  // the edge below is part of the piece: what stands in it keeps clear of it
  const own: ViewStyle = { ...s.panel, ...(gold ? s.panelGold : null), ...StyleSheet.flatten(style) };
  const base = own.paddingBottom ?? own.paddingVertical ?? own.padding;
  const foot = { paddingBottom: (typeof base === 'number' ? base : 0) + lip };
  if (!onPress)
    return (
      <View
        ref={box.ref}
        onLayout={box.onLayout}
        style={[own, foot]}
        accessible={label ? true : undefined}
        accessibilityLabel={label}
      >
        {inside}
      </View>
    );
  return (
    <Pressable
      ref={box.ref}
      onLayout={box.onLayout}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, selected }}
      disabled={disabled}
      onPressIn={tapFeedback}
      onPress={onPress}
      style={({ pressed }) => [own, foot, pressed && { transform: [{ translateY: 3 }], opacity: 0.94 }]}
    >
      {inside}
    </Pressable>
  );
}

/** The drawn part of a CutPanel, for a piece that lays its children out itself. */
export function CutShape({
  size: { w, h },
  tone,
  gold,
  cut,
  lip,
}: {
  size: { w: number; h: number };
  tone: Tone;
  gold?: boolean;
  cut: number;
  lip: number;
}) {
  const id = 'cut' + useId().replace(/[^a-z0-9]/gi, '');
  if (!w || !h) return null;
  const t = TONE[tone];
  const tall = h - lip;
  const rim = gold ? 4 : 0;
  return (
    <Svg
      width={w}
      height={h}
      style={s.shape}
      pointerEvents="none"
      accessible={Platform.OS === 'web' ? undefined : false}
    >
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={t.top} />
          <Stop offset="1" stopColor={t.bottom} />
        </LinearGradient>
        {gold ? (
          <LinearGradient id={id + 'g'} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#FFF3BD" />
            <Stop offset="0.18" stopColor="#FFD454" />
            <Stop offset="0.6" stopColor="#F7B02A" />
            <Stop offset="1" stopColor="#D98A10" />
          </LinearGradient>
        ) : null}
      </Defs>
      {lip ? <Path d={cutPath(0, lip, w, tall, cut)} fill={gold ? '#7F4905' : t.lip} /> : null}
      {gold ? <Path d={cutPath(0, 0, w, tall, cut)} fill={`url(#${id}g)`} /> : null}
      <Path d={cutPath(rim, rim, w - 2 * rim, tall - 2 * rim, Math.max(0, cut - rim * 0.59))} fill={`url(#${id})`} />
      {gold ? null : <Path d={`M${cut} 1.5H${w}`} stroke="#FFFFFF" strokeOpacity={0.3} strokeWidth={3} />}
    </Svg>
  );
}

/** A leaning key's face and edge. The label is a sibling, so it stays upright and keeps the full width. */
export function LeanFace({
  tone,
  pressed,
  depth = 6,
  round = 9,
  flat,
}: {
  tone: Tone;
  pressed?: boolean;
  depth?: number;
  round?: number;
  /** no edge under it: a chosen filter, a badge */
  flat?: boolean;
}) {
  const t = TONE[tone];
  return (
    <>
      {flat ? null : <View style={[s.fill, LEAN, { top: depth, borderRadius: round, backgroundColor: t.lip }]} />}
      <View
        style={[
          s.fill,
          {
            bottom: flat ? 0 : depth,
            borderRadius: round,
            backgroundColor: t.bottom,
            backgroundImage: face(tone),
            borderTopWidth: flat ? 0 : 3,
            borderTopColor: 'rgba(255,255,255,0.42)',
            transform: [{ translateY: pressed && !flat ? depth - 2 : 0 }, { skewX: '-9deg' }],
          },
        ]}
      />
    </>
  );
}

/** Leaning tabs: the chosen one is the gold key. */
export function LeanTabs<T extends string | number>({
  label,
  options,
  value,
  onChange,
  disabled,
  height = 44,
}: {
  label: string;
  options: readonly { value: T; label: string; badge?: string | null }[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
  height?: number;
}) {
  const [rowWidth, setRowWidth] = useState(0);
  const count = options.length;
  const longest = options.reduce((n, o) => Math.max(n, o.label.length), 0);
  const compact = count >= 2 && longest >= 4;
  // Use the actual row width, including when rendered in a padded room sheet.
  const slot = compact && rowWidth ? (rowWidth - 5 * (count - 1)) / count : 0;
  const small = compact && slot < 24 + longest * font.lead;
  return (
    <View
      onLayout={compact ? (e) => setRowWidth(e.nativeEvent.layout.width) : undefined}
      style={[s.tabs, disabled && { opacity: 0.5 }]}
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={String(o.value)}
            accessibilityRole="radio"
            accessibilityState={{ checked: on, disabled }}
            accessibilityLabel={o.badge ? `${o.label}，${o.badge}` : o.label}
            disabled={disabled}
            onPressIn={tapFeedback}
            onPress={() => onChange(o.value)}
            style={[s.tab, { height: height + 6 }, small && { paddingHorizontal: 4 }]}
          >
            <LeanFace tone={on ? 'gold' : 'blue'} />
            <Text
              allowFontScaling={false}
              numberOfLines={small ? 2 : 1}
              adjustsFontSizeToFit
              style={[
                s.tabText,
                options.length > 3 && { fontSize: 16 },
                small && { fontSize: slot < 80 ? 14 : 16, lineHeight: 19, textAlign: 'center' },
                { color: on ? TONE.gold.text : '#FFFFFF' },
              ]}
            >
              {o.label}
            </Text>
            {o.badge ? <CountDot text={o.badge} style={s.tabBadge} /> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * A row that goes on past the edge. What is cut off there fades into the page, so a half word reads as "there is more"
 * and not as a mistake; at the end of the row the fade is gone.
 */
export function SideScroll({ children, style, ...rest }: ScrollViewProps) {
  const [more, setMore] = useState(false);
  const at = useRef({ x: 0, box: 0, all: 0 });
  const look = (seen: Partial<{ x: number; box: number; all: number }>) => {
    Object.assign(at.current, seen);
    const { x, box, all } = at.current;
    setMore(box > 0 && all - box - x > 6);
  };
  return (
    <View style={style}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={32}
        onScroll={(e) => look({ x: e.nativeEvent.contentOffset.x })}
        onLayout={(e) => look({ box: e.nativeEvent.layout.width })}
        onContentSizeChange={(all) => look({ all })}
        {...rest}
      >
        {children}
      </ScrollView>
      {more ? <View style={s.fade} pointerEvents="none" /> : null}
    </View>
  );
}

/** One filter in a row of filters: plain words, the chosen one on a leaning white plate. */
export function LeanChip({
  label,
  selected,
  onPress,
  children,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  /** a picture instead of the words */
  children?: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      hitSlop={{ top: 6, bottom: 6 }}
      onPressIn={tapFeedback}
      onPress={onPress}
      style={({ pressed }) => [s.chip, children ? { paddingHorizontal: 7 } : null, pressed && { opacity: 0.7 }]}
    >
      {selected ? <View style={[StyleSheet.absoluteFill, LEAN, s.chipOn]} /> : null}
      {children ?? (
        <Text allowFontScaling={false} style={[s.chipText, selected && { color: '#12277A' }]}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}

/** A leaning bar: what is done in gold on a dark track. `steps` cuts it into that many pieces. */
export function LeanBar({
  fraction,
  steps,
  label,
  height = 12,
  tone = 'gold',
  style,
}: {
  fraction: number;
  steps?: number;
  label: string;
  height?: number;
  tone?: 'gold' | 'green' | 'red' | 'blue';
  style?: StyleProp<ViewStyle>;
}) {
  const part = Math.min(1, Math.max(0, fraction));
  const count = steps && steps > 1 && steps <= 12 ? steps : 1;
  const done = part * count;
  return (
    <View style={[s.bar, { height }, style]} accessible accessibilityRole="progressbar" accessibilityLabel={label}>
      {Array.from({ length: count }, (_, i) => {
        const fill = Math.min(1, Math.max(0, done - i));
        return (
          <View key={i} style={[s.barPart, LEAN]}>
            {fill > 0 ? (
              <View
                style={{
                  width: `${Math.round(fill * 100)}%`,
                  height: '100%',
                  backgroundColor: TONE[tone].bottom,
                  backgroundImage: face(tone),
                }}
              />
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

/** A red count on the corner of an entry. */
export function CountDot({ text, style }: { text: string; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[s.dot, style]} pointerEvents="none">
      <Text allowFontScaling={false} style={s.dotText}>
        {text}
      </Text>
    </View>
  );
}

/** A short word on a leaning plate: a state, a rarity, a multiplier. */
export function LeanTag({
  text,
  tone = 'deep',
  size = 13,
  style,
}: {
  text: string;
  tone?: Tone;
  size?: number;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[s.tag, style]}>
      <View style={[StyleSheet.absoluteFill, LEAN, { borderRadius: 5, backgroundColor: TONE[tone].bottom }]} />
      <Text
        allowFontScaling={false}
        numberOfLines={1}
        style={{ color: TONE[tone].text, fontFamily: DISPLAY_FONT, fontSize: size, lineHeight: size * 1.5 }}
      >
        {text}
      </Text>
    </View>
  );
}

/** Rules in short lines, each behind a small gold mark; a wrapped line stays beside its mark. */
export function RuleLines({ lines }: { lines: readonly string[] }) {
  return (
    <View style={{ gap: 9 }}>
      {lines.map((line) => (
        <View key={line} style={{ flexDirection: 'row', gap: 10 }}>
          <View style={[s.ruleMark, LEAN]} />
          <Text style={s.rule}>{line}</Text>
        </View>
      ))}
    </View>
  );
}

/**
 * A leaning poster in a gold frame: a picture with a band of colour across its foot. The picture and the words stand
 * upright inside, so nothing in it is distorted.
 */
export function LeanPoster({
  picture,
  tone = 'blue',
  band = 48,
  label,
  onPress,
  disabled,
  selected,
  style,
  children,
}: {
  /** fills the poster: an Image with an absolute fill style */
  picture: ReactNode;
  tone?: Tone;
  /** height of the colour band the children stand on */
  band?: number;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  selected?: boolean;
  /** height and place in the row */
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, selected }}
      disabled={disabled}
      onPressIn={tapFeedback}
      onPress={onPress}
      style={({ pressed }) => [
        s.poster,
        style,
        disabled && { opacity: 0.55 },
        pressed && { transform: [{ translateY: 3 }] },
      ]}
    >
      <View style={[StyleSheet.absoluteFill, SLANT, s.posterRim, selected && s.posterChosen]} />
      <View style={[s.posterFace, SLANT]}>
        <View style={s.posterArt}>{picture}</View>
        <View
          style={[s.posterBand, { height: band, backgroundColor: TONE[tone].bottom, backgroundImage: face(tone) }]}
        />
      </View>
      <View style={[s.posterText, { minHeight: band }]} pointerEvents="none">
        {children}
      </View>
    </Pressable>
  );
}

/** The stage every page stands on. It starts at the top edge, whose colour the page header continues. */
export function ArenaStage({ source = ARENA }: { source?: number }) {
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: ink.shell }]} pointerEvents="none" accessible={false}>
      <Image
        source={source}
        contentFit="cover"
        contentPosition="top"
        style={StyleSheet.absoluteFill}
        accessible={false}
      />
    </View>
  );
}

const s = StyleSheet.create({
  // the browser paints a positioned drawing over a text field, so there it goes one layer down
  shape: { position: 'absolute', left: 0, top: 0, ...(Platform.OS === 'web' && { zIndex: -1 }) },
  panel: { padding: 14, gap: 8, ...(Platform.OS === 'web' && { zIndex: 0 }) },
  panelGold: { padding: 16 },
  fill: { position: 'absolute', left: 4, right: 4, top: 0, bottom: 0 },
  fade: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    width: 38,
    backgroundImage: 'linear-gradient(90deg, rgba(21, 45, 136, 0), rgba(21, 45, 136, 0.9))',
  },
  tabs: { flexDirection: 'row', gap: 5 },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 6, paddingHorizontal: 9 },
  tabText: { fontFamily: DISPLAY_FONT, fontSize: font.lead },
  tabBadge: { right: 0, top: -7 },
  chip: { minHeight: 36, paddingHorizontal: 13, justifyContent: 'center', alignItems: 'center' },
  chipOn: { borderRadius: 7, backgroundColor: '#FFFFFF' },
  chipText: { fontFamily: DISPLAY_FONT, fontSize: 17, color: '#FFFFFF' },
  bar: { flexDirection: 'row', gap: 4, paddingHorizontal: 1 },
  barPart: { flex: 1, borderRadius: 3, backgroundColor: ink.panelInset, overflow: 'hidden' },
  poster: { minWidth: 0, justifyContent: 'flex-end' },
  posterRim: {
    left: 5,
    right: 5,
    borderRadius: 9,
    backgroundColor: '#FFCB45',
    borderBottomWidth: 7,
    borderBottomColor: '#7F4905',
  },
  posterChosen: { backgroundColor: '#FFFFFF' },
  posterFace: { position: 'absolute', left: 9, right: 9, top: 4, bottom: 11, borderRadius: 6, overflow: 'hidden' },
  posterArt: { position: 'absolute', left: -14, right: -14, top: 0, bottom: 0, transform: [{ skewX: '4deg' }] },
  posterBand: { position: 'absolute', left: 0, right: 0, bottom: 0, borderTopWidth: 3, borderTopColor: '#FFCB45' },
  posterText: { marginBottom: 11, marginHorizontal: 14, justifyContent: 'center' },
  dot: {
    position: 'absolute',
    right: -4,
    top: -5,
    minWidth: 22,
    height: 22,
    paddingHorizontal: 5,
    borderRadius: 6,
    backgroundColor: '#FF3340',
    borderBottomWidth: 2,
    borderBottomColor: '#96101B',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dotText: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 13, lineHeight: 17 },
  rule: { flex: 1, color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 15, lineHeight: 21 },
  ruleMark: { width: 7, height: 12, marginTop: 5, borderRadius: 2, backgroundColor: '#FFD24A' },
  tag: { alignSelf: 'flex-start', paddingHorizontal: 9, paddingVertical: 1 },
});
