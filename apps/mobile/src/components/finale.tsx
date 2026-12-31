/**
 * 決勝時刻 (Owner 2026-12-31): the stage goes dark, the last question is called out across the whole screen, and a win
 * from behind gets a finish of its own. Everything here moves on the native thread, takes no touch and holds no layout,
 * so the question under it is laid out and ready the whole time.
 */
import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Svg, { Defs, LinearGradient, Polygon, RadialGradient, Ellipse, Stop } from 'react-native-svg';
import { RANK_UP_BURST } from '../lib/brand-art';
import { cue, type Cue } from '../lib/feedback';
import { FINALE_MS } from '../lib/finale.logic';
import { DISPLAY_FONT } from '../theme';
import { useGameplayReduceMotion } from './play-feedback';

const PHOENIX = require('../../assets/titles/comeback-phoenix.webp') as number;
const timing = (v: Animated.Value, toValue: number, duration: number, easing = Easing.out(Easing.cubic), delay = 0) =>
  Animated.timing(v, { toValue, duration, delay, easing, useNativeDriver: true, isInteraction: false });

/** House lights down, one spotlight on the question. Goes over the stage picture and under everything else. */
export function FinaleLights({ on }: { on: boolean }) {
  const reduce = useGameplayReduceMotion();
  const { width, height } = useWindowDimensions();
  const glow = useRef(new Animated.Value(0)).current;
  const [mounted, setMounted] = useState(on);
  if (on && !mounted) setMounted(true);
  useEffect(() => {
    if (!mounted) return;
    if (reduce) {
      glow.setValue(on ? 1 : 0);
      return;
    }
    const a = timing(glow, on ? 1 : 0, on ? 420 : 260);
    a.start();
    return () => a.stop();
  }, [glow, mounted, on, reduce]);
  if (!mounted) return null;
  const mid = width / 2;
  const foot = height * 0.62;
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: glow }]}>
      <View style={[StyleSheet.absoluteFill, s.dark]} />
      <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id="finale-beam" x1="0" x2="0" y1="0" y2="1">
            <Stop offset="0" stopColor="#FFD75E" stopOpacity="0.55" />
            <Stop offset="1" stopColor="#FFB52E" stopOpacity="0.1" />
          </LinearGradient>
          <RadialGradient id="finale-pool" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor="#FFC93C" stopOpacity="0.5" />
            <Stop offset="1" stopColor="#FFC93C" stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Polygon
          points={`${mid - 26},0 ${mid + 26},0 ${mid + width * 0.56},${foot} ${mid - width * 0.56},${foot}`}
          fill="url(#finale-beam)"
        />
        <Ellipse cx={mid} cy={foot} rx={width * 0.62} ry={height * 0.12} fill="url(#finale-pool)" />
      </Svg>
    </Animated.View>
  );
}

/** 「最終題」 slammed onto the screen between two sweeping gold bars. Unmount it, or let it finish by itself. */
export function FinaleCall({ title, note, onDone }: { title: string; note?: string | null; onDone?: () => void }) {
  const reduce = useGameplayReduceMotion();
  const { width } = useWindowDimensions();
  const scrim = useRef(new Animated.Value(reduce ? 1 : 0)).current;
  const bars = useRef(new Animated.Value(reduce ? 1 : 0)).current;
  const word = useRef(new Animated.Value(reduce ? 1 : 0)).current;
  const flash = useRef(new Animated.Value(0)).current;
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    cue('final_question');
    const end = setTimeout(() => done.current?.(), FINALE_MS);
    if (reduce) return () => clearTimeout(end);
    const a = Animated.parallel([
      Animated.sequence([timing(scrim, 1, 110), timing(scrim, 0, 170, Easing.in(Easing.quad), FINALE_MS - 290)]),
      Animated.sequence([timing(bars, 1, 200), timing(bars, 2, 190, Easing.in(Easing.cubic), FINALE_MS - 400)]),
      Animated.sequence([
        timing(word, 1, 190, Easing.in(Easing.cubic), 60),
        timing(word, 1.06, FINALE_MS - 440, Easing.linear),
        timing(word, 2, 170, Easing.in(Easing.quad)),
      ]),
      Animated.sequence([timing(flash, 1, 40, Easing.linear, 230), timing(flash, 0, 260)]),
    ]);
    a.start();
    return () => {
      clearTimeout(end);
      a.stop();
    };
  }, [bars, flash, reduce, scrim, word]);
  const bar = (from: number) => ({
    transform: [
      {
        translateX: bars.interpolate({
          inputRange: [0, 1, 2],
          outputRange: [from * (width + 80), 0, -from * (width + 80)],
        }),
      },
      { skewX: '-14deg' as const },
    ],
  });
  return (
    <View
      style={s.over}
      pointerEvents="none"
      accessible
      accessibilityLiveRegion="assertive"
      accessibilityLabel={[title, note].filter(Boolean).join('，')}
    >
      <Animated.View style={[StyleSheet.absoluteFill, s.scrim, { opacity: scrim }]} />
      <View style={s.band}>
        <Animated.View style={[s.panel, bar(-1)]} />
        <Animated.View style={[s.edge, { top: 0 }, bar(1)]} />
        <Animated.View style={[s.edge, { bottom: 0 }, bar(1)]} />
        <Animated.View
          style={{
            alignItems: 'center',
            opacity: word.interpolate({ inputRange: [0, 0.35, 1, 1.06, 2], outputRange: [0, 1, 1, 1, 0] }),
            transform: [{ scale: word.interpolate({ inputRange: [0, 1, 1.06, 2], outputRange: [2.6, 1, 1.04, 1.5] }) }],
          }}
        >
          <Text allowFontScaling={false} numberOfLines={1} style={s.title}>
            {title}
          </Text>
          {note ? (
            <Text allowFontScaling={false} numberOfLines={1} style={s.note}>
              {note}
            </Text>
          ) : null}
        </Animated.View>
      </View>
      <Animated.View style={[StyleSheet.absoluteFill, s.flash, { opacity: Animated.multiply(flash, 0.38) }]} />
    </View>
  );
}

