/** The pieces of the home page (docs/DESIGN_SYSTEM.md §Home): the name, the corgi before its wall of topics, three posters. */
import { Image } from 'expo-image';
import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import type { ModeEntry } from '../lib/home.logic';
import { tapFeedback } from '../lib/tap';
import { DISPLAY_FONT } from '../theme';
import { useGameplayReduceMotion } from './play-feedback';

const BAND = require('../../assets/block/home-band.webp') as number;
// the corgi in two pictures that lie exactly on each other, paws up and paws down, and the flash behind the buzzer
const CORGI_READY = require('../../assets/block/home-corgi-ready.webp') as number;
const CORGI_HIT = require('../../assets/block/home-corgi-buzzer.webp') as number;
const FLASH = require('../../assets/block/home-buzzer-burst.webp') as number;
/** The corgi hits the buzzer when the lobby opens, and again every few seconds. */
const HIT_EVERY_MS = 5200;
const MARK = require('../../assets/stage/wordmark-light.webp') as number;
const POSTER = {
  topics: require('../../assets/block/mode-topics.webp') as number,
  ranked: require('../../assets/block/mode-ranked.webp') as number,
  room: require('../../assets/block/mode-room.webp') as number,
} satisfies Record<ModeEntry['key'], number>;

/** Rings that leave the buzzer one after the other: this is the thing to press. Without motion one ring stands still. */
function Rings({ live }: { live: boolean }) {
  const t = useRef(new Animated.Value(0.35)).current;
  useEffect(() => {
    if (!live) return;
    t.setValue(0);
    const run = Animated.loop(
      Animated.timing(t, {
        toValue: 1,
        duration: 2400,
        easing: Easing.linear,
        useNativeDriver: true,
        isInteraction: false,
      }),
    );
    run.start();
    return () => run.stop();
  }, [live, t]);
  // the second ring is half a turn behind the first
  const second = Animated.modulo(Animated.add(t, 0.5), 1);
  return (
    <>
      {([t, second] as Pick<Animated.Value, 'interpolate'>[]).map((at, i) => (
        <Animated.View
          key={i}
          style={[
            s.ring,
            {
              opacity: at.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 0.9, 0] }),
              // the buzzer is seen from above, so its rings are flat
              transform: [{ scaleY: 0.62 }, { scale: at.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1.5] }) }],
            },
          ]}
        />
      ))}
    </>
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

/**
 * The name of the game over the corgi and its wall of topics. The whole piece starts a classic run: there is no key, the
 * buzzer is the key. `hint` says so to a player who has not played much.
 */
export function HomeBand({
  cost,
  costLabel,
  hint,
  onStart,
}: {
  cost: number;
  costLabel: string;
  hint: boolean;
  onStart: () => void;
}) {
  const reduce = useGameplayReduceMotion();
  const live = useIsFocused() && !reduce;
  // a short phone keeps the three doors on the first page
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
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="讓我考考你"
      accessibilityHint={`開始經典闖關，${costLabel} ${cost}`}
      onPressIn={() => {
        tapFeedback();
        strike();
      }}
      onPress={onStart}
      style={[s.block, low && s.blockLow]}
    >
      <Animated.View
        style={[
          s.mark,
          low && s.markLow,
          {
            opacity: land.interpolate({ inputRange: [0, 0.3], outputRange: [0, 1], extrapolate: 'clamp' }),
            transform: [
              { rotate: '-3deg' },
              { scale: land.interpolate({ inputRange: [0, 1], outputRange: [1.4, 1] }) },
            ],
          },
        ]}
      >
        <Image source={MARK} style={StyleSheet.absoluteFill} contentFit="contain" transition={0} accessible={false} />
      </Animated.View>
      <Image source={BAND} style={[s.band, low && s.bandLow]} contentFit="fill" transition={0} accessible={false} />
      <Animated.View
        style={[
          s.corgi,
          low && s.corgiLow,
          { transform: [{ translateY: land.interpolate({ inputRange: [0, 1], outputRange: [-22, 0] }) }] },
        ]}
      >
        <Rings live={live} />
        <BuzzerCorgi hit={hit} />
      </Animated.View>
      {hint ? (
        <Text allowFontScaling={false} style={[s.hint, low && s.hintLow]}>
          拍下搶答鈕開始
        </Text>
      ) : null}
    </Pressable>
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
  // 390 x 358 pt on the usual phone; every piece keeps its place in shares of it
  block: { width: '100%', aspectRatio: 390 / 358 },
  // the picture has a wide empty margin, so its box is larger than the letters
  mark: { position: 'absolute', left: '8.7%', top: '-2.6%', width: '82.6%', aspectRatio: 3 },
  band: { position: 'absolute', left: 0, width: '100%', bottom: '6%', aspectRatio: 390 / 226 },
  corgi: { position: 'absolute', left: '15%', width: '70%', bottom: '1.6%', aspectRatio: 1 },
  blockLow: { aspectRatio: 390 / 296 },
  markLow: { left: '20%', top: '-1%', width: '60%' },
  bandLow: { bottom: '3%' },
  corgiLow: { left: '19%', width: '58%', bottom: '0%' },
  // both are centred on the red dome, which stands at 76 % and 73 % of the picture
  flash: { position: 'absolute', left: '34%', top: '31%', width: '84%', height: '84%' },
  ring: {
    position: 'absolute',
    left: '59%',
    top: '56%',
    width: '34%',
    aspectRatio: 1,
    borderRadius: 999,
    borderWidth: 3,
    borderColor: '#FFD65A',
  },
  hint: {
    position: 'absolute',
    left: 24,
    bottom: 0,
    color: '#FFFFFF',
    fontFamily: DISPLAY_FONT,
    fontSize: 17,
    lineHeight: 22,
    textShadowColor: 'rgba(4, 10, 50, 0.95)',
    textShadowRadius: 4,
    textShadowOffset: { width: 0, height: 1 },
  },
  // no room under the wall on a short phone: two lines beside the buzzer
  hintLow: { left: '77%', width: '22%', bottom: '12%', fontSize: 15, lineHeight: 20 },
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
