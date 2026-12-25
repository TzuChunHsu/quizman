/** The pieces of the home page (docs/DESIGN_SYSTEM.md §Home): the slanted band with the corgi, and the three posters. */
import { Image } from 'expo-image';
import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import type { ModeEntry } from '../lib/home.logic';
import { tapFeedback } from '../lib/tap';
import { DISPLAY_FONT } from '../theme';
import { LeanFace } from './block';
import { useGameplayReduceMotion } from './play-feedback';

const BAND = require('../../assets/block/home-band.webp') as number;
// the corgi in two pictures that lie exactly on each other, paws up and paws down, and the flash behind the buzzer
const CORGI_READY = require('../../assets/block/home-corgi-ready.webp') as number;
const CORGI_HIT = require('../../assets/block/home-corgi-buzzer.webp') as number;
const FLASH = require('../../assets/block/home-buzzer-burst.webp') as number;
/** The corgi hits the buzzer when the lobby opens, and again every few seconds. */
const HIT_EVERY_MS = 5200;
const MARK = require('../../assets/stage/wordmark-light.webp') as number;
const KEY_DEPTH = 4;
const POSTER = {
  topics: require('../../assets/block/mode-topics.webp') as number,
  ranked: require('../../assets/block/mode-ranked.webp') as number,
  room: require('../../assets/block/mode-room.webp') as number,
} satisfies Record<ModeEntry['key'], number>;

/** Paper in the air over the band: where each piece starts (share of the width and height), its size, turn and colour. */
const PAPER = [
  [0.07, 0.2, 7, 24, '#FFD84D'],
  [0.2, 0.72, 6, -30, '#FFFFFF'],
  [0.33, 0.13, 8, 60, '#FF9A6B'],
  [0.45, 0.8, 6, 12, '#7FC0FF'],
  [0.56, 0.1, 6, -18, '#FFE9A0'],
  [0.88, 0.16, 8, 40, '#FFD84D'],
  [0.95, 0.44, 6, -50, '#FFFFFF'],
  [0.12, 0.85, 8, 75, '#FFD84D'],
] as const;

/** Decoration that moves only while the page is looked at; without motion the paper lies still. */
function Paper({ live }: { live: boolean }) {
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!live) return;
    const drift = Animated.loop(
      Animated.sequence(
        [1, 0].map((toValue) =>
          Animated.timing(t, {
            toValue,
            duration: 3200,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: true,
            isInteraction: false,
          }),
        ),
      ),
    );
    drift.start();
    return () => drift.stop();
  }, [live, t]);
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" accessible={false}>
      {PAPER.map(([x, y, size, turn, colour], i) => (
        <Animated.View
          key={x}
          style={{
            position: 'absolute',
            left: `${x * 100}%`,
            top: `${y * 100}%`,
            width: size,
            height: size * (i % 2 ? 1 : 1.7),
            backgroundColor: colour,
            transform: [
              { translateY: t.interpolate({ inputRange: [0, 1], outputRange: [0, i % 2 ? 14 : -12] }) },
              { rotate: t.interpolate({ inputRange: [0, 1], outputRange: [`${turn}deg`, `${turn + 70}deg`] }) },
            ],
          }}
        />
      ))}
    </View>
  );
}

/** The main key: as wide as the page and low, so it reads as a sign on the stage; a light runs over it now and then. */
function StartKey({
  live,
  hint,
  onTouch,
  onPress,
}: {
  live: boolean;
  hint: string;
  onTouch: () => void;
  onPress: () => void;
}) {
  const { width } = useWindowDimensions();
  const light = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!live) return;
    light.setValue(0);
    const run = Animated.loop(
      Animated.timing(light, {
        toValue: 1,
        delay: 2600,
        duration: 900,
        easing: Easing.inOut(Easing.quad),
        useNativeDriver: true,
        isInteraction: false,
      }),
    );
    run.start();
    return () => run.stop();
  }, [live, light]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="讓我考考你"
      accessibilityHint={hint}
      onPressIn={() => {
        tapFeedback();
        onTouch();
      }}
      onPress={onPress}
      style={s.start}
    >
      {({ pressed }) => (
        <>
          <LeanFace tone="gold" depth={KEY_DEPTH} round={8} pressed={pressed} />
          <View style={s.startLight} pointerEvents="none">
            <Animated.View
              style={[
                s.lightBar,
                { transform: [{ translateX: light.interpolate({ inputRange: [0, 1], outputRange: [-90, width] }) }] },
              ]}
            />
          </View>
          <Text
            allowFontScaling={false}
            numberOfLines={1}
            style={[s.startText, pressed && { transform: [{ translateY: KEY_DEPTH - 2 }] }]}
          >
            讓我考考你
          </Text>
        </>
      )}
    </Pressable>
  );
}

