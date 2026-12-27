import { stageChrome } from '../lib/stage-chrome';
import { useEffect, useRef, useState, type ReactNode } from 'react';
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
interface SpriteProps {
  kind: keyof typeof sprites;
  size: number;
  skip?: boolean;
  custom?: SpriteSpec | null;
  /** Keep the final still visible during cosmetic try-on only. */
  holdStill?: boolean;
  /** the last frame has been shown (at once with reduced motion) */
  onDone?: () => void;
}

export function PlaySprite(props: SpriteProps) {
  const { custom, kind } = props;
  // Replacing an effect, even after the previous one finished, always starts a fresh timeline.
  return (
    <SpritePlayback
      key={
        custom ? [custom.sheet, custom.still, custom.frames, custom.columns, custom.rows, custom.fps].join(':') : kind
      }
      {...props}
    />
  );
}

function SpritePlayback({ kind, size, skip = false, custom, holdStill = false, onDone }: SpriteProps) {
  const reduce = useGameplayReduceMotion();
  const asset = custom
    ? {
        ...custom,
        sheet: { uri: custom.sheet, cacheKey: custom.sheet },
        still: { uri: custom.still, cacheKey: custom.still },
      }
    : sprites[kind];
  const [frame, setFrame] = useState(0);
  // a downloaded sheet starts at its first frame once it is here, never on an empty box or the standard effect
  const [loaded, setLoaded] = useState<string | null>(null);
  const [broken, setBroken] = useState<string | null>(null);
  const sheet = custom?.sheet ?? null;
  const ready = sheet === null || loaded === sheet;
  useEffect(() => {
    if (reduce || skip || !ready) return;
    const start = Date.now();
    const interval = setInterval(() => {
      const n = Math.min(asset.frames, Math.floor(((Date.now() - start) * asset.fps) / 1000));
      setFrame(n);
      if (n === asset.frames) clearInterval(interval);
    }, 1000 / asset.fps);
    return () => clearInterval(interval);
  }, [asset.frames, asset.fps, ready, reduce, skip]);
  const still = reduce || skip || (sheet !== null && broken === sheet) || frame >= asset.frames;
  const finished = useRef(onDone);
  useEffect(() => {
    finished.current = onDone;
  });
  useEffect(() => {
    if (still) finished.current?.();
  }, [still]);
  if (still && kind === 'spark' && !reduce && !holdStill) return null;
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, overflow: 'hidden' }}
    >
      {still ? (
        // Separate image instances: a native recycled sheet can otherwise flash scaled to one cell when the
        // source and dimensions change together at the end of the animation.
        <Image
          key="still"
          recyclingKey={`${sheet ?? kind}:still`}
          source={asset.still}
          contentFit="contain"
          transition={0}
          cachePolicy="memory-disk"
          style={{ width: size, height: size }}
        />
      ) : (
        <Image
          key="sheet"
          recyclingKey={`${sheet ?? kind}:sheet`}
          source={asset.sheet}
          contentFit="fill"
          transition={0}
          cachePolicy="memory-disk"
          onLoad={() => setLoaded(sheet)}
          onError={() => setBroken(sheet)}
          style={{
            width: size * asset.columns,
            height: size * asset.rows,
            position: 'absolute',
            left: -(frame % asset.columns) * size,
            top: -Math.floor(frame / asset.columns) * size,
          }}
        />
      )}
    </View>
  );
}

export function AnimatedNumber({
  value,
  skip,
  style,
  fromCurrent = false,
  delayMs = 0,
  onLand,
}: {
  value: number;
  /** the number stands at its value: at once without motion, else when the count has arrived */
  onLand?: (value: number) => void;
  skip: boolean;
  /** wait for what is on its way into the number */
  delayMs?: number;
  fromCurrent?: boolean;
  style?: React.ComponentProps<typeof Text>['style'];
}) {
  const reduce = useGameplayReduceMotion();
  const [shown, setShown] = useState(fromCurrent ? value : 0);
  const lastFrame = useRef(shown);
  const animation = useRef(new Animated.Value(shown)).current;
  const land = useRef(onLand);
  land.current = onLand;
  useEffect(() => {
    if (reduce || skip) {
      lastFrame.current = value;
      land.current?.(value);
      return;
    }
    const start = fromCurrent ? lastFrame.current : 0;
    if (start === value) {
      setShown(value);
      land.current?.(value);
      return;
    }
    animation.setValue(start);
    const listener = animation.addListener(({ value: n }) => {
      lastFrame.current = n;
      setShown(Math.round(n));
    });
    const count = Animated.timing(animation, {
      toValue: value,
      delay: delayMs,
      duration: fromCurrent ? 360 : 600,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
      isInteraction: false,
    });
    count.start(({ finished }) => {
      if (finished) land.current?.(value);
    });
    return () => {
      count.stop();
      animation.removeListener(listener);
    };
  }, [animation, value, reduce, skip, fromCurrent, delayMs]);
  return <Text style={style}>{(reduce || skip ? value : shown).toLocaleString('zh-TW')}</Text>;
}

export const GOLD = stageChrome.gold;
