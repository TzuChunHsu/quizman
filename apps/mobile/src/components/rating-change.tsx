/**
 * What one ranked match did to the player's place: the badge, the points gained or lost with every reason, and the
 * bar moving from the old place to the new one. All values are the server's receipt.
 */
import { Image } from 'expo-image';
import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import {
  nextTierName,
  rankMove,
  rankMoveText,
  rankName,
  ratingLines,
  signed,
  type RatingReceipt,
} from '../lib/ranked-result.logic';
import { RANK_STEP, RANK_UP_BURST } from '../lib/brand-art';
import { stageChrome as ink } from '../lib/stage-chrome';
import { DISPLAY_FONT, font } from '../theme';
import { useGameplayReduceMotion } from './play-feedback';
import { RankBadge } from './rank-badge';

export function RatingChange({ rating }: { rating: RatingReceipt }) {
  const reduce = useGameplayReduceMotion();
  const { before, after } = rating;
  const move = rankMove(before, after);
  const up = move === 'TIER_UP' || move === 'STEP_UP';
  const delta = after.rating - before.rating;
  // a new tier starts its own bar, so it fills from empty (or drains from full)
  const from = before.tier === after.tier ? before.progressPct : up ? 0 : 100;
  const fill = useRef(new Animated.Value(reduce ? after.progressPct : from)).current;
  const pop = useRef(new Animated.Value(reduce || !up ? 1 : 0.4)).current;
  useEffect(() => {
    if (reduce) {
      fill.setValue(after.progressPct);
      pop.setValue(1);
      return;
    }
    const a = Animated.sequence([
      Animated.delay(350),
      Animated.parallel([
        Animated.timing(fill, {
          toValue: after.progressPct,
          duration: 900,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: false,
        }),
        Animated.spring(pop, { toValue: 1, friction: 4, tension: 90, useNativeDriver: true }),
      ]),
    ]);
    a.start();
    return () => a.stop();
  }, [after.progressPct, fill, pop, reduce]);
  const lines = ratingLines(rating);
  return (
    <View style={[s.card, up && s.cardUp]}>
      <View
        style={s.head}
        accessible
        accessibilityLabel={`排位積分 ${signed(delta)}，現在 ${after.rating} 分，${rankMoveText(rating)}`}
      >
        <View>
          {up ? (
            <Animated.View style={[s.burst, { opacity: pop, transform: [{ scale: pop }] }]} pointerEvents="none">
              <Image source={RANK_UP_BURST} style={{ width: 190, height: 190 }} accessible={false} />
            </Animated.View>
          ) : null}
          <Animated.View style={{ transform: [{ scale: pop }] }}>
            <RankPlaceBadge tier={after.tier} division={after.division} size={84} />
          </Animated.View>
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={[s.place, up && { color: '#FFD04F' }]} numberOfLines={1} adjustsFontSizeToFit>
            {rankMoveText(rating)}
          </Text>
          <View style={s.points}>
            <Text style={s.rating}>{after.rating} 分</Text>
            <Text style={[s.delta, delta < 0 && s.deltaDown]}>{signed(delta)}</Text>
          </View>
          <View style={s.track}>
            <Animated.View
              style={[
                s.fill,
                {
                  width: fill.interpolate({
                    inputRange: [0, 100],
                    outputRange: ['0%', '100%'],
                    extrapolate: 'clamp',
                  }),
                },
              ]}
            />
          </View>
          {after.pointsToNext !== null ? (
            <Text style={s.next}>
              再 {after.pointsToNext} 分升上{nextTierName(after.tier)}
            </Text>
          ) : null}
        </View>
      </View>
      {lines.length > 1 ? (
        <View style={s.lines}>
          {lines.map((l) => (
            <View key={l.key} style={s.line} accessible accessibilityLabel={`${l.label} ${signed(l.points)}`}>
              <Text style={s.lineLabel}>{l.label}</Text>
              <Text style={[s.linePoints, l.points < 0 && s.deltaDown]}>{signed(l.points)}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** The badge with its division under it. */
export function RankPlaceBadge({ tier, division, size }: { tier: string; division?: 1 | 2 | 3 | null; size: number }) {
  return (
    <View style={{ alignItems: 'center' }}>
      <RankBadge tier={tier} size={size} />
      {division ? (
        <Image
          source={RANK_STEP[division]}
          style={{ width: size * 0.62, height: size * 0.3, marginTop: -size * 0.16 }}
          contentFit="contain"
          accessibilityLabel={rankName(tier, division)}
        />
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  burst: { position: 'absolute', left: -53, top: -50 },
  card: {
    gap: 12,
    padding: 14,
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: '#0D182B',
    borderWidth: 2,
    borderColor: '#2B3E5E',
  },
  cardUp: { borderColor: '#FFC93C', backgroundColor: '#2B2412' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  place: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: font.title },
  points: { flexDirection: 'row', alignItems: 'baseline', gap: 10 },
  rating: { color: ink.ink, fontFamily: DISPLAY_FONT, fontSize: font.lead, fontVariant: ['tabular-nums'] },
  delta: { color: '#7BE08A', fontFamily: DISPLAY_FONT, fontSize: font.title, fontVariant: ['tabular-nums'] },
  deltaDown: { color: '#FF9A7A' },
  track: { height: 14, borderRadius: 7, backgroundColor: '#22365A', overflow: 'hidden' },
  fill: { height: 14, borderRadius: 7, backgroundColor: '#FFC02E' },
  next: { color: ink.soft, fontSize: font.small, fontWeight: '700' },
  lines: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    backgroundColor: '#1B2D4E',
  },
  lineLabel: { color: ink.ink, fontSize: font.small, fontWeight: '700' },
  linePoints: { color: '#7BE08A', fontFamily: DISPLAY_FONT, fontSize: font.small + 1 },
});
