/** The corgi that hosts 逛三園: it listens while a player thinks, cheers an accepted answer, and wonders with you. */
import { useEffect, useRef, useState } from 'react';
import { Animated, View } from 'react-native';
import { Image } from 'expo-image';
import { hostPose, type HostPose } from '../lib/survival.logic';
import { useGameplayReduceMotion } from './play-feedback';
import { useRemaining } from './QuestionView';

const ART: Record<HostPose, number> = {
  listen: require('../../assets/r8/host-listen.webp') as number,
  cheer: require('../../assets/r8/host-cheer.webp') as number,
  puzzled: require('../../assets/r8/host-puzzled.webp') as number,
};
const CHEER_MS = 1800;

export function TripHost({
  size,
  accepted,
  deadline,
  refused,
}: {
  size: number;
  /** how many answers counted so far; a new one starts the cheer */
  accepted: number;
  /** the end of the running turn, or null when nobody is on the clock */
  deadline: string | number | null;
  /** my last answer was turned down */
  refused: boolean;
}) {
  const [seen, setSeen] = useState(accepted);
  const cheering = accepted > seen;
  useEffect(() => {
    if (!cheering) return;
    const t = setTimeout(() => setSeen(accepted), CHEER_MS);
    return () => clearTimeout(t);
  }, [accepted, cheering]);
  const left = useRemaining(deadline ?? 0, deadline !== null);
  const pose = hostPose({ cheering, refused, left: deadline === null ? null : left });
  const reduce = useGameplayReduceMotion();
  const hop = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduce) return;
    hop.setValue(pose === 'cheer' ? 0.86 : 0.96);
    const a = Animated.spring(hop, { toValue: 1, friction: 4, tension: 160, useNativeDriver: true });
    a.start();
    return () => a.stop();
  }, [hop, pose, reduce]);
  return (
    <View pointerEvents="none" style={{ alignItems: 'center' }} accessible={false} testID={`trip-host-${pose}`}>
      <Animated.View style={{ width: size, height: size, transformOrigin: '50% 100%', transform: [{ scale: hop }] }}>
        {/* all three stay mounted, so a change of pose never shows an empty seat */}
        {(Object.keys(ART) as HostPose[]).map((k) => (
          <Image
            key={k}
            source={ART[k]}
            style={{ position: 'absolute', width: size, height: size, opacity: k === pose ? 1 : 0 }}
            contentFit="contain"
          />
        ))}
      </Animated.View>
    </View>
  );
}
