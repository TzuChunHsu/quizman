/**
 * The opening of a run: 「讓我」 and the 考考你 wordmark land on the lit stage, then the corgi hits its buzzer. Picture and
 * sound run on one timeline, so each sound is heard in the frame it belongs to. When the opening is over the stage stays
 * until `visible` goes off, so the page under it is never seen while the first question is on its way. The server starts
 * the clock only when that question opens, so nothing here costs answer time. A tap skips it.
 */
import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ARENA } from '../lib/battle-art';
import { RANK_UP_BURST } from '../lib/brand-art';
import { OPENING } from '../lib/exam-start.logic';
import { cue, warmCues } from '../lib/feedback';
import { DISPLAY_FONT } from '../theme';
import { useGameplayReduceMotion } from './play-feedback';

const MARK = require('../../assets/stage/wordmark-light.webp') as number;
const CORGI = require('../../assets/block/home-corgi-buzzer.webp') as number;
const FLASH = require('../../assets/block/home-buzzer-burst.webp') as number;

export function ExamStartOverlay({ visible, onDone }: { visible: boolean; onDone: () => void }) {
  const insets = useSafeAreaInsets();
  const reduce = useGameplayReduceMotion();
  // milliseconds since the opening began; every moving part reads this one clock
  const t = useRef(new Animated.Value(0)).current;
  const [waiting, setWaiting] = useState(false);
  const done = useRef(onDone);
  done.current = onDone;
  const fired = useRef(false);
  const finish = useRef(() => {
    if (fired.current) return;
    fired.current = true;
    setWaiting(true);
    done.current();
  }).current;
  useEffect(() => {
    warmCues(['stamp', 'buzz_in']);
  }, []);
  useEffect(() => {
    if (!visible) return;
    fired.current = false;
    setWaiting(false);
    AccessibilityInfo.announceForAccessibility?.('讓我考考你！');
    if (reduce) {
      t.setValue(OPENING.end);
      cue('stamp');
      const only = setTimeout(finish, OPENING.still);
      return () => clearTimeout(only);
    }
    t.setValue(0);
    const run = Animated.timing(t, {
      toValue: OPENING.end,
      duration: OPENING.end,
      easing: Easing.linear,
      useNativeDriver: true,
      isInteraction: false,
    });
    run.start();
    const timers = [
      setTimeout(() => cue('stamp'), OPENING.land),
      setTimeout(() => cue('buzz_in'), OPENING.hit),
      setTimeout(finish, OPENING.end),
    ];
    return () => {
      run.stop();
      timers.forEach(clearTimeout);
    };
  }, [visible, reduce, finish, t]);
  if (!visible) return null;
  const at = (inputRange: number[], outputRange: number[]) =>
    t.interpolate({ inputRange, outputRange, extrapolate: 'clamp' });
  const { land, hit } = OPENING;
  return (
    <Pressable
      style={s.stage}
      onPress={finish}
      accessibilityRole="button"
      accessibilityLabel="讓我考考你！點一下略過"
      accessibilityViewIsModal
    >
      <Image source={ARENA} style={StyleSheet.absoluteFill} contentFit="cover" transition={0} accessible={false} />
      <Animated.View
        style={[
          s.show,
          // the whole stage jolts when the paw comes down
          { transform: [{ translateY: at([hit - 1, hit + 40, hit + 90, hit + 150], [0, 9, -4, 0]) }] },
        ]}
      >
        <View style={s.words}>
          <Animated.Text
            allowFontScaling={false}
            style={[
              s.lead,
              {
                opacity: at([0, 90], [0, 1]),
                transform: [{ translateX: at([0, 180], [-150, 0]) }, { rotate: '-5deg' }],
              },
            ]}
          >
            讓我
          </Animated.Text>
          <Animated.View
            style={[
              s.mark,
              {
                opacity: at([land - 170, land - 90], [0, 1]),
                transform: [
                  { rotate: '-3deg' },
                  { scale: at([land - 170, land, land + 70, land + 150], [2.1, 0.94, 1.04, 1]) },
                ],
              },
            ]}
          >
            <Image
              source={MARK}
              style={StyleSheet.absoluteFill}
              contentFit="contain"
              transition={0}
              accessible={false}
            />
          </Animated.View>
        </View>
        <Animated.View
          style={[
            s.corgi,
            {
              opacity: at([land - 60, land + 40], [0, 1]),
              transform: [
                { translateY: at([land - 60, land + 160], [90, 0]) },
                { scale: at([hit - 140, hit - 30, hit + 40, hit + 160], [1, 1.05, 0.96, 1]) },
              ],
            },
          ]}
        >
          <Animated.View
            style={[s.rays, { opacity: at([land, hit], [0, 0.55]), transform: [{ rotate: '8deg' }, { scale: 1.1 }] }]}
          >
            <Image source={RANK_UP_BURST} style={StyleSheet.absoluteFill} contentFit="contain" accessible={false} />
          </Animated.View>
          <Animated.View
            style={[
              s.flash,
              {
                opacity: at([hit - 1, hit, hit + 260, hit + 520], [0, 1, 1, 0.35]),
                transform: [{ scale: at([hit, hit + 160, hit + 520], [0.4, 1.1, 1.2]) }],
              },
            ]}
          >
            <Image
              source={FLASH}
              style={StyleSheet.absoluteFill}
              contentFit="contain"
              transition={0}
              accessible={false}
            />
          </Animated.View>
          <Image
            source={CORGI}
            style={StyleSheet.absoluteFill}
            contentFit="contain"
            transition={0}
            accessible={false}
          />
        </Animated.View>
      </Animated.View>
      <Text allowFontScaling={false} style={[s.hint, { bottom: insets.bottom + 26 }]}>
        {waiting ? '第一題來了…' : '點一下略過'}
      </Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  stage: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 40,
    backgroundColor: '#0B1B5E',
    overflow: 'hidden',
  },
  show: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6, paddingBottom: 40 },
  words: { width: '100%', maxWidth: 480, alignItems: 'center' },
  // thick letters with a dark side under them, like the wordmark they lead into
  lead: {
    alignSelf: 'flex-start',
    marginLeft: '13%',
    marginBottom: -14,
    color: '#FFD24A',
    fontFamily: DISPLAY_FONT,
    fontSize: 54,
    lineHeight: 68,
    textShadowColor: '#5A2C00',
    textShadowRadius: 1,
    textShadowOffset: { width: 0, height: 5 },
  },
  // the picture has a wide empty margin, so its box is larger than the letters
  mark: { width: '112%', aspectRatio: 3 },
  corgi: { width: '88%', maxWidth: 430, aspectRatio: 1, marginTop: -6 },
  rays: { position: 'absolute', left: '-12%', top: '-14%', width: '124%', height: '124%' },
  // centred on the red dome, which stands at 76 % and 73 % of the picture
  flash: { position: 'absolute', left: '34%', top: '31%', width: '84%', height: '84%' },
  hint: {
    position: 'absolute',
    left: 0,
    right: 0,
    textAlign: 'center',
    color: '#DCE6FF',
    fontFamily: DISPLAY_FONT,
    fontSize: 16,
    lineHeight: 22,
  },
});
