/** One achievement badge: the frame of its difficulty, the emblem in its face, and a light across the two highest. */
import { Image } from 'expo-image';
import { memo, useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { BADGE_FRAME, BADGE_SHINE, badgeEmblem } from '../lib/badge-art';
import { badgeCount } from '../lib/badge.logic';
import type { AchievementView } from '../lib/record.logic';
import { DISPLAY_FONT } from '../theme';
import { LEAN } from './block';
import { useGameplayReduceMotion } from './play-feedback';

type Rarity = AchievementView['rarity'];
/** The round face of each frame, as shares of its picture: centre height and diameter. */
const FACE: Record<Rarity, { y: number; size: number; back: string }> = {
  common: { y: 0.469, size: 0.524, back: '#5B3A22' },
  rare: { y: 0.469, size: 0.522, back: '#14315C' },
  epic: { y: 0.47, size: 0.466, back: '#35165E' },
  legendary: { y: 0.475, size: 0.488, back: '#6B1E16' },
};
/** the picture against the asked size: a plain coin fills it, crowns, wings and rays reach past it */
const SPREAD = 1.3;
const STEPS = 12;

export const AchievementBadge = memo(function AchievementBadge({
  a,
  size,
  locked = false,
  secret = false,
  onDisplay,
}: {
  a: { id: string; category: string; rarity: Rarity };
  size: number;
  /** not earned yet: dimmed */
  locked?: boolean;
  /** a hidden achievement nobody has earned: a question mark instead of the emblem */
  secret?: boolean;
  onDisplay?: () => void;
}) {
  const full = size * SPREAD;
  const f = FACE[a.rarity];
  const face = full * f.size;
  const emblem = face * 0.86;
  const at = { left: (full - face) / 2, top: full * f.y - face / 2 };
  const count = secret ? null : badgeCount(a.id);
  const plate = Math.max(13, Math.round(size * 0.25));
  const shine = !locked && (a.rarity === 'epic' || a.rarity === 'legendary');
  return (
    <View style={{ width: size, height: size, opacity: locked ? 0.5 : 1 }} pointerEvents="none">
      <View
        style={{ position: 'absolute', left: (size - full) / 2, top: (size - full) / 2, width: full, height: full }}
      >
        <View
          style={{
            position: 'absolute',
            ...at,
            width: face,
            height: face,
            borderRadius: face / 2,
            backgroundColor: f.back,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {secret ? (
            <Text allowFontScaling={false} style={{ color: '#FFE9B8', fontFamily: DISPLAY_FONT, fontSize: face * 0.6 }}>
              ?
            </Text>
          ) : (
            <Image
              source={badgeEmblem(a)}
              style={{ width: emblem, height: emblem }}
              contentFit="contain"
              accessible={false}
              onDisplay={onDisplay}
            />
          )}
        </View>
        <Image
          source={BADGE_FRAME[a.rarity]}
          style={{ position: 'absolute', width: full, height: full }}
          contentFit="contain"
          accessible={false}
        />
        {shine ? <Shine size={face} left={at.left} top={at.top} /> : null}
      </View>
      {count ? (
        // its number stands over the lower rim, so two badges are never the same
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: -plate * 0.12, alignItems: 'center' }}>
          <View style={{ height: plate, paddingHorizontal: plate * 0.42, justifyContent: 'center' }}>
            <View
              style={[
                StyleSheet.absoluteFill,
                LEAN,
                {
                  borderRadius: plate * 0.2,
                  backgroundColor: '#FFD24A',
                  borderBottomWidth: 2,
                  borderBottomColor: '#9C5600',
                },
              ]}
            />
            <Text
              allowFontScaling={false}
              style={{ color: '#4A2300', fontFamily: DISPLAY_FONT, fontSize: plate * 0.7, lineHeight: plate * 0.95 }}
            >
              {count}
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  );
});

/** The light crosses the face once every few seconds. */
function Shine({ size, left, top }: { size: number; left: number; top: number }) {
  const reduce = useGameplayReduceMotion();
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduce) return;
    const sweep = Animated.loop(
      Animated.sequence([
        Animated.timing(phase, { toValue: 1, duration: 900, easing: Easing.linear, useNativeDriver: true }),
        Animated.delay(3200),
      ]),
    );
    sweep.start();
    return () => sweep.stop();
  }, [phase, reduce]);
  if (reduce) return null;
  // one step per frame of the strip: hold a frame, then jump to the next
  const inputRange: number[] = [];
  const outputRange: number[] = [];
  for (let i = 0; i < STEPS; i++) {
    inputRange.push(i / STEPS, (i + 0.999) / STEPS);
    outputRange.push(-i * size, -i * size);
  }
  return (
    <View
      style={{ position: 'absolute', left, top, width: size, height: size, borderRadius: size / 2, overflow: 'hidden' }}
    >
      <Animated.View
        style={{
          width: size * STEPS,
          height: size,
          transform: [{ translateX: phase.interpolate({ inputRange, outputRange, extrapolate: 'clamp' }) }],
        }}
      >
        <Image
          source={BADGE_SHINE}
          style={{ width: size * STEPS, height: size }}
          contentFit="fill"
          accessible={false}
        />
      </Animated.View>
    </View>
  );
}
