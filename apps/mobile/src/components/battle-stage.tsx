/**
 * 1v1 battle stage pieces (art inventory 06 and 12-B): the VS screen shown during the server's pre-match hold and the
 * result ribbon on the review. Presentation only.
 */
import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { serverClock } from '../lib/api';
import { RESULT_BANNER, VS_STAGE } from '../lib/battle-art';
import { RESULT_VERDICT, type ResultOutcome } from '../lib/battle-stage.logic';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { cue } from '../lib/feedback';
import { rankName } from '../lib/ranked-result.logic';
import { DISPLAY_FONT, font } from '../theme';
import { useArenaMotion } from './ArenaMotion';
import { useEquippedScene } from './cosmetic-scenes';
import { GOLD, Pop } from './play-feedback';
import { bestRank, PlayerBanner, usePlayer } from './player-card';
import { RankPlaceBadge } from './rating-change';

export interface IntroPlayer {
  userId: string;
  nickname: string;
  outfit?: EquipmentArt;
}

/**
 * The VS screen: the rival's card drops in from the right, mine from the left, and VS slams between them. Each card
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
      <Text style={styles.caption}>{caption}</Text>
      <Animated.View style={from(1)}>
        <Fighter player={rival} side="blue" mode={mode} />
      </Animated.View>
      <View style={styles.clash}>
        <Image
          source={banner ? { uri: banner, cacheKey: banner } : VS_STAGE}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          cachePolicy="memory-disk"
          accessible={false}
        />
        <Animated.Text
          style={[
            styles.vs,
            {
              opacity: slam,
              transform: [
                { scale: slam.interpolate({ inputRange: [0, 1], outputRange: [3, 1] }) },
                { rotate: '-8deg' },
              ],
            },
          ]}
        >
          VS
        </Animated.Text>
      </View>
      <Animated.View style={from(-1)}>
        <Fighter player={me} side="red" mode={mode} />
      </Animated.View>
      <IntroCount end={end} motion={motion} />
    </View>
  );
}

function Fighter({ player, side, mode }: { player: IntroPlayer; side: 'red' | 'blue'; mode?: string }) {
  const card = usePlayer(player.userId).data;
  const rank = bestRank(card, mode);
  return (
    <View style={{ gap: 6 }}>
      <PlayerBanner
        nickname={player.nickname}
        outfit={player.outfit}
        level={card?.level}
        side={side}
        style={{ minHeight: 100 }}
        right={rank ? <RankPlaceBadge tier={rank.tier} division={rank.division} size={74} /> : null}
      />
      <Text style={styles.record}>
        {rank
          ? `${rankName(rank.tier, rank.division)}　${rank.rating} 分　${rank.wins} 勝 ${rank.losses} 敗`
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

const styles = StyleSheet.create({
  intro: { flex: 1, justifyContent: 'center', gap: 10, paddingVertical: 8 },
  caption: {
    color: GOLD,
    fontFamily: DISPLAY_FONT,
    fontSize: font.title,
    alignSelf: 'center',
    backgroundColor: '#0C1422CC',
    paddingHorizontal: 18,
    paddingVertical: 5,
    borderRadius: 14,
    overflow: 'hidden',
  },
  clash: { height: 128, marginHorizontal: -16, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  vs: {
    color: '#FFFFFF',
    fontFamily: DISPLAY_FONT,
    fontSize: 84,
    lineHeight: 100,
    textShadowColor: '#D93A25',
    textShadowRadius: 18,
    textShadowOffset: { width: 0, height: 4 },
  },
  record: { color: '#E8ECF5', fontFamily: DISPLAY_FONT, fontSize: font.body, textAlign: 'center' },
  countSlot: { minHeight: 82, alignItems: 'center', justifyContent: 'center' },
  count: { color: GOLD, fontFamily: DISPLAY_FONT, fontSize: 60, fontVariant: ['tabular-nums'] },
  resultWrap: { alignItems: 'center' },
  result: { width: '94%', aspectRatio: 720 / 270, alignSelf: 'center' },
  verdictRow: { position: 'absolute', left: 0, right: 0, flexDirection: 'row', justifyContent: 'center' },
  charLayer: { position: 'absolute' },
});
