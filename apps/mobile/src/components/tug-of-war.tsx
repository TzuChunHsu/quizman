/**
 * 拔河: two corgis on one rope. The knot sits where the scores are, and every event moves the whole team: both sides
 * heave while a question is open, a lock-in is a short tug, a reveal is a real pull with a jolt, and an overtake sets
 * the puller on fire. The rope strip is cut from the owner's own corgi art (assets/battle/tug-rope.webp).
 */
import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { TUG_CORGI, TUG_ROPE } from '../lib/battle-art';
import { ropeShare, tugMood } from '../lib/battle-stage.logic';
import { DISPLAY_FONT } from '../theme';
import { useArenaMotion } from './ArenaMotion';

export type TugPull = { key: string; side: 'mine' | 'theirs' | 'both'; strength: 1 | 2 | 3 };

export function TugOfWar({
  mine,
  theirs,
  label,
  pull,
  heave,
  overtook,
  overtaken,
  tenths = 10,
  height = 86,
}: {
  mine: number;
  theirs: number;
  label: string;
  /** the latest event; a new key plays it once */
  pull?: TugPull | null;
  /** both sides strain while a question is open */
  heave: boolean;
  overtook?: boolean;
  overtaken?: boolean;
  /** score multiplier of this question; the pit lights up on a climax question */
  tenths?: number;
  height?: number;
}) {
  const motion = useArenaMotion();
  const [width, setWidth] = useState(0);
  const share = ropeShare(mine, theirs);
  const dog = height * 1.02;
  const reach = Math.max(0, width / 2 - dog * 0.72);
  // my team pulls to my side, the left: the more I lead, the further left everything goes
  const at = -(share - 0.5) * 2 * Math.min(reach, 86);
  const place = useRef(new Animated.Value(0)).current;
  const jolt = useRef(new Animated.Value(0)).current;
  const strain = useRef(new Animated.Value(0)).current;
  const flash = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!motion) {
      place.setValue(at);
      return;
    }
    const a = Animated.spring(place, { toValue: at, friction: 4.2, tension: 46, useNativeDriver: true });
    a.start();
    return () => a.stop();
  }, [at, motion, place]);
  useEffect(() => {
    if (!motion || !heave) {
      strain.setValue(0);
      return;
    }
    const speed = tenths > 10 ? 210 : 330;
    const loop = Animated.loop(
      Animated.sequence(
        [1, -0.4, 0.7, -1, 0.3, 0].map((toValue) =>
          Animated.timing(strain, {
            toValue,
            duration: speed,
            easing: Easing.inOut(Easing.quad),
            useNativeDriver: true,
            isInteraction: false,
          }),
        ),
      ),
    );
    loop.start();
    return () => loop.stop();
  }, [heave, motion, strain, tenths]);
  const played = useRef<string | undefined>(undefined);
  const key = pull?.key;
  const side = pull?.side;
  const strength = pull?.strength ?? 1;
  useEffect(() => {
    if (!key || played.current === key) return;
    played.current = key;
    if (!motion) return;
    const way = side === 'mine' ? -1 : side === 'theirs' ? 1 : 0;
    const far = 9 * strength;
    jolt.setValue(0);
    flash.setValue(strength > 1 ? 1 : 0);
    const a = Animated.parallel([
      Animated.sequence([
        Animated.timing(jolt, { toValue: way * far || far * 0.6, duration: 90, useNativeDriver: true }),
        Animated.timing(jolt, { toValue: way * far * -0.45 || far * -0.6, duration: 80, useNativeDriver: true }),
        Animated.spring(jolt, { toValue: 0, friction: 3, tension: 120, useNativeDriver: true }),
      ]),
      Animated.timing(flash, { toValue: 0, duration: 420, useNativeDriver: true }),
    ]);
    a.start();
    return () => a.stop();
  }, [flash, jolt, key, motion, side, strength]);

  const shift = Animated.add(
    Animated.add(place, jolt),
    strain.interpolate({ inputRange: [-1, 1], outputRange: [-4, 4] }),
  );
  const lean = (dir: 1 | -1) =>
    strain.interpolate({ inputRange: [-1, 1], outputRange: dir === 1 ? ['-4deg', '1deg'] : ['1deg', '-4deg'] });
  const myMood = tugMood(share, !!overtook);
  const rivalMood = tugMood(1 - share, !!overtaken);
  const mouth = dog * 0.455;
  const ropeHeight = Math.max(6, height * 0.09);
  // both corgis hold 7% of their own picture's rope, so the strip starts inside each picture
  const inset = dog * 0.9;
  const hot = tenths >= 20 ? '#FF5A2B' : tenths > 10 ? '#FFB31F' : null;
  return (
    <View
      style={[styles.pit, { height }, hot ? { borderColor: hot, backgroundColor: '#3A1710' } : null]}
      onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      testID="tug-of-war"
    >
      <View style={[styles.half, styles.halfMine]} />
      <View style={[styles.half, styles.halfRival]} />
      <View style={styles.line} />
      {width > 0 ? (
        <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ translateX: shift }] }]} pointerEvents="none">
          <View
            style={[
              styles.rope,
              { left: inset - 60, right: inset - 60, top: mouth - ropeHeight / 2, height: ropeHeight },
            ]}
          >
            <Image
              source={TUG_ROPE}
              style={{ height: ropeHeight, width: ropeHeight * 25.5 }}
              contentFit="fill"
              accessible={false}
            />
            <Image
              source={TUG_ROPE}
              style={{ height: ropeHeight, width: ropeHeight * 25.5 }}
              contentFit="fill"
              accessible={false}
            />
          </View>
          <Animated.View style={[styles.dog, { left: 0, width: dog, height: dog, transform: [{ rotate: lean(1) }] }]}>
            <Image source={TUG_CORGI[myMood]} style={styles.fill} contentFit="contain" accessible={false} />
          </Animated.View>
          <Animated.View
            style={[
              styles.dog,
              { right: 0, width: dog, height: dog, transform: [{ scaleX: -1 }, { rotate: lean(-1) }] },
            ]}
          >
            <Image source={TUG_CORGI[rivalMood]} style={styles.fill} contentFit="contain" accessible={false} />
          </Animated.View>
          <View style={[styles.flag, { top: mouth - ropeHeight, height: height * 0.4 }]}>
            <View style={[styles.knot, { height: ropeHeight * 2 }]} />
            <View style={styles.ribbon} />
          </View>
        </Animated.View>
      ) : null}
      <Animated.View
        pointerEvents="none"
        style={[styles.flash, { opacity: flash.interpolate({ inputRange: [0, 1], outputRange: [0, 0.55] }) }]}
      />
      {hot ? (
        <Text style={[styles.hot, { backgroundColor: hot }]} accessible={false}>
          分數 ×{tenths / 10}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  pit: {
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: '#2B3E5E',
    backgroundColor: '#0A1322',
  },
  half: { position: 'absolute', top: 0, bottom: 0, width: '50%' },
  halfMine: { left: 0, backgroundColor: 'rgba(224, 72, 40, 0.30)' },
  halfRival: { right: 0, backgroundColor: 'rgba(52, 116, 232, 0.30)' },
  line: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: '50%',
    width: 3,
    marginLeft: -1.5,
    backgroundColor: '#FFFFFF88',
  },
  rope: { position: 'absolute', flexDirection: 'row', justifyContent: 'center', overflow: 'hidden' },
  dog: { position: 'absolute', bottom: -3 },
  fill: { width: '100%', height: '100%' },
  flag: { position: 'absolute', left: '50%', width: 18, marginLeft: -9, alignItems: 'center' },
  knot: { width: 12, borderRadius: 5, backgroundColor: '#FFD04F', borderWidth: 1.5, borderColor: '#7A3D00' },
  ribbon: { flex: 1, width: 10, backgroundColor: '#E8412A', borderBottomLeftRadius: 5, borderBottomRightRadius: 5 },
  flash: { ...StyleSheet.absoluteFill, backgroundColor: '#FFF3C4' },
  hot: {
    position: 'absolute',
    top: 5,
    alignSelf: 'center',
    color: '#FFFFFF',
    fontFamily: DISPLAY_FONT,
    fontSize: 14,
    paddingHorizontal: 10,
    paddingVertical: 1,
    borderRadius: 9,
    overflow: 'hidden',
  },
});
