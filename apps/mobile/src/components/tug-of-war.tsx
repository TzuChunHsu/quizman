/**
 * 拔河: each player's own animal on one rope. The strip between them is redrawn from mouth to mouth on every pose, so it
 * never comes loose. The knot sits where the scores are: both sides strain while a question is open, a lock-in is a
 * short tug, a reveal drags the loser across, and the clash at the knot flares with it. Dust kicks up under whoever is
 * being dragged. With reduced motion the animals hold one pose and only the position changes.
 */
import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { ropeShare } from '../lib/battle-stage.logic';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { RANK_UP_BURST } from '../lib/brand-art';
import { ROPE_STRIP, TUG_ROPE, tugPet, type TugPet } from '../lib/tug-pets';
import { poseAt, ropeLine, tugState } from '../lib/tug.logic';
import { DISPLAY_FONT } from '../theme';
import { useArenaMotion } from './ArenaMotion';

export type TugPull = { key: string; side: 'mine' | 'theirs' | 'both'; strength: 1 | 2 | 3 };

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

/** An animal straining on the spot, for the shop and the wardrobe. */
export function PetPreview({ outfit, size }: { outfit?: EquipmentArt; size: number }) {
  const motion = useArenaMotion();
  const tick = useTick(motion);
  return <PetPose pet={tugPet(outfit)} pose={poseAt('strain', tick)} size={size} />;
}

function useTick(on: boolean, every = 130) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setTick((n) => n + 1), every);
    return () => clearInterval(t);
  }, [on, every]);
  return tick;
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
  const pet = height * 1.32;
  // the pose art has air above and below the animal; the feet stand on the pit floor
  const petTop = height * 0.96 - pet * 0.9;
  const at = -(share - 0.5) * 2 * Math.min(width * 0.2, 76);
  const place = useRef(new Animated.Value(0)).current;
  const jolt = useRef(new Animated.Value(0)).current;
  const heat = useRef(new Animated.Value(0)).current;
  const burst = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!motion) {
      place.setValue(at);
      return;
    }
    const a = Animated.spring(place, { toValue: at, friction: 5, tension: 42, useNativeDriver: true });
    a.start();
    return () => a.stop();
  }, [at, motion, place]);
  // the struggle: the whole team creeps back and forth, faster on a multiplied question
  const creep = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!motion || !heave) {
      creep.setValue(0);
      heat.setValue(0);
      return;
    }
    const step = tenths > 10 ? 240 : 380;
    const way = (v: Animated.Value, to: readonly number[]) =>
      Animated.loop(
        Animated.sequence(
          to.map((toValue) =>
            Animated.timing(v, {
              toValue,
              duration: step,
              easing: Easing.inOut(Easing.quad),
              useNativeDriver: true,
              isInteraction: false,
            }),
          ),
        ),
      );
    const loop = Animated.parallel([way(creep, [1, -0.6, 0.5, -1, 0.2, 0]), way(heat, [1, 0.35, 0.8, 0.2])]);
    loop.start();
    return () => loop.stop();
  }, [creep, heat, heave, motion, tenths]);
  const played = useRef<string | undefined>(undefined);
  const key = pull?.key;
  const side = pull?.side;
  const strength = pull?.strength ?? 1;
  useEffect(() => {
    if (!key || played.current === key) return;
    played.current = key;
    if (!motion) return;
    const way = side === 'mine' ? -1 : side === 'theirs' ? 1 : 0;
    const far = 11 * strength;
    jolt.setValue(0);
    burst.setValue(0);
    const a = Animated.parallel([
      Animated.sequence([
        // the loser digs in for a moment, then gives way
        Animated.timing(jolt, { toValue: way * -4 || 5, duration: 90, useNativeDriver: true }),
        Animated.timing(jolt, { toValue: way * far || -5, duration: 110, useNativeDriver: true }),
        Animated.spring(jolt, { toValue: 0, friction: 3.4, tension: 90, useNativeDriver: true }),
      ]),
      Animated.timing(burst, {
        toValue: 1,
        duration: strength > 1 ? 720 : 360,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    ]);
    a.start();
    return () => a.stop();
  }, [burst, jolt, key, motion, side, strength]);

  const puller = pull && strength > 1 ? pull.side : null;
  const phase = { playing: heave, puller, share };
  const tick = useTick(motion && (heave || !!puller), tenths > 10 ? 95 : 125);
  const states = [tugState('mine', phase), tugState('theirs', phase)] as const;
  const poses = [poseAt(states[0], tick), poseAt(states[1], tick, 3)] as const;
  const pets = [tugPet(outfit), tugPet(rivalOutfit)] as const;
  const inset = -pet * 0.06;
  const a = pets[0].rope[poses[0]] ?? { x: 1, y: 0.5 };
  const b = pets[1].rope[poses[1]] ?? { x: 1, y: 0.5 };
  const rope = ropeLine(
    { x: inset + a.x * pet, y: petTop + a.y * pet },
    { x: width - inset - b.x * pet, y: petTop + b.y * pet },
  );
  const ropeHeight = ROPE_STRIP.height * pet;
  const shift = Animated.add(
    Animated.add(place, jolt),
    creep.interpolate({ inputRange: [-1, 1], outputRange: [-5, 5] }),
  );
  const hot = tenths >= 20 ? '#FF6A3C' : tenths > 10 ? '#FFB84A' : null;
  const clash = height * 1.5;
  return (
    <View
      style={[styles.pit, { height }, hot ? { borderColor: hot } : null]}
      onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      testID="tug-of-war"
    >
      <View style={[styles.half, styles.halfMine]} />
      <View style={[styles.half, styles.halfRival]} />
      <View style={[styles.floor, { height: height * 0.2 }]} />
      <View style={styles.line} />
      {width > 0 ? (
        <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ translateX: shift }] }]} pointerEvents="none">
          <View style={[styles.clash, { left: width / 2 - clash / 2, top: rope.top - clash / 2 }]}>
            <Animated.View
              style={{
                opacity: heat.interpolate({
                  inputRange: [0, 1],
                  outputRange: heave ? [0.2, hot ? 0.75 : 0.45] : [0, 0],
                }),
                transform: [{ scale: heat.interpolate({ inputRange: [0, 1], outputRange: [0.5, hot ? 0.82 : 0.66] }) }],
              }}
            >
              <Image source={RANK_UP_BURST} style={{ width: clash, height: clash }} accessible={false} />
            </Animated.View>
          </View>
          <Dust
            show={states[0] !== 'ready' && motion}
            tick={tick}
            left={pet * 0.1}
            top={height * 0.76}
            hard={states[0] === 'slip'}
          />
          <Dust
            show={states[1] !== 'ready' && motion}
            tick={tick + 2}
            left={width - pet * 0.1}
            top={height * 0.76}
            hard={states[1] === 'slip'}
            mirror
          />
          <View
            style={[
              styles.rope,
              {
                left: rope.left,
                top: rope.top - ropeHeight / 2,
                width: rope.length,
                height: ropeHeight,
                transform: [{ rotate: `${rope.turn}deg` }],
              },
            ]}
          >
            {[0, 1, 2].map((i) => (
              <Image
                key={i}
                source={TUG_ROPE}
                style={{ height: ropeHeight, width: ROPE_STRIP.width * pet }}
                contentFit="fill"
                transition={0}
                accessible={false}
              />
            ))}
          </View>
          <View style={{ position: 'absolute', left: inset, top: petTop }}>
            <PetPose pet={pets[0]} pose={poses[0]} size={pet} />
          </View>
          <View style={{ position: 'absolute', right: inset, top: petTop }}>
            <PetPose pet={pets[1]} pose={poses[1]} size={pet} mirror />
          </View>
          <View style={[styles.flag, { left: width / 2 - 6, top: rope.top - ropeHeight * 0.75 }]}>
            <View style={[styles.knot, { height: ropeHeight * 1.5 }]} />
            <View style={[styles.ribbon, { height: height * 0.24 }]} />
          </View>
          <Animated.View
            style={[
              styles.clash,
              {
                left: width / 2 - clash / 2,
                top: rope.top - clash / 2,
                opacity: burst.interpolate({ inputRange: [0, 0.12, 0.6, 1], outputRange: [0, 1, 0.6, 0] }),
                transform: [
                  { scale: burst.interpolate({ inputRange: [0, 1], outputRange: [0.35, strength > 1 ? 1.5 : 0.8] }) },
                  { rotate: burst.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '28deg'] }) },
                ],
              },
            ]}
          >
            <Image source={RANK_UP_BURST} style={{ width: clash, height: clash }} accessible={false} />
          </Animated.View>
        </Animated.View>
      ) : null}
      {hot ? (
        <Text style={[styles.hot, { backgroundColor: hot }]} accessible={false}>
          分數 ×{tenths / 10}
        </Text>
      ) : null}
    </View>
  );
}

