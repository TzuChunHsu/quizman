/**
 * The points a correct answer just earned. One number tells the whole story: it lands in the row under the score with
 * why it is that big (連對 and 搶快), flies up into the total and is gone; the total takes it from there. The server
 * scored it (classic.lastPoints); this only makes it felt.
 */
import { useEffect, useRef, useState } from 'react';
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

const TAKEOFF_MS = 180;
const FLIGHT_MS = 200;
/** The total starts to count as the points reach it, never before. */
export const SCORE_ARRIVES_MS = 340;
/** The reasons can be read a little longer than the number; then the row is empty again. */
const REASONS_MS = 1100;

export function ScoreBurst({
  points,
  event,
  rise,
}: {
  points: LastPoints;
  event: string;
  /** how far above this row the total stands */
  rise: number;
}) {
  const reduce = useGameplayReduceMotion();
  const pop = useRef(new Animated.Value(reduce ? 1 : 0)).current;
  const fly = useRef(new Animated.Value(0)).current;
  const why = useRef(new Animated.Value(reduce ? 1 : 0)).current;
  const [row, setRow] = useState(0);
  const [mark, setMark] = useState({ x: 0, width: 0 });
  useEffect(() => {
    const soft = { useNativeDriver: true, isInteraction: false } as const;
    const leave = Animated.timing(why, { toValue: 0, delay: REASONS_MS, duration: reduce ? 0 : 200, ...soft });
    fly.setValue(0);
    pop.setValue(reduce ? 1 : 0);
    why.setValue(reduce ? 1 : 0);
    // without motion the number does not travel: it stands, then it is gone together with the reasons
    const a = reduce
      ? Animated.parallel([leave, Animated.timing(pop, { toValue: 0, delay: REASONS_MS, duration: 0, ...soft })])
      : Animated.parallel([
          Animated.spring(pop, { toValue: 1, friction: 6, tension: 320, ...soft }),
          Animated.timing(fly, {
            toValue: 1,
            delay: TAKEOFF_MS,
            duration: FLIGHT_MS,
            easing: Easing.in(Easing.quad),
            ...soft,
          }),
          Animated.sequence([Animated.timing(why, { toValue: 1, delay: 60, duration: 120, ...soft }), leave]),
        ]);
    a.start();
    return () => a.stop();
  }, [event, fly, pop, reduce, why]);
  const combo = points.multiplierTenths > 10;
  const across = row && mark.width ? row / 2 - (mark.x + mark.width / 2) : 0;
  return (
    <View
      style={s.wrap}
      onLayout={(e) => setRow(e.nativeEvent.layout.width)}
      pointerEvents="none"
      accessible
      accessibilityLiveRegion="polite"
      accessibilityLabel={`加 ${points.total} 分${combo ? `，連對 ${points.multiplierTenths / 10} 倍` : ''}${points.speed ? `，搶快加 ${points.speed}` : ''}`}
    >
      <Animated.View
        onLayout={(e) => setMark({ x: e.nativeEvent.layout.x, width: e.nativeEvent.layout.width })}
        style={{
          zIndex: 1,
          opacity: fly.interpolate({ inputRange: [0, 0.75, 1], outputRange: [1, 1, 0] }),
          transform: [
            { translateX: fly.interpolate({ inputRange: [0, 1], outputRange: [0, across] }) },
            { translateY: fly.interpolate({ inputRange: [0, 1], outputRange: [0, -rise] }) },
          ],
        }}
      >
        <Animated.Text
          style={[
            s.total,
            {
              opacity: pop,
              transform: [
                { scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }) },
                { rotate: '-3deg' },
              ],
            },
          ]}
        >
          +{points.total}
        </Animated.Text>
      </Animated.View>
      <Animated.View style={[s.why, { opacity: why }]}>
        {combo ? <LeanTag tone="red" size={15} text={`連對 ×${points.multiplierTenths / 10}`} /> : null}
        {points.speed ? <LeanTag tone="blue" size={15} text={`搶快 +${points.speed}`} /> : null}
      </Animated.View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 14 },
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
