/**
 * 1v1 battle stage pieces (art inventory 06 and 12-B): the VS screen shown during the server's pre-match hold and the
 * result ribbon on the review. Presentation only.
 */
import { Image } from 'expo-image';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { serverClock } from '../lib/api';
import { CLASH_RISE, RESULT_BANNER } from '../lib/battle-art';
import { RESULT_VERDICT, type ResultOutcome } from '../lib/battle-stage.logic';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { cue } from '../lib/feedback';
import { rankName } from '../lib/ranked-result.logic';
import { nameFont } from '../lib/stage-fit.logic';
import { RISE_DEG, versusPage, type VersusPage } from '../lib/versus-page.logic';
import { GOLD_LIP } from '../lib/stage-chrome';
import { DISPLAY_FONT } from '../theme';
import { useArenaMotion } from './ArenaMotion';
import { LeanTag } from './block';
import { useEquippedScene } from './cosmetic-scenes';
import { GOLD, Pop } from './play-feedback';
import { PlateStrip } from './plate-strip';
import { bestRank, PlayerFace, TitleChip, usePlayer } from './player-card';
import { RankPlaceBadge } from './rating-change';

export interface IntroPlayer {
  userId: string;
  nickname: string;
  outfit?: EquipmentArt;
}

/**
 * The VS screen: the rival comes in above on blue, I come in below on red, and the banner slams down across the line
 * between us with both faces breaking out of it (`versusPage`). Each side shows what the player chose to be seen with:
 * the whole name plate, the title, their level, rank and season record. It fills the server's hold before question 1
 * (5 s in ranked), so it never takes answer time; `startsAt` drives the count.
 */
export function MatchIntro({
  me,
  rival,
  caption,
  mode,
  startsAt,
}: {
  me: IntroPlayer;
  rival: IntroPlayer;
  caption: string;
  mode?: string;
  /** server clock time of question 1; without it the count runs from 3 */
  startsAt?: number | null;
}) {
  const motion = useArenaMotion();
  const screen = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // the shop's preview keeps a bar under this page, so it is measured and not taken from the screen
  const [page, setPage] = useState({ width: screen.width, height: screen.height });
  const banner = useEquippedScene('vs_banner');
  const [end] = useState(() => startsAt ?? serverClock.now() + 3000);
  const enter = useRef(new Animated.Value(0)).current;
  const slam = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!motion) {
      enter.setValue(1);
      slam.setValue(1);
      return;
    }
    const a = Animated.sequence([
      Animated.spring(enter, { toValue: 1, friction: 8, tension: 60, useNativeDriver: true }),
      Animated.spring(slam, { toValue: 1, friction: 4, tension: 160, useNativeDriver: true }),
    ]);
    a.start();
    return () => a.stop();
  }, [enter, motion, slam]);
  const { width, height } = page;
  const p = versusPage(width, height, insets, COUNT);
  const from = (dir: 1 | -1) => ({
    transform: [{ translateX: enter.interpolate({ inputRange: [0, 1], outputRange: [dir * width, 0] }) }],
  });
  const at = (c: { x: number; y: number }) =>
    ({ position: 'absolute', left: c.x - p.face / 2, top: c.y - p.face / 2 }) as const;
  return (
    <View
      style={styles.intro}
      accessibilityLabel={`${me.nickname} 對 ${rival.nickname}`}
      onLayout={(e) => {
        const box = e.nativeEvent.layout;
        setPage((old) =>
          Math.abs(old.width - box.width) < 1 && Math.abs(old.height - box.height) < 1
            ? old
            : { width: box.width, height: box.height },
        );
      }}
    >
      <Image source={CLASH_RISE} style={StyleSheet.absoluteFill} contentFit="fill" transition={0} accessible={false} />
      <LeanTag text={caption} size={20} style={[styles.caption, { top: insets.top + 12 }]} />
      <Animated.View style={[StyleSheet.absoluteFill, from(1)]} pointerEvents="none">
        <Fighter player={rival} side="blue" top={p.rivalPlate} height={p.plate} />
        <Record player={rival} mode={mode} y={p.rivalRank.y} badge={p.rivalRank.badge} />
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, from(-1)]} pointerEvents="none">
        <Fighter player={me} side="red" top={p.myPlate} height={p.plate} />
        <Record player={me} mode={mode} y={p.myRank.y} badge={p.myRank.badge} mine />
      </Animated.View>
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          {
            opacity: slam,
            transform: [{ scale: slam.interpolate({ inputRange: [0, 1], outputRange: [banner ? 1.3 : 2.4, 1] }) }],
          },
        ]}
        pointerEvents="none"
      >
        {banner ? (
          <BannerBand uri={banner} box={p.band} />
        ) : (
          <Text allowFontScaling={false} style={[styles.vs, { top: p.seam - VS_LINE / 2 }]}>
            VS
          </Text>
        )}
      </Animated.View>
      <Animated.View style={[at(p.rivalFace), from(1)]} pointerEvents="none">
        <PlayerFace outfit={rival.outfit} size={p.face} />
      </Animated.View>
      <Animated.View style={[at(p.myFace), from(-1)]} pointerEvents="none">
        <PlayerFace outfit={me.outfit} size={p.face} />
      </Animated.View>
      <View style={[styles.foot, { bottom: insets.bottom }]}>
        <IntroCount end={end} motion={motion} />
      </View>
    </View>
  );
}
/** The player's VS banner, turned onto the line between blue and red. */
function BannerBand({ uri, box }: { uri: string; box: VersusPage['band'] }) {
  return (
    <View style={[styles.band, box]}>
      <Image
        source={{ uri, cacheKey: uri }}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        cachePolicy="memory-disk"
        accessible={false}
      />
    </View>
  );
}

