/**
 * The leaderboard's pieces. The first three places are whole name plates that get smaller from one to the next, with
 * the face breaking out of the plate; the champion has the light and the crown. Everybody after them stands on a plate
 * of one size behind a large numeral, and the player's own place stays at the foot of the page.
 */
import { Image } from 'expo-image';
import { useEffect, useRef, type ReactNode } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { RANK_UP_BURST } from '../lib/brand-art';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { rankTierLabel, ratingLine, topNameLeast, topStrips } from '../lib/leaderboard.logic';
import { fitName, textEm } from '../lib/stage-fit.logic';
import { tapFeedback } from '../lib/tap';
import { DISPLAY_FONT } from '../theme';
import { LEAN } from './block';
import { PlateStrip } from './plate-strip';
import { useGameplayReduceMotion } from './play-feedback';
import { PlayerFace, TitleChip } from './player-card';
import { RankBadge } from './rank-badge';

const CROWN = require('../../assets/r8/champion-crown.webp') as number;
/** its height for a width of 1; the lower rim is an arch and lies on the round frame */
const CROWN_TALL = 165 / 244;

export interface BoardPlayer {
  rank: number;
  name: string;
  rating?: number;
  tier?: string;
}

/** Gold, silver, bronze: the plate's two lines and the place's own block. */
const METAL = [
  { edge: '#FFD24A', top: '#FFF3B8', bottom: '#FFB21A', lip: '#9C5600' },
  { edge: '#D5DFF2', top: '#FFFFFF', bottom: '#A9B9D6', lip: '#56658A' },
  { edge: '#E0935A', top: '#FFC79A', bottom: '#C06F31', lip: '#5E2B0C' },
] as const;
const GOLD = METAL[0].edge;
/** what a title takes under a name (the ribbon and a little of its emblem) */
const TITLE = { large: 22, small: 18 } as const;

const points = (rating?: number) => (rating === undefined ? '—' : rating.toLocaleString('zh-TW'));

export const spoken = (p: BoardPlayer) =>
  `第 ${p.rank} 名 ${p.name} ${p.rating ?? '—'} 分 ${rankTierLabel(p.tier) ?? ''}`.trim();

/** The page's width without the notch of a tablet's column: the list tells it. */
const usePage = () => {
  const { width, height } = useWindowDimensions();
  return { width: Math.min(width, 620), height };
};

/** One of the first three places. `player` is missing while nobody has it. */
export function TopPlace({
  place,
  player: p,
  outfit,
  mine,
}: {
  place: 1 | 2 | 3;
  player?: BoardPlayer;
  outfit?: EquipmentArt;
  mine?: boolean;
}) {
  const { width, height } = usePage();
  const size = topStrips(width, height)[place - 1]!;
  const metal = METAL[place - 1]!;
  const first = place === 1;
  // the three faces stand on one axis, so the plates read as one column
  const axis = Math.round(topStrips(width, height)[0]!.face / 2) + 26;
  const left = axis + size.face / 2 + 10;
  const crown = size.face * 0.44;
  const title = outfit?.title?.name ? TITLE[first ? 'large' : 'small'] : 0;
  const letters = fitName(p?.name ?? '', width - left - 14, size.name, topNameLeast(size, title));
  return (
    <PlateStrip outfit={outfit} side={mine ? 'red' : 'blue'} height={size.height} edge={metal.edge}>
      <View
        style={StyleSheet.absoluteFill}
        accessible
        accessibilityLabel={p ? `${spoken(p)}${mine ? '，你在這裡' : ''}` : `第 ${place} 名還沒有人`}
      >
        {first ? (
          <View style={[StyleSheet.absoluteFill, { overflow: 'hidden', top: 3, bottom: 3 }]} pointerEvents="none">
            <Image
              source={RANK_UP_BURST}
              style={{
                position: 'absolute',
                width: size.face * 2,
                height: size.face * 2,
                left: axis - size.face,
                top: size.height / 2 - 3 - size.face,
              }}
              contentFit="contain"
              accessible={false}
            />
          </View>
        ) : null}
        {p ? (
          <View style={{ position: 'absolute', left: axis - size.face / 2, top: (size.height - size.face) / 2 }}>
            <PlayerFace outfit={outfit} size={size.face} />
          </View>
        ) : null}
        {first && p ? (
          <Image
            source={CROWN}
            style={{
              position: 'absolute',
              width: crown,
              height: crown * CROWN_TALL,
              left: axis - crown / 2,
              top: (size.height - size.face) / 2 + size.face * 0.07 - crown * CROWN_TALL,
            }}
            contentFit="contain"
            accessible={false}
          />
        ) : null}
        <View style={s.block}>
          <View style={[StyleSheet.absoluteFill, LEAN, s.blockLip, { top: 4, backgroundColor: metal.lip }]} />
          <View
            style={[
              StyleSheet.absoluteFill,
              LEAN,
              s.blockLip,
              {
                bottom: 4,
                backgroundColor: metal.bottom,
                backgroundImage: `linear-gradient(180deg, ${metal.top} 0%, ${metal.bottom} 100%)`,
              },
            ]}
          />
          <Text allowFontScaling={false} style={s.blockText}>
            {place}
          </Text>
        </View>
        {p ? (
          <View style={[s.top, { left }]}>
            <Text allowFontScaling={false} numberOfLines={letters.numberOfLines} style={[s.name, letters.font]}>
              {p.name}
            </Text>
            {title ? (
              <View style={first ? s.titleLarge : s.titleSmall}>
                <TitleChip outfit={outfit} small={!first} />
              </View>
            ) : null}
            <View style={s.score}>
              <RankBadge tier={p.tier} size={size.badge} />
              <Text
                allowFontScaling={false}
                style={[s.rating, { fontSize: size.rating, lineHeight: ratingLine(size.rating) }]}
              >
                {points(p.rating)}
              </Text>
            </View>
          </View>
        ) : (
          <View style={[s.top, { left: 62 }]}>
            <Text allowFontScaling={false} style={[s.name, { fontSize: size.name, lineHeight: size.name * 1.3 }]}>
              虛位以待
            </Text>
          </View>
        )}
      </View>
    </PlateStrip>
  );
}

