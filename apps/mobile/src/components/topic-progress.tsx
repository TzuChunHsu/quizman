import { useIsFocused } from 'expo-router';
import { memo, useEffect, useRef, useState } from 'react';
import { Animated, AppState, Easing, StyleSheet, View } from 'react-native';
import { MotionSprite } from './MotionSprite';
import { useGameplayReduceMotion } from './play-feedback';

// The approved 96px runner frames share the same foot baseline.
const RUNNER_SIZE = 24;
const RUNNER_FOOT_OVERHANG = (RUNNER_SIZE * (96 - 82)) / 96;

export const TopicProgressRunner = memo(function TopicProgressRunner({ ratio }: { ratio: number }) {
  const focused = useIsFocused();
  const reduced = useGameplayReduceMotion();
  const [foreground, setForeground] = useState(
    () => !['background', 'inactive'].includes(AppState.currentState ?? 'active'),
  );
  const [width, setWidth] = useState(0);
  const x = useRef(new Animated.Value(0)).current;
  const motion = focused && foreground && !reduced;

  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => setForeground(state === 'active'));
    return () => listener.remove();
  }, []);
  useEffect(() => {
    const target = Math.max(0, Math.min(1, ratio)) * width;
    if (!motion) {
      x.setValue(target);
      return;
    }
    const shift = Animated.timing(x, {
      toValue: target,
      duration: 400,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
      isInteraction: false,
    });
    shift.start();
    return () => shift.stop();
  }, [motion, ratio, width, x]);
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={styles.track}
    >
      <Animated.View style={[styles.runner, { transform: [{ translateX: x }] }]}>
        <MotionSprite kind="run" size={RUNNER_SIZE} play={motion && width > 0} loop />
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  track: { height: RUNNER_SIZE, marginHorizontal: RUNNER_SIZE / 2 },
  runner: { position: 'absolute', left: -RUNNER_SIZE / 2, bottom: -RUNNER_FOOT_OVERHANG },
});
