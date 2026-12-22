/**
 * The level-up moment. It plays wherever a player lands after a game (home, a result), for every reward level the
 * server still holds for them: the corgi steps onto the stage with the new level on its medal, the rewards lie at its
 * feet, and the road to the next levels follows. Taking them happens right here, with no second dialog. Closing it
 * loses nothing; the home page keeps the reward until it is opened.
 */
import { Image } from 'expo-image';
import { useIsFocused } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Animated, Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { RANK_UP_BURST } from '../lib/brand-art';
import { cue } from '../lib/feedback';
import { useDisplay } from '../state/display';
import { DISPLAY_FONT, font } from '../theme';
import { Ribbon } from './battle-stage';
import { ResourceIcon } from './icons';
import { LevelRoad, PetThumb, useClaimLevels, useLevelRewards, type LevelTrack } from './level-rewards';
import { AnimatedNumber, useGameplayReduceMotion } from './play-feedback';
import { usePrizeWaiting } from './RewardChest';
import { Button } from './ui';

const STAGE = require('../../assets/stage/share-result.webp') as number;
const CORGI = require('../../assets/r4/ranked-first-win.webp') as number;
/** the podium's top edge in the stage picture, and the medal in the corgi's paw, as shares of their pictures */
const PODIUM = 0.79;
const STAGE_RATIO = 1920 / 1080;
const MEDAL = { x: 0.754, y: 0.369, size: 0.15 };

/** the highest level already celebrated in this session, per player and level */
const seen = new Set<string>();

export function LevelUpMoment({ user }: { user?: string }) {
  const data = useLevelRewards().data;
  const waiting = usePrizeWaiting();
  // a copy: taking the reward empties the server's list while the page is still up
  const [shown, setShown] = useState<LevelTrack | null>(null);
  const { claim, busy, error } = useClaimLevels();
  // pages stay mounted under a match; only the one being looked at may celebrate
  const focused = useIsFocused();
  const key = `${user}:${data?.level}`;
  const due = !!user && !!data?.ready.some((r) => !r.needsLink) && !seen.has(key) && !waiting && focused;
  // let the page (and a reward chest that is closing) settle first
  useEffect(() => {
    if (!due || !data) return;
    const t = setTimeout(() => {
      seen.add(key);
      setShown({ ...data, ready: data.ready.filter((r) => !r.needsLink) });
    }, 650);
    return () => clearTimeout(t);
  }, [data, due, key]);
  if (!shown) return null;
  return <LevelUp track={shown} busy={busy} error={error} onClose={() => setShown(null)} onClaim={() => claim(true)} />;
}

