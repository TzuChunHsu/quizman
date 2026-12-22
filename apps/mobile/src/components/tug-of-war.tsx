/**
 * 拔河: each player's own animal on one rope of fixed length. A small simulation (lib/tug.logic.ts) moves the knot and
 * picks the poses, so an animal only strains when the rope really moves its way. The rope is one piece from mouth to
 * mouth, drawn behind both animals, and shivers when they pull. With reduced motion the animals hold one pose and only
 * the position changes.
 */
import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { STAGE_DEFAULT } from '../lib/battle-art';
import { ropeShare } from '../lib/battle-stage.logic';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { RANK_UP_BURST } from '../lib/brand-art';
import { ROPE_STRIP, TUG_ROPE, tugPet, type TugPet } from '../lib/tug-pets';
import { hitTug, ropeSegments, stepTug, TUG_START, tugPose, type TugPhase, type TugWorld } from '../lib/tug.logic';
import { DISPLAY_FONT } from '../theme';
import { useArenaMotion } from './ArenaMotion';

export type TugPull = { key: string; side: 'mine' | 'theirs' | 'both'; strength: 1 | 2 | 3 };

const FRAME_MS = 42;
/** the ground line of every pose, as a share of the pose */
const FEET = 462 / 512;

/** One pose of an animal's strip. */
export function PetPose({ pet, pose, size, mirror }: { pet: TugPet; pose: number; size: number; mirror?: boolean }) {
  return (
    <View style={{ width: size, height: size, overflow: 'hidden', transform: mirror ? [{ scaleX: -1 }] : undefined }}>
      <Image
        source={pet.source}
        style={{ position: 'absolute', left: -pose * size, top: 0, width: size * 8, height: size }}
        contentFit="fill"
        transition={0}
        accessible={false}
      />
    </View>
  );
}

/** An animal standing ready, for the wardrobe's full look. */
export function PetPreview({ outfit, size }: { outfit?: EquipmentArt; size: number }) {
  return <PetPose pet={tugPet(outfit)} pose={0} size={size} />;
}

export function TugOfWar({
  mine,
  theirs,
  label,
  pull,
  heave,
  tenths = 10,
  height = 104,
  outfit,
  rivalOutfit,
}: {
  mine: number;
  theirs: number;
  label: string;
  /** the latest event; a new key plays it once */
  pull?: TugPull | null;
  /** both sides strain while a question is open */
  heave: boolean;
  /** score multiplier of this question; the pit lights up on a climax question */
  tenths?: number;
  height?: number;
  outfit?: EquipmentArt;
  rivalOutfit?: EquipmentArt;
}) {
  const motion = useArenaMotion();
  const [width, setWidth] = useState(0);
  const share = ropeShare(mine, theirs);
  const rest = -(share - 0.5) * 2 * Math.min(width * 0.13, 58);
  const hot = tenths > 10;
  const phase: TugPhase = heave ? 'heave' : pull ? 'result' : 'ready';

  const world = useRef<TugWorld>(TUG_START);
  const [w, show] = useState<TugWorld>(TUG_START);
  const live = useRef({ rest, phase, hot });
  live.current = { rest, phase, hot };
  const moving = motion && phase !== 'ready';
  useEffect(() => {
    if (!moving) return;
    let last = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      const dt = Math.min(0.08, (now - last) / 1000);
      last = now;
      const l = live.current;
      world.current = stepTug(world.current, dt, l.rest, l.phase, l.hot);
      show(world.current);
    }, FRAME_MS);
    return () => clearInterval(timer);
  }, [moving]);
  const played = useRef<string | undefined>(undefined);
  const key = pull?.key;
  const side = pull?.side;
  const strength = pull?.strength ?? 1;
  useEffect(() => {
    if (!key || !side || played.current === key) return;
    played.current = key;
    if (motion) world.current = hitTug(world.current, side, strength);
  }, [key, motion, side, strength]);

  const now = motion ? w : { ...TUG_START, x: rest };
  const size = height * 1.3;
  const top = height * 0.95 - size * FEET;
  const pets = [tugPet(outfit), tugPet(rivalOutfit, true)] as const;
  const poses = [tugPose('mine', now, phase, hot), tugPose('theirs', now, phase, hot)] as const;
  const grips = [pets[0].grip[poses[0]] ?? HOLD, pets[1].grip[poses[1]] ?? HOLD] as const;
  // the rope's length never changes, so the animals follow the knot
  const half = Math.max(24, Math.min(190, width / 2 - 2 - size * 0.76));
  const knot = { x: width / 2 + now.x, y: 0 };
  const a = { x: knot.x - half, y: top + grips[0].y * size };
  const b = { x: knot.x + half, y: top + grips[1].y * size };
  knot.y = (a.y + b.y) / 2;
  const thick = ROPE_STRIP.height * size;
  const strip = ROPE_STRIP.width * size;
  const rope = ropeSegments(a, b, {
    shake: moving ? now.shake + (heave ? 0.5 : 0) : 0,
    sag: phase === 'ready' ? 7 : 0,
    t: now.t,
  });
  const flash = strength > 1 && phase === 'result' ? Math.max(0, 1 - now.since / 0.7) : 0;
  const glow = height * 1.5;
  const heat = tenths >= 20 ? '#FF6A3C' : hot ? '#FFB84A' : null;
  return (
    <View
      style={[styles.pit, { height }, heat ? { borderColor: heat } : null]}
      onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      testID="tug-of-war"
    >
      <Image
        source={STAGE_DEFAULT}
        style={styles.back}
        contentFit="cover"
        contentPosition="bottom"
        accessible={false}
      />
      <View style={[styles.half, styles.halfMine]} />
      <View style={[styles.half, styles.halfRival]} />
      <View style={[styles.floor, { height: height * 0.24 }]} />
      <View style={[styles.line, { height: height * 0.24 }]} />
      {width > 0 ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <Paws at={a.x - grips[0].x * size + size * 0.16} way={-1} top={height * 0.93} w={now} on={poses[0] === 5} />
          <Paws at={b.x + grips[1].x * size - size * 0.16} way={1} top={height * 0.93} w={now} on={poses[1] === 5} />
          {rope.map((p, i) => (
            <View
              key={i}
              style={{
                position: 'absolute',
                left: p.left - 0.6,
                top: p.top - thick / 2,
                width: p.length + 1.2,
                height: thick,
                overflow: 'hidden',
                transform: [{ rotate: `${p.turn}deg` }],
              }}
            >
              <Image
                source={TUG_ROPE}
                style={{ position: 'absolute', left: -(strip / 2 + p.along), top: 0, width: strip, height: thick }}
                contentFit="fill"
                transition={0}
                accessible={false}
              />
            </View>
          ))}
          <View style={{ position: 'absolute', left: a.x - grips[0].x * size, top }}>
            <PetPose pet={pets[0]} pose={poses[0]} size={size} />
          </View>
          <View style={{ position: 'absolute', left: b.x - (1 - grips[1].x) * size, top }}>
            <PetPose pet={pets[1]} pose={poses[1]} size={size} mirror />
          </View>
          <View
            style={[
              styles.flag,
              {
                left: knot.x - 6,
                top: knot.y - thick * 0.7,
                transform: [{ rotate: `${Math.max(-26, Math.min(26, -now.v * 0.28))}deg` }],
              },
            ]}
          >
            <View style={[styles.knot, { height: thick * 1.4 }]} />
            <View style={[styles.ribbon, { height: height * 0.2 }]} />
          </View>
          {flash > 0 ? (
            <View
              style={{
                position: 'absolute',
                left: knot.x - glow / 2,
                top: knot.y - glow / 2,
                opacity: flash,
                transform: [{ scale: 1.35 - flash }, { rotate: `${now.since * 40}deg` }],
              }}
            >
              <Image source={RANK_UP_BURST} style={{ width: glow, height: glow }} accessible={false} />
            </View>
          ) : null}
        </View>
      ) : null}
      {heat ? (
        <Text style={[styles.hot, { backgroundColor: heat }]} accessible={false}>
          分數 ×{tenths / 10}
        </Text>
      ) : null}
    </View>
  );
}
const HOLD = { x: 0.76, y: 0.5 };