/** Little clouds kicked up behind the hind paws; bigger while the animal is being dragged. */
function Dust({
  show,
  tick,
  left,
  top,
  hard,
  mirror,
}: {
  show: boolean;
  tick: number;
  left: number;
  top: number;
  hard: boolean;
  mirror?: boolean;
}) {
  if (!show) return null;
  const way = mirror ? 1 : -1;
  return (
    <>
      {[0, 1, 2].map((i) => {
        const age = ((tick + i * 2) % 6) / 6;
        const size = (hard ? 9 : 5) + age * (hard ? 15 : 8);
        return (
          <View
            key={i}
            style={{
              position: 'absolute',
              left: left + way * (age * 20 - 6) - size / 2 + i * 5 * way,
              top: top + 8 - age * 12 - size / 2,
              width: size,
              height: size,
              borderRadius: size / 2,
              backgroundColor: '#E9D9BC',
              opacity: (1 - age) * (hard ? 0.55 : 0.28),
            }}
          />
        );
      })}
    </>
  );
}

const styles = StyleSheet.create({
  pit: { borderRadius: 16, overflow: 'hidden', borderWidth: 1.5, borderColor: '#48628C', backgroundColor: '#1A2A47' },
  half: { position: 'absolute', top: 0, bottom: 0, width: '50%' },
  halfMine: { left: 0, backgroundColor: 'rgba(214, 96, 66, 0.30)' },
  halfRival: { right: 0, backgroundColor: 'rgba(74, 132, 226, 0.30)' },
  floor: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(8, 14, 28, 0.28)' },
  line: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: '50%',
    width: 2,
    marginLeft: -1,
    backgroundColor: '#FFFFFF66',
  },
  clash: { position: 'absolute' },
  rope: { position: 'absolute', flexDirection: 'row', overflow: 'hidden' },
  flag: { position: 'absolute', width: 12, alignItems: 'center' },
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