/** Paws up, then down on the buzzer with a flash behind it. Without motion the paws rest on the buzzer. */
function BuzzerCorgi({ hit }: { hit: Animated.Value }) {
  // 0 waiting · 0 to 1 the paws are down and the flash opens · 1 to 2 the paws come up again
  const down = hit.interpolate({ inputRange: [0, 0.02, 1.4, 1.42], outputRange: [0, 1, 1, 0], extrapolate: 'clamp' });
  const up = hit.interpolate({ inputRange: [0, 0.02, 1.4, 1.42], outputRange: [1, 0, 0, 1], extrapolate: 'clamp' });
  return (
    <>
      <Animated.View
        style={[
          s.flash,
          {
            opacity: hit.interpolate({
              inputRange: [0, 0.02, 0.5, 1],
              outputRange: [0, 1, 1, 0],
              extrapolate: 'clamp',
            }),
            transform: [
              {
                scale: hit.interpolate({ inputRange: [0, 0.35, 1], outputRange: [0.5, 1, 1.12], extrapolate: 'clamp' }),
              },
            ],
          },
        ]}
      >
        <Image source={FLASH} style={StyleSheet.absoluteFill} contentFit="contain" transition={0} accessible={false} />
      </Animated.View>
      {(
        [
          [CORGI_READY, up],
          [CORGI_HIT, down],
        ] as const
      ).map(([source, opacity]) => (
        <Animated.View key={source} style={[StyleSheet.absoluteFill, { opacity }]}>
          <Image
            source={source}
            style={StyleSheet.absoluteFill}
            contentFit="contain"
            transition={0}
            accessible={false}
          />
        </Animated.View>
      ))}
    </>
  );
}

/** The one thing this page is for: the name of the game, the corgi on its buzzer and the key that starts a classic run. */
export function HomeBand({ cost, costLabel, onStart }: { cost: number; costLabel: string; onStart: () => void }) {
  const reduce = useGameplayReduceMotion();
  const live = useIsFocused() && !reduce;
  // a short phone keeps the three doors under the key on the first page
  const low = useWindowDimensions().height < 700;
  const land = useRef(new Animated.Value(reduce ? 1 : 0)).current;
  const hit = useRef(new Animated.Value(reduce ? 1 : 0)).current;
  const strike = useCallback(() => {
    if (reduce) return;
    hit.setValue(0);
    Animated.timing(hit, {
      toValue: 2,
      duration: 1000,
      easing: Easing.linear,
      useNativeDriver: true,
      isInteraction: false,
    }).start();
  }, [hit, reduce]);
  useEffect(() => {
    if (reduce) hit.setValue(1);
    if (!live) return;
    const first = setTimeout(strike, 520);
    const again = setInterval(strike, HIT_EVERY_MS);
    return () => {
      clearTimeout(first);
      clearInterval(again);
    };
  }, [hit, live, reduce, strike]);
  useEffect(() => {
    if (reduce) {
      land.setValue(1);
      return;
    }
    // once, when the lobby opens: the name lands like a stamp and the corgi hits the buzzer
    const a = Animated.spring(land, {
      toValue: 1,
      delay: 120,
      friction: 6,
      tension: 90,
      useNativeDriver: true,
      isInteraction: false,
    });
    a.start();
    return () => a.stop();
  }, [land, reduce]);
  return (
    <View>
      <View style={[s.band, low && s.bandLow]}>
        <Image source={BAND} style={StyleSheet.absoluteFill} contentFit="fill" transition={0} accessible={false} />
        <Paper live={live} />
        <Animated.View
          style={[
            s.corgi,
            low && s.corgiLow,
            { transform: [{ translateY: land.interpolate({ inputRange: [0, 1], outputRange: [-22, 0] }) }] },
          ]}
        >
          <BuzzerCorgi hit={hit} />
        </Animated.View>
        <Animated.View
          style={[
            s.mark,
            low && s.markLow,
            {
              opacity: land.interpolate({ inputRange: [0, 0.3], outputRange: [0, 1], extrapolate: 'clamp' }),
              transform: [
                { rotate: '-16deg' },
                { scale: land.interpolate({ inputRange: [0, 1], outputRange: [1.5, 1] }) },
              ],
            },
          ]}
        >
          <Image
            source={MARK}
            style={StyleSheet.absoluteFill}
            contentFit="contain"
            transition={0}
            accessibilityLabel="考考你"
          />
        </Animated.View>
      </View>
      <StartKey live={live} hint={`開始經典闖關，${costLabel} ${cost}`} onTouch={strike} onPress={onStart} />
    </View>
  );
}

