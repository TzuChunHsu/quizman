import { useEffect, useRef, useState } from 'react';
import { Animated, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { create } from 'zustand';
const chests = {
  common: require('../../assets/r4/reward-chest-common.webp'),
  mixed: require('../../assets/r4/reward-chest-mixed.webp'),
  gems: require('../../assets/r4/reward-chest-gems.webp'),
  coins: require('../../assets/r4/reward-chest-coins.webp'),
  spark: require('../../assets/r4/reward-chest-spark.webp'),
  bronze: require('../../assets/r4/ranked-chest-bronze.webp'),
  silver: require('../../assets/r4/ranked-chest-silver.webp'),
  gold: require('../../assets/r4/ranked-chest-gold.webp'),
};
import { stageChrome as ink } from '../lib/stage-chrome';
import { useGameplayReduceMotion } from './play-feedback';
import { ResourceIcon, type ResourceKind } from './icons';
import { useSession } from '../state/session';

type Prize = {
  tier?: 'bronze' | 'silver' | 'gold';
  text: string;
  resources: ResourceKind[];
  title: string;
  user?: string;
  done?: () => void;
};
const usePrizes = create<{ queue: Prize[] }>(() => ({ queue: [] }));
export function showPrize(
  text: string,
  paid: { tier?: Prize['tier']; coins?: number; credits?: number; gems?: number } = {},
  title = '獎勵已入帳',
  done?: () => void,
) {
  const resources: ResourceKind[] = [];
  if (paid.coins) resources.push('coins');
  if (paid.credits) resources.push('play_credit');
  if (paid.gems) resources.push('gems');
  const user = useSession.getState().me?.userId;
  usePrizes.setState((s) => ({ queue: [...s.queue, { text, resources, title, user, done, tier: paid.tier }] }));
}
export function RewardChest() {
  const user = useSession((s) => s.me?.userId);
  const prize = usePrizes((s) => s.queue[0]);
  const [opened, setOpened] = useState(false);
  const reduce = useGameplayReduceMotion();
  const scale = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!prize) return;
    if (prize.user !== user) {
      usePrizes.setState((s) => ({ queue: s.queue.slice(1) }));
      return;
    }
    setOpened(reduce);
    if (reduce) return;
    const timer = setTimeout(() => setOpened(true), 235);
    const anim = Animated.sequence([
      Animated.timing(scale, { toValue: 0.83, duration: 225, useNativeDriver: true }),
      Animated.spring(scale, { toValue: 1, speed: 15, bounciness: 13, useNativeDriver: true }),
    ]);
    anim.start();
    return () => {
      clearTimeout(timer);
      anim.stop();
      scale.setValue(1);
    };
  }, [prize, user, reduce, scale]);
  if (!prize || prize.user !== user) return null;
  const close = () => {
    usePrizes.setState((s) => ({ queue: s.queue.slice(1) }));
    if (prize.done) setTimeout(prize.done, 350);
  };
  const art =
    chests[
      prize.tier ??
        (prize.resources.length > 1
          ? 'mixed'
          : prize.resources.includes('coins')
            ? 'coins'
            : prize.resources.includes('gems')
              ? 'gems'
              : prize.resources.includes('play_credit')
                ? 'spark'
                : 'common')
    ];
  return (
    <Modal transparent visible animationType={reduce ? 'none' : 'fade'} onRequestClose={close}>
      <View
        style={{ flex: 1, backgroundColor: '#040913BF', alignItems: 'center', justifyContent: 'center', padding: 24 }}
      >
        <View
          style={{
            width: '100%',
            maxWidth: 340,
            maxHeight: '90%',
            backgroundColor: ink.panel,
            borderRadius: 24,
            borderWidth: 1,
            borderColor: ink.gold,
            padding: 20,
            gap: 12,
            alignItems: 'center',
          }}
        >
          <Text accessibilityRole="header" style={{ fontSize: 21, color: ink.gold, fontWeight: '900' }}>
            {prize.title}
          </Text>
          <ScrollView contentContainerStyle={{ alignItems: 'center', gap: 10 }}>
            <Animated.View style={{ height: 190, width: 210, alignItems: 'center', transform: [{ scale }] }}>
              <Image source={opened ? art : chests.common} contentFit="contain" style={{ width: 190, height: 190 }} />
            </Animated.View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {prize.resources.map((kind) => (
                <ResourceIcon key={kind} kind={kind} size={30} />
              ))}
            </View>
            <Text
              accessibilityLiveRegion="polite"
              style={{ textAlign: 'center', color: ink.ink, fontSize: 17, lineHeight: 26 }}
            >
              {prize.text}
            </Text>
          </ScrollView>
          <Pressable
            accessibilityRole="button"
            onPress={close}
            style={{ width: '100%', backgroundColor: ink.gold, padding: 14, borderRadius: 14 }}
          >
            <Text style={{ textAlign: 'center', fontWeight: '900', color: ink.shell }}>知道了</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}