const ROW = 58;
const NUMERAL = 50;
const ROW_GAP = 6;
/** from one row to the next */
export const ROW_STEP = ROW + ROW_GAP;

/** The place in front of a row: one size for all, smaller only when it would not fit. */
function Numeral({ text, width, base }: { text: string; width: number; base: number }) {
  const fontSize = Math.min(base, Math.floor((width - 6) / textEm(text)));
  return (
    <Text allowFontScaling={false} style={[s.numeral, { width, fontSize, lineHeight: Math.ceil(fontSize * 1.25) }]}>
      {text}
    </Text>
  );
}

/** Place 4 and after. */
export function BoardRow({ player: p, outfit, mine }: { player: BoardPlayer; outfit?: EquipmentArt; mine?: boolean }) {
  const { width } = usePage();
  const rating = textEm(points(p.rating)) * 26 + 4;
  const room = width - NUMERAL - 6 - (ROW - 4) - 8 - 8 - 34 - 8 - rating - 12;
  // two lines and a title have to stay between the plate's lines
  const letters = fitName(p.name, room, 21, 13);
  return (
    <View style={s.row} accessible accessibilityLabel={`${spoken(p)}${mine ? '，你在這裡' : ''}`}>
      <Numeral text={p.rank.toLocaleString('zh-TW')} width={NUMERAL} base={28} />
      <PlateStrip
        outfit={outfit}
        side={mine ? 'red' : 'blue'}
        height={ROW}
        edge={mine ? GOLD : undefined}
        style={{ flex: 1 }}
      >
        <View style={s.line}>
          <PlayerFace outfit={outfit} size={ROW - 4} />
          <View style={s.copy}>
            <Text allowFontScaling={false} numberOfLines={letters.numberOfLines} style={[s.name, letters.font]}>
              {p.name}
            </Text>
            {outfit?.title?.name ? (
              <View style={s.titleSmall}>
                <TitleChip outfit={outfit} small />
              </View>
            ) : null}
          </View>
          <RankBadge tier={p.tier} size={34} />
          <Text allowFontScaling={false} style={[s.rating, s.rowRating]}>
            {points(p.rating)}
          </Text>
        </View>
      </PlateStrip>
    </View>
  );
}

/**
 * The player's own place, always in sight; a tap goes to their row while they are among the ones listed. `right`
 * replaces the points while they have no place yet.
 */
