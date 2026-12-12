/**
 * Result certificate (獎狀) for solo runs and matches (docs/DESIGN_SYSTEM.md §Results). A gold double frame, the
 * outcome stamped in red ink, one big number, the stat line and the reward list. The stamp animates once and can
 * be skipped by tapping; rewards are listed as they were settled by the server, nothing is counted up locally.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSession } from '../state/session';
import { DISPLAY_FONT, font, usePalette, makeThemedStyles, radius, space } from '../theme';
import { Mascot, RedStamp, Stars } from './campus';
import { ResourceIcon, type ResourceKind } from './icons';

export interface ResultStat {
  label: string;
  value: string;
}
export interface ResultReward {
  label: string;
  value: string;
  resource?: ResourceKind;
}

export function Certificate({
  heading,
  stamp,
  big,
  unit,
  stars,
  stats,
  rewards,
  emptyRewards = '這局沒有新的獎勵入帳',
  note,
  children,
  outcome = 'neutral',
}: {
  heading: string;
  stamp: string;
  big: string;
  unit?: string;
  stars?: number | null;
  stats: ResultStat[];
  rewards: ResultReward[];
  emptyRewards?: string;
  note?: ReactNode;
  children?: ReactNode;
  outcome?: 'win' | 'lose' | 'draw' | 'neutral';
}) {
  const palette = usePalette();
  const styles = useStyles();
  const scale = useRef(new Animated.Value(1.8)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const appReduce = useSession((x) => !!x.settings.reduceMotion);
  const skip = () => {
    scale.stopAnimation();
    opacity.stopAnimation();
    scale.setValue(1);
    opacity.setValue(1);
  };
  useEffect(() => {
    let cancelled = false;
    void AccessibilityInfo.isReduceMotionEnabled()
      .catch(() => false)
      .then((sys) => {
        if (cancelled) return;
        if (sys || appReduce) return skip();
        Animated.parallel([
          Animated.spring(scale, { toValue: 1, useNativeDriver: true, speed: 14, bounciness: 10 }),
          Animated.timing(opacity, { toValue: 1, duration: 160, useNativeDriver: true }),
        ]).start();
      });
    return () => {
      cancelled = true;
    };
    // run once per certificate
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const stampColor = outcome === 'lose' ? palette.inkSoft : palette.buzzer;
  return (
    <View style={styles.outer}>
      <View style={styles.inner}>
        <View style={styles.head}>
          <Mascot size={48} mood={outcome === 'lose' ? 'sad' : 'happy'} />
          <Text style={styles.heading} accessibilityRole="header">
            {heading}
          </Text>
        </View>

        <Pressable onPress={skip} accessibilityRole="text" accessibilityLabel={`${stamp}，${big}${unit ?? ''}`}>
          <View style={styles.scoreRow}>
            <Text style={styles.big}>
              {big}
              {unit ? <Text style={styles.unit}> {unit}</Text> : null}
            </Text>
            <Animated.View style={{ transform: [{ scale }, { rotate: '-10deg' }], opacity }}>
              <RedStamp text={stamp} size={font.title} color={stampColor} rotate={0} />
            </Animated.View>
          </View>
        </Pressable>
        {stars !== undefined && stars !== null ? <Stars count={stars} size={30} /> : null}

        <View style={styles.stats}>
          {stats.map((s) => (
            <View key={s.label} style={styles.stat}>
              <Text style={styles.statValue}>{s.value}</Text>
              <Text style={styles.statLabel}>{s.label}</Text>
            </View>
          ))}
        </View>

        <View style={styles.rewards}>
          <Text style={styles.rewardsTitle}>獲得</Text>
          {rewards.length === 0 ? <Text style={styles.empty}>{emptyRewards}</Text> : null}
          {rewards.map((r) => (
            <View key={r.label} style={styles.reward}>
              {r.resource ? <ResourceIcon kind={r.resource} size={22} /> : <View style={styles.dot} />}
              <Text style={styles.rewardLabel}>{r.label}</Text>
              <Text style={styles.rewardValue}>{r.value}</Text>
            </View>
          ))}
        </View>
        {note}
      </View>
      {children ? <View style={styles.actions}>{children}</View> : null}
    </View>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    outer: {
      backgroundColor: palette.goldSoft,
      borderRadius: radius.plate,
      borderWidth: 3,
      borderColor: palette.gold,
      padding: 5,
      gap: space.md,
    },
    inner: {
      borderWidth: 1,
      borderColor: palette.gold,
      borderRadius: radius.sm,
      padding: space.lg,
      gap: space.md,
      alignItems: 'center',
      backgroundColor: palette.plaster,
    },
    head: { flexDirection: 'row', alignItems: 'center', gap: space.md, alignSelf: 'stretch' },
    heading: { fontFamily: DISPLAY_FONT, fontSize: font.display, color: palette.ink, letterSpacing: 4 },
    scoreRow: { flexDirection: 'row', alignItems: 'center', gap: space.lg },
    big: {
      fontFamily: DISPLAY_FONT,
      fontSize: font.mega,
      color: palette.navy,
      fontVariant: ['tabular-nums'],
    },
    unit: { fontSize: font.title, color: palette.inkSoft },
    stats: {
      flexDirection: 'row',
      alignSelf: 'stretch',
      borderTopWidth: 1,
      borderBottomWidth: 1,
      borderColor: palette.line,
      paddingVertical: space.sm,
    },
    stat: { flex: 1, alignItems: 'center', gap: 2 },
    statValue: { fontFamily: DISPLAY_FONT, fontSize: font.title, color: palette.ink, fontVariant: ['tabular-nums'] },
    statLabel: { fontSize: font.caption, color: palette.inkSoft },
    rewards: { alignSelf: 'stretch', gap: space.xs },
    rewardsTitle: { fontFamily: DISPLAY_FONT, color: palette.corgiDeep, fontSize: font.body },
    reward: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 32 },
    dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: palette.corgi, marginHorizontal: 7 },
    rewardLabel: { flex: 1, color: palette.ink, fontSize: font.body },
    rewardValue: { fontFamily: DISPLAY_FONT, color: palette.ink, fontSize: font.lead, fontVariant: ['tabular-nums'] },
    empty: { color: palette.inkSoft, fontSize: font.small },
    actions: { gap: space.sm, padding: space.xs },
  }),
);
