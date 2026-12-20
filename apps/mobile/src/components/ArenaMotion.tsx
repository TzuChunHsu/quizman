import { Image } from 'expo-image';
import { useIsFocused } from 'expo-router';
import { memo, useEffect, useRef, useState } from 'react';
import { Animated, AppState, Easing, StyleSheet, View } from 'react-native';
import type { ArenaBeat } from '../lib/arena-motion.logic';
import { useGameplayReduceMotion } from './play-feedback';

/** Continuous loops are limited to the active queue screen. Ranked play uses one-shot server events. */
export function useArenaMotion() {
  const focused = useIsFocused();
  const reduce = useGameplayReduceMotion();
  const [foreground, setForeground] = useState(
    () => !['background', 'inactive'].includes(AppState.currentState ?? 'active'),
  );
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => setForeground(state === 'active'));
    return () => listener.remove();
  }, []);
  return focused && foreground && !reduce;
}

export const RankedQueueArt = memo(function RankedQueueArt({ searching }: { searching: boolean }) {
  const motion = useArenaMotion();
  const sweep = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    sweep.setValue(0);
    if (!searching || !motion) return;
    const loop = Animated.loop(
      Animated.timing(sweep, {
        toValue: 1,
        duration: 1800,
        easing: Easing.linear,
        useNativeDriver: true,
        isInteraction: false,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [motion, searching, sweep]);
  const wave = sweep.interpolate({ inputRange: [0, 0.72, 1], outputRange: [0.76, 1.22, 1.24] });
  const opacity = sweep.interpolate({ inputRange: [0, 0.18, 0.8, 1], outputRange: [0, 0.62, 0.18, 0] });
  return (
    <View
      style={s.queue}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={s.radar} />
      <View style={s.radarInner} />
      {searching && motion && (
        <Animated.View style={[s.radar, { opacity, transform: [{ scale: wave }], borderColor: '#76DDE8' }]} />
      )}
      <Image
        source={require('../../assets/round2/arena-queue-wait.webp')}
        style={s.queueArt}
        contentFit="contain"
        accessible={false}
      />
    </View>
  );
});

export function ArenaImpact({ beat, motion }: { beat: ArenaBeat | null; motion: boolean }) {
  const phase = useRef(new Animated.Value(0)).current;
  const key = beat?.key;
  const played = useRef<string | undefined>(undefined);
  useEffect(() => {
    phase.setValue(0);
    if (!key || played.current === key) return;
    played.current = key;
    if (!motion) return;
    const animation = Animated.timing(phase, {
      toValue: 1,
      duration: 620,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
      isInteraction: false,
    });
    animation.start();
    return () => animation.stop();
  }, [key, motion, phase]);
  if (!beat || !motion) return null;
  const lock = 'side' in beat;
  const color = lock
    ? beat.side === 'self'
      ? '#FFBA8A'
      : '#90C9F9'
    : beat.tone === 'swing'
      ? '#FBD778'
      : beat.tone === 'break'
        ? '#D9A7F5'
        : beat.tone === 'hit'
          ? '#94E5C2'
          : '#FF906D';
  const opacity = phase.interpolate({ inputRange: [0, 0.13, 0.44, 1], outputRange: [0, 0.85, 0.5, 0] });
  const scaleX = phase.interpolate({ inputRange: [0, 1], outputRange: [0.38, 1] });
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        s.hit,
        lock && (beat.side === 'self' ? s.leftHit : s.rightHit),
        { opacity, backgroundColor: color, transform: [{ scaleX }] },
      ]}
    />
  );
}

const s = StyleSheet.create({
  queue: { width: 186, height: 184, alignItems: 'center', justifyContent: 'center' },
  queueArt: { width: 146, height: 146 },
  radar: {
    position: 'absolute',
    width: 148,
    height: 148,
    borderWidth: 2,
    borderColor: '#466A81',
    borderRadius: 74,
    backgroundColor: '#43688213',
  },
  radarInner: {
    position: 'absolute',
    width: 112,
    height: 112,
    borderWidth: 1,
    borderRadius: 56,
    borderColor: '#66879870',
  },
  hit: { position: 'absolute', left: '18%', right: '18%', bottom: 0, height: 3, borderRadius: 3, zIndex: 6 },
  leftHit: { left: 10, right: '55%' },
  rightHit: { left: '55%', right: 10 },
});
