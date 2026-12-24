/**
 * 1v1 battle stage pieces (art inventory 06 and 12-B): the VS screen shown during the server's pre-match hold and the
 * result ribbon on the review. Presentation only.
 */
import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { serverClock } from '../lib/api';
import { CLASH_TALL, RESULT_BANNER } from '../lib/battle-art';
import { RESULT_VERDICT, type ResultOutcome } from '../lib/battle-stage.logic';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { cue } from '../lib/feedback';
import { rankName } from '../lib/ranked-result.logic';
import { nameFont } from '../lib/stage-fit.logic';
import { DISPLAY_FONT } from '../theme';
import { useArenaMotion } from './ArenaMotion';
import { LeanTag } from './block';
import { useEquippedScene } from './cosmetic-scenes';
import { GOLD, Pop } from './play-feedback';
import { PlateFill } from './cosmetics';
import { bestRank, PlayerFace, TitleChip, usePlayer } from './player-card';
import { RankPlaceBadge } from './rating-change';

export interface IntroPlayer {
  userId: string;
  nickname: string;
  outfit?: EquipmentArt;
}

/**
 * The VS screen: the rival slides in from the right, I from the left, and VS slams between them. Each card
 * shows what the player chose to be seen with (nameplate, title), their level, rank and season record. It fills the
 * server's hold before question 1 (5 s in ranked), so it never takes answer time; `startsAt` drives the count.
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
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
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
      Animated.spring(enter, { toValue: 1, friction: 7, tension: 55, useNativeDriver: true }),
      Animated.spring(slam, { toValue: 1, friction: 4, tension: 160, useNativeDriver: true }),
    ]);
    a.start();
    return () => a.stop();
  }, [enter, motion, slam]);
  const from = (dir: 1 | -1) => ({
    transform: [{ translateX: enter.interpolate({ inputRange: [0, 1], outputRange: [dir * width, 0] }) }],
  });
  return (
    <View style={styles.intro} accessibilityLabel={`${me.nickname} 對 ${rival.nickname}`}>
      <Image source={CLASH_TALL} style={StyleSheet.absoluteFill} contentFit="fill" transition={0} accessible={false} />
      <View style={[styles.caption, { marginTop: insets.top + 12 }]}>
        <LeanTag text={caption} size={20} style={{ alignSelf: 'center' }} />
      </View>
      {/* the line still stands right of the middle up here, so both cards do too and neither touches it */}
      <View style={[styles.halves, { paddingLeft: width * 0.09, paddingRight: 10, gap: width * 0.028 + 20 }]}>
        <Animated.View style={[styles.half, from(-1)]}>
          <Fighter player={me} face={!banner} />
        </Animated.View>
        <Animated.View style={[styles.half, from(1)]}>
          <Fighter player={rival} face={!banner} mirror />
        </Animated.View>
      </View>
      <Animated.View
        style={{
          opacity: slam,
          transform: [{ scale: slam.interpolate({ inputRange: [0, 1], outputRange: [banner ? 1.3 : 3, 1] }) }],
        }}
      >
        {banner ? (
          <VersusStrip uri={banner} width={width} left={me.outfit} right={rival.outfit} />
        ) : (
          <Text allowFontScaling={false} style={styles.vs}>
            VS
          </Text>
        )}
      </Animated.View>
      <View style={[styles.halves, styles.ranks]}>
        <Record player={me} mode={mode} />
        <Record player={rival} mode={mode} />
      </View>
      <View style={[styles.foot, { paddingBottom: insets.bottom + 8 }]}>
        <IntroCount end={end} motion={motion} />
      </View>
    </View>
  );
}

/** A VS banner across the page (2.5:1): both players stand in the two rings that every banner leaves free. */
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

/** One half of the page: who they are, large. With a banner their picture stands on the banner instead. */
function Fighter({ player, face, mirror }: { player: IntroPlayer; face: boolean; mirror?: boolean }) {
  const card = usePlayer(player.userId).data;
  return (
    <View style={styles.fighter}>
      {face ? <PlayerFace outfit={player.outfit} size={124} /> : null}
      <View style={styles.who}>
        <PlateFill outfit={player.outfit} height={86} shade={0.3} mirror={mirror} />
        <Text allowFontScaling={false} style={[styles.name, nameFont(player.nickname, 25)]} numberOfLines={2}>
          {player.nickname}
        </Text>
        <TitleChip outfit={player.outfit} align="center" />
        {card ? <Text style={styles.level}>等級 {card.level}</Text> : null}
      </View>
    </View>
  );
}

/** This season's rank and record under each half. */
function Record({ player, mode }: { player: IntroPlayer; mode?: string }) {
  const card = usePlayer(player.userId).data;
  const rank = bestRank(card, mode);
  return (
    <View style={styles.rank}>
      {rank ? <RankPlaceBadge tier={rank.tier} division={rank.division} size={96} /> : null}
      <Text style={styles.record}>
        {rank
          ? `${rankName(rank.tier, rank.division)}　${rank.rating} 分\n${rank.wins} 勝 ${rank.losses} 敗`
          : card
            ? '本季首戰'
            : ' '}
      </Text>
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
  caption: { alignItems: 'center' },
  halves: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  half: { flex: 1 },
  fighter: { alignItems: 'center', gap: 12 },
  ranks: { alignItems: 'flex-start', paddingTop: 10 },
  who: {
    alignSelf: 'stretch',
    minHeight: 86,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 6,
    borderRadius: 8,
    overflow: 'hidden',
    paddingHorizontal: 6,
  },
  name: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 25, lineHeight: 32, textAlign: 'center', ...edge },
  level: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 16, lineHeight: 22, ...edge },
  rank: { flex: 1, alignItems: 'center', gap: 4 },
  vs: {
    textAlign: 'center',
    color: '#FFFFFF',
    fontFamily: DISPLAY_FONT,
    fontSize: 96,
    lineHeight: 116,
    textShadowColor: '#0B1B5E',
    textShadowRadius: 2,
    textShadowOffset: { width: 0, height: 6 },
  },
  record: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 16, lineHeight: 22, textAlign: 'center', ...edge },
  foot: { backgroundColor: '#0B1B5E', borderTopWidth: 5, borderTopColor: '#7F4905' },
  countSlot: { minHeight: 76, alignItems: 'center', justifyContent: 'center' },
  count: { color: GOLD, fontFamily: DISPLAY_FONT, fontSize: 52, lineHeight: 64, fontVariant: ['tabular-nums'] },
  resultWrap: { alignItems: 'center' },
  result: { width: '94%', aspectRatio: 720 / 270, alignSelf: 'center' },
  verdictRow: { position: 'absolute', left: 0, right: 0, flexDirection: 'row', justifyContent: 'center' },
  charLayer: { position: 'absolute' },
});
