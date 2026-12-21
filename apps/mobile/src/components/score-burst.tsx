/**
 * The points a correct answer just earned, thrown up from the question: the total first, then why (連對 and 搶快).
 * The server scored it (classic.lastPoints); this only makes it felt.
 */
import { useEffect, useRef } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { DISPLAY_FONT } from '../theme';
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
    const a = Animated.sequence([
      Animated.spring(t, { toValue: 1, friction: 4, tension: 170, useNativeDriver: true }),
      Animated.spring(extra, { toValue: 1, friction: 5, tension: 150, useNativeDriver: true }),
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
            transform: [{ scale: t.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }) }, { rotate: '-4deg' }],
          },
        ]}
      >
        +{points.total}
      </Animated.Text>
      <Animated.View style={[s.why, { opacity: extra, transform: [{ scale: extra }] }]}>
        {combo ? <Text style={[s.tag, s.combo]}>連對 ×{points.multiplierTenths / 10}</Text> : null}
        {points.speed ? <Text style={[s.tag, s.speed]}>搶快 +{points.speed}</Text> : null}
      </Animated.View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, minHeight: 52 },
  total: {
    color: '#FFD84D',
    fontFamily: DISPLAY_FONT,
    fontSize: 42,
    lineHeight: 52,
    textShadowColor: '#A93A00',
    textShadowRadius: 1,
    textShadowOffset: { width: 0, height: 4 },
  },
  why: { gap: 4 },
  tag: {
    color: '#FFFFFF',
    fontFamily: DISPLAY_FONT,
    fontSize: 14,
    paddingHorizontal: 9,
    paddingVertical: 2,
    borderRadius: 9,
    overflow: 'hidden',
    textAlign: 'center',
  },
  combo: { backgroundColor: '#D34B2E' },
  speed: { backgroundColor: '#1F7FBF' },
});
