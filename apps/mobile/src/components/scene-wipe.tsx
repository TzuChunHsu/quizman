/**
 * The cut between the lobby and a game: a leaning blue panel with a gold edge sweeps across while the page under it
 * changes, so a page that is still loading is never seen half built. It never takes a touch.
 */
import { useSegments } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, useWindowDimensions, View } from 'react-native';
import { isGameRoute } from '../lib/navigation-shell.logic';
import { useGameplayReduceMotion } from './play-feedback';

export function SceneWipe() {
  const first = useSegments()[0] as string | undefined;
  const inGame = isGameRoute(first);
  const reduce = useGameplayReduceMotion();
  const { width, height } = useWindowDimensions();
  const x = useRef(new Animated.Value(0)).current;
  const before = useRef(inGame);
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (before.current === inGame) return;
    before.current = inGame;
    if (reduce) return;
    setOn(true);
    x.setValue(0);
    const sweep = Animated.sequence([
      Animated.timing(x, {
        toValue: 1,
        duration: 150,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
        isInteraction: false,
      }),
      Animated.timing(x, {
        toValue: 2,
        delay: 90,
        duration: 230,
        easing: Easing.in(Easing.quad),
        useNativeDriver: true,
        isInteraction: false,
      }),
    ]);
    sweep.start(() => setOn(false));
    return () => sweep.stop();
  }, [inGame, reduce, x]);
  if (!on) return null;
  // the panel leans, so it is wider than the screen by what the lean takes at the top and the foot
  const lean = Math.ceil(height * 0.18);
  const span = width + lean * 2;
  return (
    <View style={[StyleSheet.absoluteFill, s.clip]} pointerEvents="none" accessible={false}>
      <Animated.View
        style={[
          s.panel,
          {
            width: span,
            left: -lean,
            transform: [
              { translateX: x.interpolate({ inputRange: [0, 1, 2], outputRange: [-span, 0, span] }) },
              { skewX: '-10deg' },
            ],
          },
        ]}
      />
    </View>
  );
}

const s = StyleSheet.create({
  clip: { overflow: 'hidden', zIndex: 50 },
  panel: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    backgroundColor: '#15338F',
    borderLeftWidth: 10,
    borderRightWidth: 10,
    borderColor: '#FFC62E',
  },
});