export function LevelUp({
  track,
  busy,
  error,
  onClose,
  onClaim,
}: {
  track: LevelTrack;
  busy?: boolean;
  error?: string | null;
  onClose: () => void;
  onClaim: () => Promise<boolean>;
}) {
  const names = useDisplay((x) => x.display.resources.displayNames);
  const reduce = useGameplayReduceMotion();
  const insets = useSafeAreaInsets();
  const { width: window } = useWindowDimensions();
  const width = Math.min(window, 560);
  const [top, setTop] = useState(0);
  const [taken, setTaken] = useState(false);
  const enter = useRef(new Animated.Value(reduce ? 1 : 0)).current;
  const spin = useRef(new Animated.Value(0)).current;
  const pay = useRef(new Animated.Value(0)).current;
  const closing = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    cue('level_up');
    if (reduce) return;
    const a = Animated.spring(enter, { toValue: 1, friction: 5, tension: 60, useNativeDriver: true });
    const b = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 18000, useNativeDriver: true }));
    a.start();
    b.start();
    return () => {
      a.stop();
      b.stop();
    };
  }, [enter, reduce, spin]);
  useEffect(() => () => void (closing.current && clearTimeout(closing.current)), []);

  const coins = track.ready.reduce((n, r) => n + r.coins, 0);
  const gems = track.ready.reduce((n, r) => n + r.gems, 0);
  const items = track.ready.flatMap((r) => (r.item ? [r.item] : []));
  const take = async () => {
    if (!(await onClaim())) return;
    setTaken(true);
    cue(gems ? 'gem_claim' : 'coin_claim');
    if (!reduce) Animated.timing(pay, { toValue: 1, duration: 420, useNativeDriver: true }).start();
    closing.current = setTimeout(onClose, 1100);
  };

  // the ribbon, then the corgi on the podium in what the lower half leaves
  const ribbon = Math.min(width * 0.94 * (270 / 720), top * 0.34);
  const corgi = Math.max(0, Math.min(width * 0.86, top - ribbon - insets.top + 10));
  const stageWidth = Math.max(window, corgi * 1.25);
  const foot = top - corgi * 0.06;
  return (
    <Modal visible animationType={reduce ? 'none' : 'fade'} onRequestClose={onClose}>
      <View style={s.page} accessibilityViewIsModal>
        <View style={{ flex: 1, alignSelf: 'stretch' }} onLayout={(e) => setTop(e.nativeEvent.layout.height)}>
          {top > 0 ? (
            <>
              <Image
                source={STAGE}
                contentFit="fill"
                accessible={false}
                style={{
                  position: 'absolute',
                  width: stageWidth,
                  height: stageWidth * STAGE_RATIO,
                  left: (window - stageWidth) / 2,
                  top: Math.min(0, foot - stageWidth * STAGE_RATIO * PODIUM),
                }}
              />
              <Animated.View
                style={{
                  position: 'absolute',
                  left: (window - corgi * 1.35) / 2,
                  top: foot - corgi * 1.2,
                  opacity: 0.85,
                  transform: [
                    { scale: enter },
                    { rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) },
                  ],
                }}
              >
                <Image
                  source={RANK_UP_BURST}
                  style={{ width: corgi * 1.35, height: corgi * 1.35 }}
                  accessible={false}
                />
              </Animated.View>
              <Animated.View
                style={{
                  position: 'absolute',
                  left: (window - corgi) / 2,
                  top: top - corgi,
                  width: corgi,
                  height: corgi,
                  transform: [
                    { translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [60, 0] }) },
                    { scale: enter.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) },
                  ],
                }}
              >
                <Image source={CORGI} style={StyleSheet.absoluteFill} contentFit="contain" accessible={false} />
                <View
                  style={[
                    s.medal,
                    {
                      left: corgi * (MEDAL.x - MEDAL.size / 2),
                      top: corgi * (MEDAL.y - MEDAL.size / 2),
                      width: corgi * MEDAL.size,
                      height: corgi * MEDAL.size,
                    },
                  ]}
                >
                  <Text
                    allowFontScaling={false}
                    style={[
                      s.medalText,
                      { fontSize: corgi * (track.level > 99 ? 0.066 : 0.092), lineHeight: corgi * 0.12 },
                    ]}
                  >
                    {track.level}
                  </Text>
                </View>
              </Animated.View>
              <View
                style={{
                  position: 'absolute',
                  top: insets.top + 6,
                  alignSelf: 'center',
                  width: (ribbon * 720) / 270 / 0.94,
                }}
              >
                <Ribbon text={`升到等級${track.level}`} outcome="win" />
              </View>
            </>
          ) : null}
        </View>
        <View style={[s.floor, { paddingBottom: insets.bottom + 10 }]}>
          <View style={{ width: '100%', maxWidth: 480, gap: 12 }}>
            <Animated.View
              style={[
                s.gifts,
                {
                  transform: [{ scale: pay.interpolate({ inputRange: [0, 0.4, 1], outputRange: [1, 1.16, 1] }) }],
                },
              ]}
            >
              {coins ? <Gift label={names.coins} amount={coins} kind="coins" /> : null}
              {gems ? <Gift label={names.gems} amount={gems} kind="gems" /> : null}
              {items.map((i) => (
                <View key={i.itemId} style={s.gift}>
                  <PetThumb item={i} size={58} />
                  <Text style={s.giftName} numberOfLines={1}>
                    {i.name}
                  </Text>
                </View>
              ))}
            </Animated.View>
            {error ? <Text style={s.error}>{error}</Text> : null}
            <Button
              label={taken ? '已經收進口袋' : '全部領取'}
              busy={busy}
              disabled={taken}
              onPress={() => void take()}
            />
            <LevelRoad track={track} />
            <Pressable accessibilityRole="button" hitSlop={8} onPress={onClose} disabled={taken} style={s.later}>
              <Text style={s.laterText}>晚點再領</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function Gift({ label, amount, kind }: { label: string; amount: number; kind: 'coins' | 'gems' }) {
  return (
    <View style={s.gift} accessible accessibilityLabel={`${label} ${amount}`}>
      <ResourceIcon kind={kind} size={58} />
      <View>
        <AnimatedNumber value={amount} skip={false} style={s.amount} />
        <Text style={s.giftName}>{label}</Text>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#0A1226', overflow: 'hidden' },
  medal: { position: 'absolute', alignItems: 'center', justifyContent: 'center' },
  medalText: { color: '#5A2A00', fontFamily: DISPLAY_FONT, fontVariant: ['tabular-nums'], textAlign: 'center' },
  floor: {
    alignItems: 'center',
    paddingTop: 14,
    paddingHorizontal: 18,
    backgroundColor: '#13224A',
    borderTopWidth: 4,
    borderTopColor: '#FFC93C',
  },
  gifts: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 22, rowGap: 4 },
  gift: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  giftName: { color: '#D5E0F2', fontWeight: '800', fontSize: font.small },
  amount: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 32, lineHeight: 38, fontVariant: ['tabular-nums'] },
  error: { color: '#FFB4A2', fontSize: font.small, textAlign: 'center' },
  later: { alignSelf: 'center', minHeight: 36, justifyContent: 'center', paddingHorizontal: 16 },
  laterText: { color: '#C9D6EC', fontWeight: '800', fontSize: font.body },
});
