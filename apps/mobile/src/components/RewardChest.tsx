/**
 * The reward dialog. One queue for the whole app, so a chest never fights another window. Each thing received gets
 * its own row (picture, name, amount), and a win, a draw and a loss look different: a win opens on gold with the
 * medal corgi, a loss is a small consolation on slate. Amounts are always the server's receipt.
 */
import { useEffect, useRef, useState } from 'react';
import { Animated, Modal, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { create } from 'zustand';
import { CORGI_POSE, RANK_UP_BURST } from '../lib/brand-art';
import { cue } from '../lib/feedback';
import { stageChrome as ink } from '../lib/stage-chrome';
import { prizeCaption } from '../lib/prize.logic';
import { useDisplay } from '../state/display';
import { useSession } from '../state/session';
import { DISPLAY_FONT } from '../theme';
import { Icon, ResourceIcon, type ResourceKind } from './icons';
import { AnimatedNumber, useGameplayReduceMotion } from './play-feedback';
import { CutPanel, LeanTag } from './block';
import { Button } from './ui';

const CHEST = {
  common: require('../../assets/r4/reward-chest-common.webp'),
  mixed: require('../../assets/r4/reward-chest-mixed.webp'),
  gems: require('../../assets/r4/reward-chest-gems.webp'),
  coins: require('../../assets/r4/reward-chest-coins.webp'),
  spark: require('../../assets/r4/reward-chest-spark.webp'),
};
/** Ranked chests, closed and open. The repeating chest has its own violet pair. */
export const RANKED_CHEST = {
  bronze: {
    closed: require('../../assets/r4/ranked-chest-bronze.webp') as number,
    open: require('../../assets/stage/chest-bronze-open.webp') as number,
  },
  silver: {
    closed: require('../../assets/r4/ranked-chest-silver.webp') as number,
    open: require('../../assets/stage/chest-silver-open.webp') as number,
  },
  gold: {
    closed: require('../../assets/r4/ranked-chest-gold.webp') as number,
    open: require('../../assets/stage/chest-gold-open.webp') as number,
  },
  repeat: {
    closed: require('../../assets/r5/chest-repeat-closed.webp') as number,
    open: require('../../assets/r5/chest-repeat-open.webp') as number,
  },
};
const MOOD_ART = {
  win: require('../../assets/r4/ranked-first-win.webp'),
  draw: CORGI_POSE.resultDraw,
  lose: CORGI_POSE.resultDefeat,
};
const MEDAL = require('../../assets/r4/ranked-medal.webp');

export type PrizeMood = 'win' | 'draw' | 'lose';
interface Paid {
  coins?: number;
  credits?: number;
  gems?: number;
  xp?: number;
  medals?: number;
}
interface PrizeLook {
  mood?: PrizeMood;
  chest?: keyof typeof RANKED_CHEST;
  /** one line under the rows, e.g. how far the next chest is */
  note?: string;
  /** the daily chest paid its 柯基幣 this many times over */
  times?: number;
  /** let the page under it finish counting first */
  waitMs?: number;
}
type Prize = PrizeLook & {
  id: number;
  /** the server has not answered yet: the chest shakes and stays shut */
  waiting?: boolean;
  at: number;
  text: string;
  paid: Paid;
  title: string;
  user?: string;
  done?: () => void;
};
let lastId = 0;
const usePrizes = create<{ queue: Prize[] }>(() => ({ queue: [] }));

/** iOS drops a second native modal while the first is still sliding away, so a prize waits for that. */
const SETTLE_MS = Platform.OS === 'ios' ? 420 : 60;

export function showPrize(
  text: string,
  paid: Paid = {},
  title = '獎勵已入帳',
  done?: () => void,
  look: PrizeLook = {},
) {
  const user = useSession.getState().me?.userId;
  usePrizes.setState((s) => ({
    queue: [
      ...s.queue,
      { ...look, id: ++lastId, text, paid, title, user, done, at: Date.now() + Math.max(SETTLE_MS, look.waitMs ?? 0) },
    ],
  }));
}

/**
 * Opens the dialog on the tap, with a chest that shakes until the server's receipt is here. The wait for the server is
 * the drum roll, and what the chest holds is still only what the server paid. Every claim must end in `show` or `drop`.
 */
export function openPrize(title = '打開中…') {
  const id = ++lastId;
  const user = useSession.getState().me?.userId;
  usePrizes.setState((s) => ({ queue: [...s.queue, { id, waiting: true, text: '', paid: {}, title, user, at: 0 }] }));
  return {
    show: (text: string, paid: Paid, shownTitle = '獎勵已入帳', look: PrizeLook = {}) =>
      usePrizes.setState((s) => ({
        queue: s.queue.map((p) => (p.id === id ? { ...p, ...look, waiting: false, text, paid, title: shownTitle } : p)),
      })),
    drop: () => usePrizes.setState((s) => ({ queue: s.queue.filter((p) => p.id !== id) })),
  };
}

/** Whether a reward dialog is open or about to open; other celebrations wait for it. */
export const usePrizeWaiting = () => usePrizes((s) => s.queue.length > 0);

function chestFor(paid: Paid) {
  const kinds = [paid.coins, paid.credits, paid.gems].filter(Boolean).length;
  if (kinds > 1) return CHEST.mixed;
  if (paid.coins) return CHEST.coins;
  if (paid.gems) return CHEST.gems;
  if (paid.credits) return CHEST.spark;
  return CHEST.common;
}

function RewardRow({
  kind,
  label,
  amount,
  times,
  delay,
}: {
  kind: ResourceKind | 'xp' | 'medal';
  label: string;
  amount: number;
  times?: number;
  delay: number;
}) {
  const reduce = useGameplayReduceMotion();
  const enter = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduce) {
      enter.setValue(1);
      return;
    }
    const a = Animated.spring(enter, { toValue: 1, delay, speed: 16, bounciness: 9, useNativeDriver: true });
    a.start();
    return () => a.stop();
  }, [delay, enter, reduce]);
  return (
    <Animated.View
      accessible
      accessibilityLabel={`${label}加 ${amount}`}
      style={[
        styles.row,
        {
          opacity: enter,
          transform: [{ scale: enter.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1] }) }],
        },
      ]}
    >
      <View style={styles.rowArt}>
        {kind === 'xp' ? (
          <Icon name="xp" size={36} />
        ) : kind === 'medal' ? (
          <Image source={MEDAL} style={{ width: 36, height: 36 }} contentFit="contain" accessible={false} />
        ) : (
          <ResourceIcon kind={kind} size={34} />
        )}
      </View>
      <Text style={[styles.rowLabel, times ? { flexGrow: 0, flexShrink: 0, flexBasis: 'auto' } : null]}>{label}</Text>
      {times ? (
        <View style={{ flex: 1, alignItems: 'flex-start' }}>
          <LeanTag text={`×${times}`} tone="red" size={20} />
        </View>
      ) : null}
      <Text style={styles.rowPlus}>+</Text>
      <AnimatedNumber value={amount} skip={false} style={styles.rowAmount} />
    </Animated.View>
  );
}