export function MyPlace({
  place,
  name,
  note,
  rating,
  outfit,
  right,
  onPress,
}: {
  /** null before the first ranked game */
  place: string | null;
  name: string;
  note: string;
  rating?: number;
  outfit?: EquipmentArt;
  right?: ReactNode;
  onPress?: () => void;
}) {
  const { width } = usePage();
  const end = right ? 118 : textEm(points(rating)) * 29 + 4;
  const room = width - 6 - (place ? MY_NUMERAL + 8 : 0) - 62 - 8 - 8 - end - 12;
  const letters = fitName(name, room, 21);
  const said = fitName(note, room, 15, 12);
  const spokenPlace = `你的名次 ${place ?? ''}，${rating ?? '—'} 分，${note}`;
  const bar = (
    <PlateStrip outfit={outfit} side="red" height={72} edge={GOLD}>
      <View style={[s.wash, StyleSheet.absoluteFill]} pointerEvents="none" />
      <View
        style={s.line}
        accessible={!right && !onPress}
        accessibilityLabel={right || onPress ? undefined : spokenPlace}
      >
        {place ? <Numeral text={place} width={MY_NUMERAL} base={33} /> : null}
        <PlayerFace outfit={outfit} size={62} />
        <View style={s.copy}>
          <Text allowFontScaling={false} numberOfLines={letters.numberOfLines} style={[s.name, letters.font]}>
            {name}
          </Text>
          <Text allowFontScaling={false} numberOfLines={said.numberOfLines} style={[s.note, said.font]}>
            {note}
          </Text>
        </View>
        {right ? (
          <View>{right}</View>
        ) : (
          <Text allowFontScaling={false} style={[s.rating, { fontSize: 29, lineHeight: 36 }]}>
            {points(rating)}
          </Text>
        )}
      </View>
    </PlateStrip>
  );
  if (!onPress) return bar;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${spokenPlace}，跳到榜上的位置`}
      onPressIn={tapFeedback}
      onPress={onPress}
      style={({ pressed }) => pressed && { transform: [{ translateY: 2 }] }}
    >
      {bar}
    </Pressable>
  );
}
const MY_NUMERAL = 54;

/** The plates come in one after the other, the third place first and the champion last. */
export function SlideIn({ delay, children, style }: { delay: number; children: ReactNode; style?: object }) {
  const reduce = useGameplayReduceMotion();
  const { width } = useWindowDimensions();
  const at = useRef(new Animated.Value(reduce ? 1 : 0)).current;
  useEffect(() => {
    if (reduce) {
      at.setValue(1);
      return;
    }
    const a = Animated.timing(at, {
      toValue: 1,
      delay,
      duration: 340,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
      isInteraction: false,
    });
    a.start();
    return () => a.stop();
  }, [at, delay, reduce]);
  return (
    <Animated.View
      style={[style, { transform: [{ translateX: at.interpolate({ inputRange: [0, 1], outputRange: [width, 0] }) }] }]}
    >
      {children}
    </Animated.View>
  );
}

const shadow = {
  textShadowColor: 'rgba(8, 12, 40, 0.9)',
  textShadowRadius: 4,
  textShadowOffset: { width: 0, height: 2 },
} as const;

const s = StyleSheet.create({
  block: { position: 'absolute', left: 10, bottom: 8, width: 34, height: 42 },
  blockLip: { borderRadius: 5 },
  blockText: {
    height: 38,
    textAlign: 'center',
    color: '#2A1600',
    fontFamily: DISPLAY_FONT,
    fontSize: 27,
    lineHeight: 37,
  },
  top: { position: 'absolute', right: 14, top: 3, bottom: 3, justifyContent: 'center' },
  // never squeezed: a web view would cut the letters instead of letting them stand out
  name: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, flexShrink: 0, ...shadow },
  // a title's emblem is taller than its ribbon; only the ribbon counts
  titleLarge: { marginVertical: -4 },
  titleSmall: { marginVertical: -3 },
  score: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rating: {
    color: '#FFE27A',
    textAlign: 'right',
    fontFamily: DISPLAY_FONT,
    fontVariant: ['tabular-nums'],
    ...shadow,
  },
  row: { flexDirection: 'row', alignItems: 'center', marginBottom: ROW_GAP },
  numeral: { color: '#FFFFFF', textAlign: 'center', fontFamily: DISPLAY_FONT, ...shadow },
  line: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 6, paddingRight: 12 },
  copy: { flex: 1, minWidth: 0, justifyContent: 'center', gap: 1 },
  rowRating: { fontSize: 26, lineHeight: 33 },
  note: { color: '#FFE27A', fontFamily: DISPLAY_FONT, ...shadow },
  wash: {
    top: 3,
    bottom: 3,
    backgroundImage: 'linear-gradient(90deg, rgba(150,16,36,0.85) 0%, rgba(130,16,36,0.4) 55%, rgba(130,16,36,0) 90%)',
  },
});
