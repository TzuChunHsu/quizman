/** The pieces of the home page (docs/DESIGN_SYSTEM.md §Home): the name, the corgi before its wall of topics, three posters. */
import { Image } from 'expo-image';
import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { bandShape, type ModeEntry } from '../lib/home.logic';
import { tapFeedback } from '../lib/tap';
import { DISPLAY_FONT } from '../theme';
import { useGameplayReduceMotion } from './play-feedback';

const BAND = require('../../assets/block/home-band.webp') as number;
// One forward-facing corgi and the flash behind its buzzer.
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

/** Keep the forward-facing pose; a small rebound and the flash sell the strike. */
function BuzzerCorgi({ hit }: { hit: Animated.Value }) {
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
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          {
            transform: [
              {
                scale: hit.interpolate({
                  inputRange: [0, 0.18, 0.6, 1, 2],
                  outputRange: [1, 0.97, 1.015, 1, 1],
                  extrapolate: 'clamp',
                }),
              },
            ],
          },
        ]}
      >
        <Image
          source={CORGI_HIT}
          style={StyleSheet.absoluteFill}
          contentFit="contain"
          transition={0}
          accessible={false}
        />
      </Animated.View>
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
  width,
  height,
  onStart,
}: {
  /** the room the page has for it; the pieces move closer together as it gets lower */
  width: number;
  height: number;
  cost: number;
  costLabel: string;
  hint: boolean;
  onStart: () => void;
}) {
  const reduce = useGameplayReduceMotion();
  const live = useIsFocused() && !reduce;
  const at = bandShape(width, height);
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
      style={{ width, height }}
    >
      <Animated.View
        style={[
          s.piece,
          at.mark,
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
      <Image source={BAND} style={[s.piece, at.band]} contentFit="fill" transition={0} accessible={false} />
      <Animated.View
        style={[
          s.piece,
          at.corgi,
          { transform: [{ translateY: land.interpolate({ inputRange: [0, 1], outputRange: [-22, 0] }) }] },
        ]}
      >
        <Rings live={live} />
        <BuzzerCorgi hit={hit} />
      </Animated.View>
      {hint ? (
        <View style={[s.hint, at.low && s.hintLow]} pointerEvents="none">
          <Text allowFontScaling={false} numberOfLines={2} style={[s.hintText, at.low && s.hintTextLow]}>
            <Text style={s.hintMode}>開始經典闖關</Text>
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/** One way to play, as a leaning poster. Its name stands on the poster's own colour band. */
export function ModePoster({
  entry,
  note,
  width,
  onPress,
}: {
  entry: ModeEntry;
  note: string;
  width: number;
  onPress: () => void;
}) {
  const size: ViewStyle = { width };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${entry.title}，${note}`}
      onPressIn={tapFeedback}
      onPress={onPress}
      style={({ pressed }) => [s.poster, size, pressed && { transform: [{ translateY: 4 }] }]}
    >
      <Image source={POSTER[entry.key]} style={s.posterArt} contentFit="fill" transition={0} accessible={false} />
      <Text
        allowFontScaling={false}
        numberOfLines={1}
        style={[s.posterName, width < 104 && { fontSize: width * 0.19, lineHeight: width * 0.25 }]}
      >
        {entry.title}
      </Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  piece: { position: 'absolute' },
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
  // a dark band under the wall: the line has to be read before the pictures around it
  hint: {
    alignSelf: 'center',
    position: 'absolute',
    bottom: -14,
    paddingHorizontal: 18,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: '#FFD24A',
    backgroundColor: 'rgba(8, 18, 74, 0.94)',
  },
  hintLow: { bottom: -8, paddingHorizontal: 8 },
  hintText: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 19, lineHeight: 27, textAlign: 'center' },
  hintTextLow: { fontSize: 14, lineHeight: 20 },
  hintMode: { color: '#FFE27A' },
  // the picture is wider than its place in the row, because it leans over its neighbours
  poster: { aspectRatio: 104 / 185 },
  posterArt: { position: 'absolute', top: 0, bottom: 0, left: '-14.4%', width: '128.8%' },
  posterName: {
    position: 'absolute',
    // the middle of the colour band: the poster leans, so its foot stands left of its middle
    left: '-14%',
    right: '0%',
    bottom: '13.4%',
    textAlign: 'center',
    color: '#FFFFFF',
    fontFamily: DISPLAY_FONT,
    fontSize: 20,
    lineHeight: 26,
  },
});