export function RewardChest() {
  const user = useSession((s) => s.me?.userId);
  const prize = usePrizes((s) => s.queue[0]);
  const names = useDisplay((s) => s.display.resources.displayNames);
  const [ready, setReady] = useState<number | null>(null);
  const [opened, setOpened] = useState(false);
  const reduce = useGameplayReduceMotion();
  const scale = useRef(new Animated.Value(1)).current;
  const spin = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!prize) return;
    if (prize.user !== user) {
      usePrizes.setState((s) => ({ queue: s.queue.slice(1) }));
      return;
    }
    setOpened(false);
    const timer = setTimeout(() => setReady(prize.id), Math.max(0, prize.at - Date.now()));
    return () => clearTimeout(timer);
    // the receipt changes the prize, not which prize it is
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prize?.id, prize?.at, user]);
  const shown = !!prize && ready === prize.id;
  const waiting = !!prize?.waiting;
  useEffect(() => {
    if (!shown || !waiting || reduce) return;
    const rattle = Animated.loop(
      Animated.sequence(
        [0.97, 1.03, 0.98, 1.02, 1].map((toValue) =>
          Animated.timing(scale, { toValue, duration: 85, useNativeDriver: true, isInteraction: false }),
        ),
      ),
    );
    rattle.start();
    return () => rattle.stop();
  }, [shown, waiting, reduce, scale]);
  useEffect(() => {
    if (!shown || waiting) return;
    if (reduce) {
      setOpened(true);
      return;
    }
    const timer = setTimeout(() => {
      setOpened(true);
      cue('gift_open');
      if ((prize?.times ?? 1) > 1) cue('level_up');
    }, 420);
    // the chest shakes harder and harder, then bursts open
    const shake = Animated.sequence([
      ...[0.96, 1.03, 0.93, 1.06, 0.86].map((toValue) =>
        Animated.timing(scale, { toValue, duration: 80, useNativeDriver: true }),
      ),
      Animated.spring(scale, { toValue: 1, speed: 13, bounciness: 18, useNativeDriver: true }),
    ]);
    shake.start();
    const rays = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 14000, useNativeDriver: true }));
    rays.start();
    return () => {
      clearTimeout(timer);
      shake.stop();
      rays.stop();
      scale.setValue(1);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, waiting, reduce, scale, spin]);
  if (!prize || !shown || prize.user !== user) return null;
  const close = () => {
    if (prize.waiting) return;
    setReady(null);
    usePrizes.setState((s) => ({ queue: s.queue.slice(1).map((p) => ({ ...p, at: Date.now() + SETTLE_MS })) }));
    if (prize.done) setTimeout(prize.done, SETTLE_MS);
  };
  const { paid, mood, chest } = prize;
  const rows = (
    [
      { kind: 'coins', label: names.coins, amount: paid.coins ?? 0 },
      { kind: 'gems', label: names.gems, amount: paid.gems ?? 0 },
      { kind: 'play_credit', label: names.play_credit, amount: paid.credits ?? 0 },
      { kind: 'medal', label: '排位勳章', amount: paid.medals ?? 0 },
      { kind: 'xp', label: '經驗值', amount: paid.xp ?? 0 },
    ] as const
  ).filter((r) => r.amount > 0);
  const quiet = mood === 'lose';
  const art = chest
    ? RANKED_CHEST[chest][opened ? 'open' : 'closed']
    : mood
      ? MOOD_ART[mood]
      : opened
        ? chestFor(paid)
        : CHEST.common;
  const caption = rows.length ? prizeCaption(prize.text, Object.values(names)) : prize.text;
  const size = quiet ? 118 : 172;
  return (
    <Modal transparent visible animationType={reduce ? 'none' : 'fade'} onRequestClose={close}>
      <View style={styles.scrim}>
        <CutPanel gold={!quiet} cut={24} style={styles.panel}>
          <Text accessibilityRole="header" style={[styles.title, quiet && styles.titleQuiet]}>
            {/* the luck is a surprise until the lid is open */}
            {prize.times && prize.times > 1 && !opened ? '開寶箱！' : prize.title}
          </Text>
          <ScrollView contentContainerStyle={styles.content}>
            <View style={{ height: size, alignItems: 'center', justifyContent: 'center' }}>
              {quiet || !opened ? null : (
                <Animated.Image
                  source={RANK_UP_BURST}
                  style={{
                    position: 'absolute',
                    width: size * 1.5,
                    height: size * 1.5,
                    transform: [{ rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }],
                  }}
                  resizeMode="contain"
                  accessible={false}
                />
              )}
              <Animated.View style={{ transform: [{ scale }] }}>
                <Image source={art} contentFit="contain" style={{ width: size, height: size }} accessible={false} />
              </Animated.View>
            </View>
            {opened && !waiting ? (
              <View style={{ alignSelf: 'stretch', gap: 7 }} accessibilityLiveRegion="polite">
                {rows.map((r, i) => (
                  <RewardRow
                    key={r.kind}
                    {...r}
                    times={r.kind === 'coins' && (prize.times ?? 1) > 1 ? prize.times : undefined}
                    delay={i * 130}
                  />
                ))}
              </View>
            ) : null}
            {caption ? <Text style={styles.caption}>{caption}</Text> : null}
            {prize.note ? <Text style={styles.note}>{prize.note}</Text> : null}
          </ScrollView>
          <Button
            label={rows.length || waiting ? '收下' : '知道了'}
            kind={quiet ? 'secondary' : 'primary'}
            disabled={waiting}
            onPress={close}
          />
        </CutPanel>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: {
    flex: 1,
    backgroundColor: 'rgba(5, 12, 52, 0.86)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 22,
  },
  panel: { width: '100%', maxWidth: 360, maxHeight: '88%', padding: 20, gap: 12 },
  title: { fontSize: 28, lineHeight: 38, color: '#FFE27A', fontFamily: DISPLAY_FONT, textAlign: 'center' },
  titleQuiet: { color: '#FFFFFF' },
  content: { alignItems: 'center', gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 50, paddingHorizontal: 6 },
  rowArt: { width: 46, height: 46, alignItems: 'center', justifyContent: 'center' },
  rowLabel: { flex: 1, color: ink.ink, fontSize: 19, fontFamily: DISPLAY_FONT },
  rowPlus: { color: '#FFD04F', fontSize: 22, fontFamily: DISPLAY_FONT, marginRight: -6 },
  rowAmount: { color: '#FFE27A', fontSize: 30, fontFamily: DISPLAY_FONT, fontVariant: ['tabular-nums'] },
  caption: { textAlign: 'center', color: ink.ink, fontFamily: DISPLAY_FONT, fontSize: 17, lineHeight: 25 },
  note: { textAlign: 'center', color: ink.soft, fontFamily: DISPLAY_FONT, fontSize: 15, lineHeight: 22 },
});
