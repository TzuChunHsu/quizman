/**
 * The player's answer effect (答題特效) over the stage for a right answer: the equipped one, or the built-in spark. It
 * plays once and leaves; with reduced motion a small still sits in the corner, so it never covers the words.
 */
import { StyleSheet, View } from 'react-native';
import { useEquippedSprite } from './cosmetic-scenes';
import { PlaySprite, useGameplayReduceMotion } from './play-feedback';

/** Mount it with a new `key` for every right answer. */
export function CorrectBurst({ size = 220 }: { size?: number }) {
  const effect = useEquippedSprite('answer_effect');
  const reduce = useGameplayReduceMotion();
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, reduce ? s.corner : s.middle]}>
      <PlaySprite kind="spark" size={reduce ? 52 : Math.round(size)} custom={effect} />
    </View>
  );
}

const s = StyleSheet.create({
  middle: { alignItems: 'center', justifyContent: 'center' },
  corner: { alignItems: 'flex-end', justifyContent: 'flex-end', padding: 6 },
});
