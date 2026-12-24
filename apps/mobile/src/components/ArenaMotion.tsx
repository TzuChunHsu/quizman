import { Image } from 'expo-image';
import { useIsFocused } from 'expo-router';
import { memo, useEffect, useRef, useState } from 'react';
import { Animated, AppState, Easing, StyleSheet, View } from 'react-native';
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
        <Animated.View style={[s.radar, { opacity, transform: [{ scale: wave }], borderColor: '#FFD04A' }]} />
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

const s = StyleSheet.create({
  queue: { width: 186, height: 184, alignItems: 'center', justifyContent: 'center' },
  queueArt: { width: 146, height: 146 },
  radar: {
    position: 'absolute',
    width: 148,
    height: 148,
    borderWidth: 2,
    borderColor: '#5B86F0',
    borderRadius: 74,
    backgroundColor: '#2C60DD22',
  },
  radarInner: {
    position: 'absolute',
    width: 112,
    height: 112,
    borderWidth: 1,
    borderRadius: 56,
    borderColor: '#5B86F080',
  },
});