/** One way to play, as a leaning poster. Its name stands on the poster's own colour band. */
export function ModePoster({ entry, note, onPress }: { entry: ModeEntry; note: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${entry.title}，${note}`}
      onPressIn={tapFeedback}
      onPress={onPress}
      style={({ pressed }) => [s.poster, pressed && { transform: [{ translateY: 4 }] }]}
    >
      <Image source={POSTER[entry.key]} style={s.posterArt} contentFit="fill" transition={0} accessible={false} />
      <Text allowFontScaling={false} numberOfLines={1} style={s.posterName}>
        {entry.title}
      </Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  band: { width: '100%', aspectRatio: 390 / 276 },
  corgi: { position: 'absolute', right: '-3%', top: '-7%', width: '62%', aspectRatio: 1 },
  // centred on the red dome, which stands at 76 % and 73 % of the picture
  flash: { position: 'absolute', left: '34%', top: '31%', width: '84%', height: '84%' },
  bandLow: { aspectRatio: 390 / 238 },
  corgiLow: { width: '54%', top: '-8%', right: '-1%' },
  markLow: { top: '25%', left: '-7%', width: '72%' },
  // the picture has a wide empty margin, so its box is larger than the letters
  mark: { position: 'absolute', left: '-9%', top: '29%', width: '77%', aspectRatio: 3 },
  start: {
    height: 64 + KEY_DEPTH,
    marginHorizontal: 24,
    marginTop: -30,
    justifyContent: 'center',
    paddingBottom: KEY_DEPTH,
  },
  startLight: {
    position: 'absolute',
    // the face of the key stands 4 in from its box
    left: 4,
    right: 4,
    top: 3,
    bottom: KEY_DEPTH,
    borderRadius: 8,
    overflow: 'hidden',
    transform: [{ skewX: '-9deg' }],
  },
  lightBar: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: 54,
    backgroundImage: 'linear-gradient(90deg, rgba(255,255,255,0), rgba(255,255,255,0.55), rgba(255,255,255,0))',
  },
  startText: { color: '#4A2300', fontFamily: DISPLAY_FONT, fontSize: 33, lineHeight: 44, textAlign: 'center' },
  // the picture is wider than its place in the row, because it leans over its neighbours
  poster: { flex: 1, aspectRatio: 104 / 185 },
  posterArt: { position: 'absolute', top: 0, bottom: 0, left: '-14.4%', width: '128.8%' },
  posterName: {
    position: 'absolute',
    left: '-10%',
    right: '2%',
    bottom: '10.5%',
    textAlign: 'center',
    color: '#FFFFFF',
    fontFamily: DISPLAY_FONT,
    fontSize: 20,
    lineHeight: 26,
  },
});