/**
 * Waiting for a ranked rival: the VS page with the rival's half still empty, so the found rival only has to step in.
 * `clock` counts up in the free corner; `note` says what is going on (a slow network, a long wait).
 */
export function QueueStage({
  me,
  caption,
  mode,
  title,
  note,
  clock,
  searching,
  children,
}: {
  me: IntroPlayer;
  caption: string;
  mode?: string;
  title: string;
  note: string | null;
  clock?: ReactNode;
  searching: boolean;
  /** the way out, under my plate */
  children?: ReactNode;
}) {
  const motion = useArenaMotion();
  const screen = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const banner = useEquippedScene('vs_banner');
  const p = versusPage(screen.width, screen.height, insets, QUEUE_FOOT);
  const wave = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    wave.setValue(0);
    if (!motion || !searching) return;
    const loop = Animated.loop(
      Animated.timing(wave, {
        toValue: 1,
        duration: 1800,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
        isInteraction: false,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [motion, searching, wave]);
  const seat = { width: p.face, height: p.face, borderRadius: p.face / 2 };
  const at = (c: { x: number; y: number }) =>
    ({ position: 'absolute', left: c.x - p.face / 2, top: c.y - p.face / 2 }) as const;
  return (
    <View style={styles.intro}>
      <Image source={CLASH_RISE} style={StyleSheet.absoluteFill} contentFit="fill" transition={0} accessible={false} />
      <LeanTag text={caption} size={20} style={[styles.caption, { top: insets.top + 12 }]} />
      <View
        style={[styles.plate, styles.empty, { top: p.rivalPlate, height: p.plate }]}
        accessibilityLiveRegion="polite"
      >
        <Text allowFontScaling={false} style={styles.waitTitle}>
          {title}
        </Text>
        {note ? (
          <Text allowFontScaling={false} style={styles.waitNote} numberOfLines={3}>
            {note}
          </Text>
        ) : null}
      </View>
      <View style={[styles.record, { top: p.rivalRank.y - 60 }]}>{clock}</View>
      {banner ? <BannerBand uri={banner} box={p.band} /> : null}
      <View style={[at(p.rivalFace), seat, styles.seat]}>
        {searching && motion ? (
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              styles.wave,
              { borderRadius: p.face / 2 },
              {
                opacity: wave.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 0.9, 0] }),
                transform: [{ scale: wave.interpolate({ inputRange: [0, 1], outputRange: [1, 1.4] }) }],
              },
            ]}
          />
        ) : null}
        <Text allowFontScaling={false} style={[styles.who, { fontSize: p.face * 0.56, lineHeight: p.face * 0.76 }]}>
          ?
        </Text>
      </View>
      <View style={at(p.myFace)}>
        <PlayerFace outfit={me.outfit} size={p.face} />
      </View>
      <Record player={me} mode={mode} y={p.myRank.y} badge={p.myRank.badge} mine />
      <Fighter player={me} side="red" top={p.myPlate} height={p.plate} />
      <View style={[styles.queueFoot, { bottom: insets.bottom }]}>{children}</View>
    </View>
  );
}
const QUEUE_FOOT = 88;

/** the room of the count under my plate, and the line of the drawn VS */
const COUNT = 76;
const VS_LINE = 100;

/** A VS banner straight across a shop card (2.5:1), with both players in the two rings that every banner leaves free. */
export function VersusStrip({
  uri,
  width,
  left,
  right,
}: {
  uri: string;
  width: number;
  left?: EquipmentArt;
  right?: EquipmentArt;
}) {
  const height = width / 2.5;
  const face = height * 0.6;
  const at = (x: number) =>
    ({ position: 'absolute', left: width * x - face / 2, top: height * 0.5 - face / 2 }) as const;
  return (
    <View style={{ width, height }}>
      <Image
        source={{ uri, cacheKey: uri }}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        cachePolicy="memory-disk"
        accessible={false}
      />
      <View style={at(0.2)}>
        <PlayerFace outfit={left} size={face} />
      </View>
      <View style={at(0.8)}>
        <PlayerFace outfit={right} size={face} />
      </View>
    </View>
  );
}

