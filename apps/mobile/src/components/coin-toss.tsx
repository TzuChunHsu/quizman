/**
 * The deciding-leg coin toss (Owner 2026-12-23), in the middle of the stage. It has to feel fair, so it runs in three
 * steps both players can follow: first who gets which face, then one throw with an even spin, then the face that lies
 * up and who starts. The server fixes the face when the match is created and both phones play the same throw; nothing
 * here chooses anything. The faces are the two drawn sides of the 柯基幣.
 */
import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { CORGI_COIN } from '../lib/brand-art';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { coinSides, coinStep, COIN_FLIGHT_MS, type CoinStep } from '../lib/duel-motion.logic';
import { serverClock } from '../lib/api';
import { cue } from '../lib/feedback';
import { DISPLAY_FONT } from '../theme';
import { useGameplayReduceMotion } from './play-feedback';
import { PlayerFace } from './player-card';

const HALF_TURNS = 10;

export interface CoinTossProps {
  face: 'HEADS' | 'TAILS';
  /** the player who starts, as the face decided */
  winner: string;
  meId: string | undefined;
  opponentId: string;
  nameOf: (userId: string) => string;
  outfitOf?: (userId: string) => EquipmentArt | undefined;
  /** server time at which the coin lies still */
  landsAt: number;
}

export function CoinToss({ face, winner, meId, opponentId, nameOf, outfitOf, landsAt }: CoinTossProps) {
  const reduce = useGameplayReduceMotion();
  const sides = coinSides(face, winner, meId ?? '', opponentId);
  const [step, setStep] = useState<CoinStep>(() => coinStep(serverClock.now(), landsAt));
  const [size, setSize] = useState(140);
  const flight = useRef(new Animated.Value(step === 'landed' ? 1 : 0)).current;

  useEffect(() => {
    const now = serverClock.now();
    const timers: ReturnType<typeof setTimeout>[] = [];
    const land = () => {
      setStep('landed');
      cue('coin');
    };
    if (now >= landsAt) {
      flight.setValue(1);
      setStep('landed');
      return;
    }
    const start = Math.max(0, landsAt - COIN_FLIGHT_MS - now);
    timers.push(
      setTimeout(() => {
        setStep('flying');
        if (reduce) return;
        const left = Math.max(200, landsAt - serverClock.now());
        flight.setValue(1 - Math.min(1, left / COIN_FLIGHT_MS));
        Animated.timing(flight, {
          toValue: 1,
          duration: left,
          easing: Easing.linear,
          useNativeDriver: true,
          isInteraction: false,
        }).start();
      }, start),
      setTimeout(() => {
        flight.setValue(1);
        land();
      }, landsAt - now),
    );
    return () => timers.forEach(clearTimeout);
  }, [flight, landsAt, reduce]);

  // heads is up when the coin leaves the hand; an odd number of half turns leaves tails up
  const turns = 180 * (HALF_TURNS + (face === 'TAILS' ? 1 : 0));
  const spin = (from: number) =>
    flight.interpolate({ inputRange: [0, 1], outputRange: [`${from}deg`, `${from + turns}deg`] });
  const lift = flight.interpolate({
    inputRange: [0, 0.25, 0.5, 0.75, 0.94, 1],
    outputRange: [0, -size * 0.75, -size, -size * 0.75, 0, 0],
  });
  const grow = flight.interpolate({ inputRange: [0, 0.5, 0.94, 0.97, 1], outputRange: [1, 1.18, 1, 0.94, 1] });
  const landed = step === 'landed';
  const starter = winner === meId ? '你' : nameOf(winner);

  const side = (userId: string, up: 'HEADS' | 'TAILS', me: boolean) => {
    const won = landed && userId === winner;
    return (
      <View
        style={[s.side, me ? s.mine : s.theirs, landed && !won && { opacity: 0.45 }]}
        accessible
        accessibilityLabel={`${me ? '你' : nameOf(userId)}是${up === 'HEADS' ? '柯基頭' : '柯基屁股'}`}
      >
        <PlayerFace outfit={outfitOf?.(userId)} size={42} />
        <Text style={[s.sideName, won && s.sideWon]} numberOfLines={1}>
          {me ? '你' : nameOf(userId)}
        </Text>
        <View style={s.sideFace}>
          <Image source={up === 'HEADS' ? CORGI_COIN.heads : CORGI_COIN.tails} style={s.small} accessible={false} />
          <Text style={s.sideText}>{up === 'HEADS' ? '柯基頭' : '柯基屁股'}</Text>
        </View>
      </View>
    );
  };

  return (
    <View style={s.wrap} accessibilityLiveRegion="polite">
      <Text style={s.title} accessibilityRole="header">
        {landed ? `${face === 'HEADS' ? '柯基頭' : '柯基屁股'}！${starter}先答` : '擲柯基幣，決定誰先答'}
      </Text>
      <View
        style={s.air}
        onLayout={(e) => setSize(Math.max(84, Math.min(168, Math.round(e.nativeEvent.layout.height * 0.46))))}
      >
        <View style={[s.shadow, { width: size * 0.8 }]} />
        <Animated.View style={{ transform: [{ translateY: lift }, { scale: grow }] }}>
          {(['HEADS', 'TAILS'] as const).map((f) => (
            <Animated.View
              key={f}
              style={[
                f === 'TAILS' && StyleSheet.absoluteFill,
                {
                  backfaceVisibility: 'hidden',
                  transform: [{ perspective: 700 }, { rotateX: spin(f === 'HEADS' ? 0 : 180) }],
                },
              ]}
            >
              {/* the lower side is drawn turned over, so it lies the right way up when it lands on top */}
              <Image
                source={f === 'HEADS' ? CORGI_COIN.heads : CORGI_COIN.tails}
                style={{ width: size, height: size }}
                contentFit="contain"
                accessible={false}
              />
            </Animated.View>
          ))}
        </Animated.View>
      </View>
      <Text style={s.note}>正反面由伺服器擲出，你和對手看到的是同一枚</Text>
      <View style={s.sides}>
        {meId ? side(meId, sides.mine, true) : null}
        {side(opponentId, sides.theirs, false)}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingTop: 14 },
  title: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 27, lineHeight: 36, textAlign: 'center' },
  air: { flex: 1, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'flex-end', paddingBottom: 14 },
  shadow: { position: 'absolute', bottom: 4, height: 12, borderRadius: 50, backgroundColor: 'rgba(4,10,60,0.55)' },
  sides: { flexDirection: 'row', alignSelf: 'stretch', borderTopWidth: 5, borderTopColor: '#7F4905' },
  side: { flex: 1, alignItems: 'center', gap: 4, paddingVertical: 12, paddingHorizontal: 6 },
  mine: { backgroundColor: '#C4243A', backgroundImage: 'linear-gradient(180deg, #F0505C, #CB2238)' },
  theirs: { backgroundColor: '#2C5CD0', backgroundImage: 'linear-gradient(180deg, #5088FB, #2C60DD)' },
  sideName: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 18, maxWidth: '100%' },
  sideFace: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  small: { width: 34, height: 34 },
  sideText: { color: '#FFFFFF', fontSize: 17, fontFamily: DISPLAY_FONT },
  sideWon: { color: '#FFE27A' },
  note: { color: '#DCE6FF', fontSize: 14, fontFamily: DISPLAY_FONT, textAlign: 'center' },
});
