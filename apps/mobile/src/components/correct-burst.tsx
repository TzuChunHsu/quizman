/**
 * The player's answer effect (答題特效) over the stage for a right answer: the equipped one, or the built-in spark. It
 * plays once and leaves; with reduced motion a small still sits in the corner, so it never covers the words.
 */
import { StyleSheet, View } from 'react-native';
import { useEffect, useState } from 'react';
import { spriteOf } from '../lib/cosmetic-scenes.logic';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { useEquippedSprite } from './cosmetic-scenes';
import { PlaySprite, useGameplayReduceMotion } from './play-feedback';

/** Mount it with a new `key` for every right answer. */
export function CorrectBurst({
  size = 220,
  placement = 'middle',
  opponent,
  outfit,
}: {
  size?: number;
  placement?: 'middle' | 'left' | 'right';
  opponent?: boolean;
  outfit?: EquipmentArt;
}) {
  const own = useEquippedSprite('answer_effect');
  const effect = opponent ? spriteOf('answer_effect', outfit?.answer_effect, outfit?.cdn) : own;
  const reduce = useGameplayReduceMotion();
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (!reduce || placement === 'middle') return;
    const timer = setTimeout(() => setExpired(true), 850);
    return () => clearTimeout(timer);
  }, [reduce, placement]);
  if (expired || (opponent && !effect)) return null;
  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        s.overlay,
        placement === 'left' ? s.left : placement === 'right' ? s.right : reduce ? s.corner : s.middle,
      ]}
    >
      <PlaySprite kind="spark" size={reduce ? Math.min(52, Math.round(size)) : Math.round(size)} custom={effect} />
    </View>
  );
}

const s = StyleSheet.create({
  overlay: { zIndex: 4 },
  left: { alignItems: 'flex-start', justifyContent: 'center', paddingLeft: 5 },
  right: { alignItems: 'flex-end', justifyContent: 'center', paddingRight: 5 },
  middle: { alignItems: 'center', justifyContent: 'center' },
  corner: { alignItems: 'flex-end', justifyContent: 'flex-end', padding: 6 },
});
