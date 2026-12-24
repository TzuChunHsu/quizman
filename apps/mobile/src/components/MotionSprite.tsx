import { Image } from 'expo-image';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Platform, StyleSheet, View } from 'react-native';
import { frameTrack, SPRITE_COLUMNS, SPRITE_FRAMES, SPRITE_MS, SPRITE_ROWS } from '../lib/motion-sprite.logic';
import { useArenaMotion } from './ArenaMotion';

const ART = {
  handoff: {
    sprite: require('../../assets/round3/arena-duel-handoff.sprite.webp'),
    still: require('../../assets/round3/arena-duel-handoff.still.webp'),
  },
  run: {
    sprite: require('../../assets/round3/topic-corgi-run.sprite.webp'),
    still: require('../../assets/round3/topic-corgi-run.still.webp'),
  },
  coin: {
    sprite: require('../../assets/round3/arena-coin-flip.sprite.webp'),
    still: require('../../assets/round3/arena-coin-flip.still.webp'),
  },
} as const;

export const MotionSprite = memo(function MotionSprite({
  kind,
  size,
  play = false,
  loop = false,
  event,
  mirror = false,
}: {
  kind: keyof typeof ART;
  size: number;
  play?: boolean;
  loop?: boolean;
  event?: string | number;
  mirror?: boolean;
}) {
  const enabled = useArenaMotion();
  const active = play && enabled;
  const [loaded, setLoaded] = useState<keyof typeof ART | null>(null);
  const ready = active && loaded === kind;
  const phase = useRef(new Animated.Value(0)).current;
  const track = useMemo(() => frameTrack(size), [size]);
  const [x, y] = useMemo(
    () => [
      phase.interpolate({ inputRange: track.inRange, outputRange: track.x, extrapolate: 'clamp' }),
      phase.interpolate({ inputRange: track.inRange, outputRange: track.y, extrapolate: 'clamp' }),
    ],
    [phase, track],
  );
  useEffect(() => {
    if (!ready) {
      phase.setValue(0);
      return;
    }
    phase.setValue(0);
    const step = Animated.timing(phase, {
      toValue: SPRITE_FRAMES,
      duration: SPRITE_MS,
      easing: Easing.linear,
      useNativeDriver: Platform.OS !== 'web',
      isInteraction: false,
    });
    const playback = loop ? Animated.loop(step) : step;
    playback.start();
    return () => playback.stop();
  }, [event, kind, loop, phase, ready]);

  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.crop, { width: size, height: size }, mirror && styles.mirror]}
    >
      {active ? (
        <Animated.View
          style={[styles.sheet, { opacity: ready ? 1 : 0, transform: [{ translateX: x }, { translateY: y }] }]}
        >
          <Image
            source={ART[kind].sprite}
            style={{ width: size * SPRITE_COLUMNS, height: size * SPRITE_ROWS }}
            contentFit="fill"
            cachePolicy="memory-disk"
            onLoad={() => setLoaded(kind)}
            onError={() => setLoaded(null)}
            accessible={false}
          />
        </Animated.View>
      ) : null}
      {!ready && (
        <Image
          source={ART[kind].still}
          style={StyleSheet.absoluteFill}
          contentFit="contain"
          cachePolicy="memory-disk"
          accessible={false}
        />
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  crop: { overflow: 'hidden' },
  sheet: { position: 'absolute', left: 0, top: 0 },
  mirror: { transform: [{ scaleX: -1 }] },
});
