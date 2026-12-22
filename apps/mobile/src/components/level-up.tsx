/**
 * The level-up moment. It plays wherever a player lands after a game (home, a result), for every reward level the
 * server still holds for them: the new level bursts open, the rewards are shown before they are taken, and the road to
 * the next ones follows. Closing it loses nothing; the home page keeps the reward until it is opened.
 */
import { Image } from 'expo-image';
import { useIsFocused } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Animated, Modal, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { RANK_UP_BURST } from '../lib/brand-art';
import { cue } from '../lib/feedback';
import { useDisplay } from '../state/display';
import { DISPLAY_FONT, font } from '../theme';
import { LevelRoad, PetThumb, useClaimLevels, useLevelRewards, type LevelTrack } from './level-rewards';
import { ResourceIcon } from './icons';
import { AnimatedNumber, useGameplayReduceMotion } from './play-feedback';
import { usePrizeWaiting } from './RewardChest';
import { Button } from './ui';

/** the highest level already celebrated in this session, per player and level */
const seen = new Set<string>();

export function LevelUpMoment({ user }: { user?: string }) {
  const data = useLevelRewards().data;
  const waiting = usePrizeWaiting();
  const [calm, setCalm] = useState(false);
  const [, redraw] = useState(0);
  const { claim } = useClaimLevels();
  // pages stay mounted under a match; only the one being looked at may celebrate
  const focused = useIsFocused();
  const open = data?.ready.filter((r) => !r.needsLink) ?? [];
  const key = `${user}:${data?.level}`;
  const due = !!user && open.length > 0 && !seen.has(key) && !waiting && focused;
  // let the page (and a reward chest that is closing) settle first
  useEffect(() => {
    setCalm(false);
    if (!due) return;
    const t = setTimeout(() => setCalm(true), 650);
    return () => clearTimeout(t);
  }, [due]);
  if (!due || !calm || !data) return null;
  const close = () => {
    seen.add(key);
    redraw((n) => n + 1);
  };
  return (
    <LevelUp
      track={{ ...data, ready: open }}
      onClose={close}
      onClaim={() => {
        close();
        void claim();
      }}
    />
  );
}

export function LevelUp({ track, onClose, onClaim }: { track: LevelTrack; onClose: () => void; onClaim: () => void }) {
  const names = useDisplay((x) => x.display.resources.displayNames);
  const reduce = useGameplayReduceMotion();
  // a short screen gives the medal less room, and the panel scrolls if it still does not fit
  const short = useWindowDimensions().height < 760;
  const burst = useRef(new Animated.Value(reduce ? 1 : 0)).current;
  const spin = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    cue('level_up');
    if (reduce) return;
    const a = Animated.spring(burst, { toValue: 1, friction: 4.5, tension: 70, useNativeDriver: true });
    const b = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 16000, useNativeDriver: true }));
    a.start();
    b.start();
    return () => {
      a.stop();
      b.stop();
    };
  }, [burst, reduce, spin]);
  const coins = track.ready.reduce((n, r) => n + r.coins, 0);
  const gems = track.ready.reduce((n, r) => n + r.gems, 0);
  const items = track.ready.flatMap((r) => (r.item ? [r.item] : []));
  return (
    <Modal transparent visible animationType={reduce ? 'none' : 'fade'} onRequestClose={onClose}>
      <ScrollView style={{ backgroundColor: '#040A16E8' }} contentContainerStyle={s.scrim} accessibilityViewIsModal>
        <View style={[s.stage, short && { height: 170, transform: [{ scale: 0.72 }] }]}>
          <Animated.View
            style={{
              position: 'absolute',
              transform: [
                { scale: burst },
                { rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) },
              ],
            }}
          >
            <Image source={RANK_UP_BURST} style={{ width: 340, height: 340 }} accessible={false} />
          </Animated.View>
          <Animated.View style={{ alignItems: 'center', transform: [{ scale: burst }] }}>
            <Text style={s.word} accessibilityRole="header">
              升級！
            </Text>
            <View style={s.medal} accessible accessibilityLabel={`等級 ${track.level}`}>
              <Text style={s.lv}>等級</Text>
              <Text style={s.number} adjustsFontSizeToFit numberOfLines={1}>
                {track.level}
              </Text>
            </View>
          </Animated.View>
        </View>
        <View style={s.panel}>
          <View style={s.gifts}>
            {coins ? <Gift label={names.coins} amount={coins} kind="coins" /> : null}
            {gems ? <Gift label={names.gems} amount={gems} kind="gems" /> : null}
            {items.map((i) => (
              <View key={i.itemId} style={[s.gift, s.giftItem]}>
                <PetThumb item={i} size={52} />
                <Text style={s.giftLabel} numberOfLines={1}>
                  {i.name}
                </Text>
              </View>
            ))}
          </View>
          <LevelRoad track={track} />
          <Button label="領取升級獎勵" onPress={onClaim} />
          <Button label="晚點再領" kind="quiet" compact onPress={onClose} />
        </View>
      </ScrollView>
    </Modal>
  );
}

function Gift({ label, amount, kind }: { label: string; amount: number; kind: 'coins' | 'gems' }) {
  return (
    <View style={s.gift} accessible accessibilityLabel={`${label} ${amount}`}>
      <ResourceIcon kind={kind} size={40} />
      <AnimatedNumber value={amount} skip={false} style={s.amount} />
    </View>
  );
}

const s = StyleSheet.create({
  scrim: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 18 },
  stage: { height: 260, alignItems: 'center', justifyContent: 'center' },
  word: {
    color: '#FFF3C4',
    fontFamily: DISPLAY_FONT,
    fontSize: 44,
    lineHeight: 56,
    textShadowColor: '#7A2A0C',
    textShadowRadius: 8,
    textShadowOffset: { width: 0, height: 2 },
  },
  medal: {
    width: 128,
    height: 128,
    borderRadius: 64,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFC93C',
    borderWidth: 6,
    borderColor: '#FFF1C2',
  },
  lv: { color: '#7A4300', fontFamily: DISPLAY_FONT, fontSize: 16, lineHeight: 20 },
  number: { color: '#4A2300', fontFamily: DISPLAY_FONT, fontSize: 58, lineHeight: 66, fontVariant: ['tabular-nums'] },
  panel: {
    alignSelf: 'stretch',
    maxWidth: 420,
    gap: 14,
    padding: 16,
    borderRadius: 26,
    backgroundColor: '#1B2D4E',
    borderWidth: 2,
    borderColor: '#5B86D6',
  },
  gifts: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  gift: {
    flex: 1,
    minWidth: 92,
    minHeight: 92,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    borderRadius: 18,
    backgroundColor: '#0F1D37',
  },
  giftItem: { backgroundColor: '#3A2C5E' },
  giftLabel: { color: '#FFFFFF', fontWeight: '800', fontSize: font.small, paddingHorizontal: 6 },
  amount: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 25, lineHeight: 31, fontVariant: ['tabular-nums'] },
});
