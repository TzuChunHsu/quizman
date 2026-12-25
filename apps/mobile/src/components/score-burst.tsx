/**
 * The points a correct answer just earned, thrown up from the question: the total first, then why (連對 and 搶快).
 * The server scored it (classic.lastPoints); this only makes it felt.
 */
import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { DISPLAY_FONT } from '../theme';
import { LeanTag } from './block';
import { useGameplayReduceMotion } from './play-feedback';

export interface LastPoints {
  total: number;
  base: number;
  multiplierTenths: number;
  speed: number;
}

export function ScoreBurst({ points, event }: { points: LastPoints; event: string }) {
  const reduce = useGameplayReduceMotion();
  const t = useRef(new Animated.Value(reduce ? 1 : 0)).current;
  const extra = useRef(new Animated.Value(reduce ? 1 : 0)).current;
  useEffect(() => {
    if (reduce) {
      t.setValue(1);
      extra.setValue(1);
      return;
    }
    t.setValue(0);
    extra.setValue(0);
    const a = Animated.stagger(80, [
      Animated.spring(t, { toValue: 1, friction: 6, tension: 320, useNativeDriver: true }),
      Animated.spring(extra, { toValue: 1, friction: 7, tension: 300, useNativeDriver: true }),
    ]);
    a.start();
    return () => a.stop();
  }, [event, extra, reduce, t]);
  const combo = points.multiplierTenths > 10;
  return (
    <View
      style={s.wrap}
      pointerEvents="none"
      accessible
      accessibilityLiveRegion="polite"
      accessibilityLabel={`加 ${points.total} 分${combo ? `，連對 ${points.multiplierTenths / 10} 倍` : ''}${points.speed ? `，搶快加 ${points.speed}` : ''}`}
    >
      <Animated.Text
        style={[
          s.total,
          {
            opacity: t,
            transform: [{ scale: t.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }) }, { rotate: '-3deg' }],
          },
        ]}
      >
        +{points.total}
      </Animated.Text>
      <Animated.View style={[s.why, { opacity: extra, transform: [{ scale: extra }] }]}>
        {combo ? <LeanTag tone="red" size={15} text={`連對 ×${points.multiplierTenths / 10}`} /> : null}
        {points.speed ? <LeanTag tone="blue" size={15} text={`搶快 +${points.speed}`} /> : null}
      </Animated.View>
    </View>
  );
}

/** The same points on their way up into the total, while it counts. Decoration: the burst already says the number. */
export function ScoreFly({ gain, event }: { gain: number; event: string }) {
  const reduce = useGameplayReduceMotion();
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    t.setValue(0);
    if (reduce) return;
    const a = Animated.timing(t, {
      toValue: 1,
      duration: 420,
      easing: Easing.in(Easing.quad),
      useNativeDriver: true,
      isInteraction: false,
    });
    a.start();
    return () => a.stop();
  }, [event, reduce, t]);
  if (reduce || gain <= 0) return null;
  return (
    <Animated.Text
      allowFontScaling={false}
      accessible={false}
      pointerEvents="none"
      style={[
        s.fly,
        {
          opacity: t.interpolate({ inputRange: [0, 0.15, 0.8, 1], outputRange: [0, 1, 1, 0] }),
          transform: [
            { translateY: t.interpolate({ inputRange: [0, 1], outputRange: [78, 0] }) },
            { scale: t.interpolate({ inputRange: [0, 1], outputRange: [1, 0.6] }) },
          ],
        },
      ]}
    >
      +{gain}
    </Animated.Text>
  );
}

const s = StyleSheet.create({
  fly: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 6,
    textAlign: 'center',
    color: '#FFF3B8',
    fontFamily: DISPLAY_FONT,
    fontSize: 27,
    lineHeight: 32,
  },
  wrap: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 14 },
  total: {
    color: '#FFD84D',
    fontFamily: DISPLAY_FONT,
    // the row is as low as the clock it replaces, and nothing may hang out of it
    fontSize: 25,
    lineHeight: 29,
    textShadowColor: '#A93A00',
    textShadowRadius: 1,
    textShadowOffset: { width: 0, height: 2 },
  },
  why: { flexDirection: 'row', gap: 6 },
});