/** Little clouds under an animal that is being dragged. */
function Paws({ at, way, top, w, on }: { at: number; way: 1 | -1; top: number; w: TugWorld; on: boolean }) {
  if (!on) return null;
  return [0, 1, 2].map((i) => {
    const age = (w.t * 2.2 + i / 3) % 1;
    const size = 7 + age * 14;
    return (
      <View
        key={i}
        style={{
          position: 'absolute',
          left: at + way * age * 22 - size / 2,
          top: top - age * 12 - size / 2,
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: '#E9D9BC',
          opacity: (1 - age) * 0.5,
        }}
      />
    );
  });
}

const styles = StyleSheet.create({
  pit: { borderRadius: 16, overflow: 'hidden', borderWidth: 1.5, borderColor: '#48628C', backgroundColor: '#1A2A47' },
  back: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 260 },
  half: { position: 'absolute', top: 0, bottom: 0, width: '50%' },
  halfMine: { left: 0, backgroundColor: 'rgba(196, 84, 58, 0.34)' },
  halfRival: { right: 0, backgroundColor: 'rgba(62, 120, 214, 0.36)' },
  floor: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(8, 14, 28, 0.34)' },
  line: {
    position: 'absolute',
    bottom: 0,
    left: '50%',
    width: 4,
    marginLeft: -2,
    backgroundColor: '#FFFFFFB8',
  },
  flag: { position: 'absolute', width: 12, alignItems: 'center', transformOrigin: 'top' },
  knot: { width: 9, borderRadius: 4, backgroundColor: '#FFD98A', borderWidth: 1, borderColor: '#6B3D10' },
  ribbon: { width: 8, backgroundColor: '#D9472F', borderBottomLeftRadius: 4, borderBottomRightRadius: 4 },
  hot: {
    position: 'absolute',
    top: 5,
    alignSelf: 'center',
    color: '#3A1A00',
    fontFamily: DISPLAY_FONT,
    fontSize: 13,
    paddingHorizontal: 9,
    paddingVertical: 1,
    borderRadius: 9,
    overflow: 'hidden',
  },
});
