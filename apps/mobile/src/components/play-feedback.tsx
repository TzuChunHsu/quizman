import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { Image } from 'expo-image';
import type { SpriteSpec } from '../lib/cosmetic-scenes.logic';
import { prefersStaticGameplay } from '../lib/settings.logic';
import { useSession } from '../state/session';

export function useGameplayReduceMotion() {
  const system = useReducedMotion();
  const preference = useSession((s) => prefersStaticGameplay(s.settings));
  return system || preference;
}

/** Replay a small spatial cue without changing the surrounding layout. */
export function Pop({
  event,
  children,
  style,
  delay = 0,
}: {
  event: string | number | undefined;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  delay?: number;
}) {
  const reduce = useGameplayReduceMotion();
  const scale = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    scale.setValue(1);
    if (reduce || event === undefined) return;
    const pop = Animated.sequence([
      Animated.timing(scale, { toValue: 1.12, delay, duration: 115, useNativeDriver: true, isInteraction: false }),
      Animated.timing(scale, { toValue: 1, duration: 170, useNativeDriver: true, isInteraction: false }),
    ]);
    pop.start();
    return () => pop.stop();
  }, [delay, event, reduce, scale]);
  return <Animated.View style={[style, !reduce && { transform: [{ scale }] }]}>{children}</Animated.View>;
}

const sprites = {
  spark: {
    sheet: require('../../assets/feedback/ae-01.sprite.webp'),
    still: require('../../assets/feedback/ae-01.static.webp'),
    columns: 4,
    rows: 3,
    frames: 12,
    fps: 30,
  },
  elimination: {
    sheet: require('../../assets/feedback/ee-50.sprite.webp'),
    still: require('../../assets/feedback/ee-50.static.webp'),
    columns: 5,
    rows: 2,
    frames: 10,
    fps: 24,
  },
  victory: {
    sheet: require('../../assets/feedback/va-02.sprite.webp'),
    still: require('../../assets/feedback/va-02.static.webp'),
    columns: 4,
    rows: 4,
    frames: 16,
    fps: 12,
  },
};

/**
 * A built-in effect, or the player's equipped answer effect / victory animation when `custom` is given
 * (operations-ready §5). Reduced motion shows the still picture instead of stepping the sheet.
 */
export function PlaySprite({
  kind,
  size,
  skip = false,
  custom,
}: {
  kind: keyof typeof sprites;
  size: number;
  skip?: boolean;
  custom?: SpriteSpec | null;
}) {
  const reduce = useGameplayReduceMotion();
  const asset = useMemo(
    () =>
      custom
        ? {
            sheet: { uri: custom.sheet, cacheKey: custom.sheet },
            still: { uri: custom.still, cacheKey: custom.still },
            columns: custom.columns,
            rows: custom.rows,
            frames: custom.frames,
            fps: custom.fps,
          }
        : sprites[kind],
    [custom, kind],
  );
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    if (reduce || skip) return;
    const start = Date.now();
    const interval = setInterval(() => {
      const n = Math.min(asset.frames, Math.floor(((Date.now() - start) * asset.fps) / 1000));
      setFrame(n);
      if (n === asset.frames) clearInterval(interval);
    }, 1000 / asset.fps);
    return () => clearInterval(interval);
  }, [asset, reduce, skip]);
  const still = reduce || skip || frame >= asset.frames;
  if (still && kind === 'spark' && !reduce) return null;
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, overflow: 'hidden' }}
    >
      <Image
        source={still ? asset.still : asset.sheet}
        contentFit="fill"
        style={
          still
            ? { width: size, height: size }
            : {
                width: size * asset.columns,
                height: size * asset.rows,
                position: 'absolute',
                left: -(frame % asset.columns) * size,
                top: -Math.floor(frame / asset.columns) * size,
              }
        }
      />
    </View>
  );
}

export function AnimatedNumber({
  value,
  skip,
  style,
}: {
  value: number;
  skip: boolean;
  style?: React.ComponentProps<typeof Text>['style'];
}) {
  const reduce = useGameplayReduceMotion();
  const [shown, setShown] = useState(0);
  const animation = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduce || skip) return;
    animation.setValue(0);
    const listener = animation.addListener(({ value: n }) => setShown(Math.round(n)));
    const count = Animated.timing(animation, {
      toValue: value,
      duration: 600,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
      isInteraction: false,
    });
    count.start();
    return () => {
      count.stop();
      animation.removeListener(listener);
    };
  }, [animation, value, reduce, skip]);
  return <Text style={style}>{(reduce || skip ? value : shown).toLocaleString('zh-TW')}</Text>;
}

export const GOLD = '#F5C451';