/** One player's plate from edge to edge, with the name and title on its dark end. */
function Fighter({
  player,
  side,
  top,
  height,
}: {
  player: IntroPlayer;
  side: 'red' | 'blue';
  top: number;
  height: number;
}) {
  const card = usePlayer(player.userId).data;
  return (
    <PlateStrip outfit={player.outfit} side={side} height={height} style={[styles.plate, { top }]}>
      <Text
        allowFontScaling={false}
        style={[styles.name, nameFont(player.nickname, height < 76 ? 24 : 29)]}
        numberOfLines={1}
      >
        {player.nickname}
      </Text>
      <View style={styles.nameRow}>
        <TitleChip outfit={player.outfit} />
        {card ? <Text style={styles.level}>等級 {card.level}</Text> : null}
      </View>
    </PlateStrip>
  );
}

/** This season's rank and record, in the corner the face leaves free. */
function Record({
  player,
  mode,
  y,
  badge,
  mine,
}: {
  player: IntroPlayer;
  mode?: string;
  y: number;
  badge: number;
  mine?: boolean;
}) {
  const card = usePlayer(player.userId).data;
  const rank = bestRank(card, mode);
  if (!card) return null;
  return (
    <View style={[styles.record, mine && styles.recordMine, { top: y - 60 }]}>
      {rank && badge ? <RankPlaceBadge tier={rank.tier} division={rank.division} size={badge} /> : null}
      <View style={{ alignItems: mine ? 'flex-end' : 'flex-start' }}>
        <Text allowFontScaling={false} style={styles.rank}>
          {rank ? rankName(rank.tier, rank.division) : '本季首戰'}
        </Text>
        {rank ? (
          <Text allowFontScaling={false} style={[styles.tally, mine && { textAlign: 'right' }]}>
            {rank.rating} 分{'\n'}
            {rank.wins} 勝 {rank.losses} 敗
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function IntroCount({ end, motion }: { end: number; motion: boolean }) {
  const read = () => Math.max(0, Math.ceil((end - serverClock.now()) / 1000));
  const [left, setLeft] = useState(read);
  const last = useRef(left);
  useEffect(() => {
    const timer = setInterval(() => {
      const next = read();
      if (next === last.current) return;
      last.current = next;
      setLeft(next);
      if (next > 0 && next <= 3) cue('countdown_tick');
      if (next === 0) clearInterval(timer);
    }, 100);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [end]);
  const text = left > 3 ? '準備' : left > 0 ? String(left) : '開戰！';
  return (
    <View style={styles.countSlot} accessibilityLiveRegion="polite" accessibilityLabel={text}>
      <Pop event={motion ? text : undefined}>
        <Text style={styles.count}>{text}</Text>
      </Pop>
    </View>
  );
}

const VERDICT_INK: Record<ResultOutcome, { face: string; shine: string; edge: string }> = {
  win: { face: '#FFD75A', shine: '#FFF6CF', edge: '#7A2A0C' },
  lose: { face: '#DCE8FA', shine: '#FFFFFF', edge: '#23385F' },
  draw: { face: '#FFFFFF', shine: '#FFFFFF', edge: '#4A3A78' },
};
/** eight copies around the face make an outline that every platform draws the same way */
const OUTLINE = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1.4],
  [-0.7, -0.7],
  [0.7, -0.7],
  [-0.7, 1],
  [0.7, 1],
] as const;

/** One big outlined character: a dark edge, the face, and a lit upper half. */
function VerdictChar({ char, size, ink }: { char: string; size: number; ink: (typeof VERDICT_INK)['win'] }) {
  const base = { fontFamily: DISPLAY_FONT, fontSize: size, lineHeight: Math.round(size * 1.25) } as const;
  const w = size * 0.075;
  return (
    <View>
      {OUTLINE.map(([x, y], i) => (
        <Text
          key={i}
          allowFontScaling={false}
          style={[base, styles.charLayer, { left: x * w, top: y * w, color: ink.edge }]}
        >
          {char}
        </Text>
      ))}
      <Text allowFontScaling={false} style={[base, { color: ink.face }]}>
        {char}
      </Text>
      <View style={[styles.charLayer, { left: 0, top: 0, height: size * 0.62, overflow: 'hidden' }]}>
        <Text allowFontScaling={false} style={[base, { color: ink.shine }]}>
          {char}
        </Text>
      </View>
    </View>
  );
}

/** The verdict ribbon at the top of a finished 1v1 match. */
export function ResultBanner({ outcome }: { outcome: ResultOutcome }) {
  return <Ribbon text={RESULT_VERDICT[outcome]} outcome={outcome} />;
}

/** Drawn lettering on the ribbon's band, sized by the ribbon. */
export function Ribbon({ text, outcome }: { text: string; outcome: ResultOutcome }) {
  const motion = useArenaMotion();
  const [width, setWidth] = useState(0);
  const chars = Array.from(text);
  const size = Math.round(width * RIBBON.text);
  return (
    <Pop event={motion ? text : undefined} style={styles.resultWrap}>
      <View
        style={styles.result}
        accessible
        accessibilityRole="header"
        accessibilityLabel={text}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      >
        <Image
          source={RESULT_BANNER[outcome]}
          style={StyleSheet.absoluteFill}
          contentFit="contain"
          accessible={false}
        />
        {width > 0 ? (
          <View
            style={[
              styles.verdictRow,
              {
                gap: chars.length > 2 ? 1 : size * 0.22,
                top: width * RIBBON.aspect * RIBBON.centre - size * 0.625,
              },
            ]}
          >
            {chars.map((char, i) => (
              <VerdictChar key={i} char={char} size={size} ink={VERDICT_INK[outcome]} />
            ))}
          </View>
        ) : null}
      </View>
    </Pop>
  );
}
/** where the lettering goes on the ribbon art, as shares of its box */
const RIBBON = { aspect: 270 / 720, centre: 0.55, text: 0.115 };

const edge = {
  textShadowColor: 'rgba(8, 12, 40, 0.75)',
  textShadowRadius: 3,
  textShadowOffset: { width: 0, height: 2 },
} as const;
const styles = StyleSheet.create({
  intro: { flex: 1, overflow: 'hidden', backgroundColor: '#0B1B5E' },
  caption: { position: 'absolute', alignSelf: 'center' },
  plate: {
    position: 'absolute',
    left: 0,
    right: 0,
    justifyContent: 'center',
    paddingLeft: 18,
    paddingRight: 12,
    gap: 2,
  },
  name: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, ...edge },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  level: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 16, lineHeight: 22, ...edge },
  band: {
    position: 'absolute',
    overflow: 'hidden',
    borderTopWidth: 5,
    borderBottomWidth: 5,
    borderColor: GOLD,
    outlineWidth: 2,
    outlineColor: GOLD_LIP,
    transform: [{ rotate: `-${RISE_DEG}deg` }],
  },
  record: { position: 'absolute', left: 14, height: 120, flexDirection: 'row', alignItems: 'center', gap: 8 },
  recordMine: { left: undefined, right: 14, flexDirection: 'row-reverse' },
  rank: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 22, lineHeight: 28, ...edge },
  tally: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 16, lineHeight: 22, ...edge },
  vs: {
    position: 'absolute',
    left: 0,
    right: 0,
    textAlign: 'center',
    color: GOLD,
    fontFamily: DISPLAY_FONT,
    fontSize: 76,
    lineHeight: VS_LINE,
    textShadowColor: '#0B1B5E',
    textShadowRadius: 2,
    textShadowOffset: { width: 0, height: 6 },
  },
  foot: { position: 'absolute', left: 0, right: 0, height: COUNT, justifyContent: 'center' },
  empty: {
    backgroundColor: '#102878',
    backgroundImage: 'linear-gradient(90deg, #0B1B5E 0%, #17348F 55%, #0B1B5E 100%)',
    borderTopWidth: 3,
    borderBottomWidth: 3,
    borderColor: '#5088FB',
  },
  waitTitle: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 26, lineHeight: 32, ...edge },
  waitNote: { color: '#DCE6FF', fontFamily: DISPLAY_FONT, fontSize: 14, lineHeight: 18 },
  seat: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0F2470',
    borderWidth: 7,
    borderColor: '#8FB4FF',
  },
  wave: { borderWidth: 4, borderColor: '#FFE27A' },
  who: { color: '#CFE0FF', fontFamily: DISPLAY_FONT, ...edge },
  queueFoot: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: QUEUE_FOOT,
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  countSlot: { minHeight: 76, alignItems: 'center', justifyContent: 'center' },
  count: { color: GOLD, fontFamily: DISPLAY_FONT, fontSize: 52, lineHeight: 64, fontVariant: ['tabular-nums'] },
  resultWrap: { alignItems: 'center' },
  result: { width: '94%', aspectRatio: 720 / 270, alignSelf: 'center' },
  verdictRow: { position: 'absolute', left: 0, right: 0, flexDirection: 'row', justifyContent: 'center' },
  charLayer: { position: 'absolute' },
});