/** The big finish: 「逆轉勝！」 with the phoenix for a win from behind, plain gold for a solo clean sheet. */
export function FinaleFinish({
  title,
  comeback = false,
  delayMs = 0,
  sound = 'comeback',
}: {
  title: string;
  comeback?: boolean;
  delayMs?: number;
  sound?: Cue;
}) {
  const reduce = useGameplayReduceMotion();
  const { width } = useWindowDimensions();
  const [shown, setShown] = useState(false);
  const [over, setOver] = useState(false);
  const enter = useRef(new Animated.Value(0)).current;
  const turn = useRef(new Animated.Value(0)).current;
  const leave = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const start = setTimeout(() => {
      setShown(true);
      cue(sound);
    }, delayMs);
    return () => clearTimeout(start);
  }, [delayMs, sound]);
  useEffect(() => {
    if (!shown) return;
    const end = setTimeout(() => setOver(true), 1900);
    if (reduce) {
      enter.setValue(1);
      return () => clearTimeout(end);
    }
    const a = Animated.parallel([
      Animated.spring(enter, { toValue: 1, friction: 5, tension: 110, useNativeDriver: true, isInteraction: false }),
      timing(turn, 1, 1900, Easing.linear),
      timing(leave, 0, 240, Easing.in(Easing.quad), 1640),
    ]);
    a.start();
    return () => {
      clearTimeout(end);
      a.stop();
    };
  }, [enter, leave, reduce, shown, turn]);
  if (!shown || over) return null;
  const size = Math.min(width * 1.25, 560);
  return (
    <Animated.View
      style={[s.over, { opacity: leave }]}
      pointerEvents="none"
      accessible
      accessibilityLiveRegion="assertive"
      accessibilityLabel={title}
    >
      <View style={[StyleSheet.absoluteFill, s.scrim]} />
      <Animated.View
        style={{
          position: 'absolute',
          transform: [
            { rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '40deg'] }) },
            { scale: enter.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }) },
          ],
        }}
      >
        <Image source={RANK_UP_BURST} style={{ width: size, height: size }} contentFit="contain" accessible={false} />
      </Animated.View>
      <Animated.View
        style={{
          alignItems: 'center',
          transform: [{ scale: enter.interpolate({ inputRange: [0, 1], outputRange: [2.2, 1] }) }],
        }}
      >
        {comeback ? (
          <Image source={PHOENIX} style={{ width: 190, height: 190 }} contentFit="contain" accessible={false} />
        ) : null}
        <Text allowFontScaling={false} numberOfLines={1} style={[s.title, s.win]}>
          {title}
        </Text>
      </Animated.View>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  over: {
    ...StyleSheet.absoluteFill,
    zIndex: 60,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  dark: { backgroundColor: 'rgba(3, 7, 30, 0.72)' },
  scrim: { backgroundColor: 'rgba(3, 7, 30, 0.8)' },
  flash: { backgroundColor: '#FFF3C4' },
  band: { width: '100%', height: 168, alignItems: 'center', justifyContent: 'center' },
  panel: { position: 'absolute', top: 6, bottom: 6, left: -60, right: -60, backgroundColor: '#A3172E' },
  edge: { position: 'absolute', height: 9, left: -60, right: -60, backgroundColor: '#FFC62E' },
  title: {
    fontFamily: DISPLAY_FONT,
    color: '#FFFFFF',
    fontSize: 76,
    lineHeight: 96,
    textShadowColor: '#4A0712',
    textShadowOffset: { width: 0, height: 5 },
    textShadowRadius: 1,
  },
  win: { color: '#FFE27A', fontSize: 68, lineHeight: 88, textShadowColor: '#6B1D00' },
  note: { fontFamily: DISPLAY_FONT, color: '#FFE27A', fontSize: 24, lineHeight: 32, marginTop: -6 },
});
