/**
 * Result certificate (獎狀) for solo runs and matches (docs/DESIGN_SYSTEM.md §Results). A gold double frame, the
 * outcome stamped in red ink, one big number, the stat line and the reward list. The stamp animates once and can
 * be skipped by tapping; the displayed score counts up to the settled value and rewards use the server's totals.
 */
import { stageChrome as ink } from '../lib/stage-chrome';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { DISPLAY_FONT, font, usePalette, makeThemedStyles, radius, space } from '../theme';
import { Image } from 'expo-image';
import { CorgiArt } from './campus';
import { ResourceIcon, StarMark, type ResourceKind } from './icons';
import { useEquippedSprite } from './cosmetic-scenes';
import { AnimatedNumber, PlaySprite, Pop, useGameplayReduceMotion } from './play-feedback';

export interface ResultStat {
  label: string;
  value: string;
}
export interface ResultReward {
  label: string;
  value: string;
  resource?: ResourceKind;
  art?: number;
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
  const reduce = useGameplayReduceMotion();
  const [skipped, setSkipped] = useState(false);
  useEffect(() => {
    if (reduce || skipped) {
      scale.setValue(1);
      opacity.setValue(1);
      return;
    }
    const animation = Animated.parallel([
      Animated.spring(scale, { toValue: 1, useNativeDriver: true, speed: 14, bounciness: 10, isInteraction: false }),
      Animated.timing(opacity, { toValue: 1, duration: 160, useNativeDriver: true, isInteraction: false }),
    ]);
    animation.start();
    return () => animation.stop();
  }, [opacity, reduce, scale, skipped]);
  const victory = useEquippedSprite('victory_animation');
  const stampColor = outcome === 'lose' ? '#FFB6A4' : palette.chalk;
  return (
    <View style={styles.outer}>
      <View style={styles.inner}>
        <Image
          source={require('../../assets/p0/ranked-season-arena.webp')}
          accessible={false}
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { opacity: 0.2 }]}
          contentFit="cover"
        />
        <View style={styles.head}>
          {outcome === 'win' ? (
            <PlaySprite kind="victory" size={56} skip={skipped} custom={victory} />
          ) : (
            <CorgiArt
              pose={outcome === 'lose' ? 'resultDefeat' : outcome === 'draw' ? 'resultDraw' : 'classicReady'}
              size={64}
            />
          )}
          <Text style={styles.heading} numberOfLines={2} adjustsFontSizeToFit accessibilityRole="header">
            {heading}
          </Text>
        </View>

        <Pressable
          onPress={() => setSkipped(true)}
          accessibilityRole="button"
          accessibilityHint="點擊跳過結果動畫"
          accessibilityLabel={`${stamp}，${big}${unit ?? ''}`}
        >
          <View style={styles.scoreRow}>
            <Text style={styles.big} adjustsFontSizeToFit numberOfLines={1}>
              {/^\d+$/.test(big) ? <AnimatedNumber value={Number(big)} skip={skipped} /> : big}
              {unit ? <Text style={styles.unit}> {unit}</Text> : null}
            </Text>
            <Animated.View
              style={{
                transform: [{ scale: reduce || skipped ? 1 : scale }],
                opacity: reduce || skipped ? 1 : opacity,
              }}
            >
              <View
                style={{
                  borderLeftWidth: 3,
                  borderLeftColor: stampColor,
                  paddingVertical: 5,
                  paddingHorizontal: 10,
                  backgroundColor: ink.panelInset,
                  borderRadius: radius.sm,
                }}
              >
                <Text style={{ fontSize: font.lead, color: stampColor, fontWeight: '900' }}>{stamp}</Text>
              </View>
            </Animated.View>
          </View>
        </Pressable>
        {stars != null && (
          <View
            style={{ flexDirection: 'row', gap: 3, justifyContent: 'center' }}
            accessible
            accessibilityLabel={`${stars} 顆星，滿分 3`}
          >
            {[0, 1, 2].map((i) => (
              <Pop key={i} delay={i * 105} event={!skipped && i < stars ? i : undefined}>
                <StarMark on={i < stars} size={30} />
              </Pop>
            ))}
          </View>
        )}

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
              {r.art ? (
                <Pop event={skipped ? undefined : r.label}>
                  <Image source={r.art} style={{ width: 46, height: 46 }} contentFit="contain" accessible={false} />
                </Pop>
              ) : r.resource ? (
                <ResourceIcon kind={r.resource} size={22} />
              ) : (
                <View style={styles.dot} />
              )}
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
    outer: { backgroundColor: 'transparent', gap: space.md },
    inner: {
      overflow: 'hidden',
      borderBottomWidth: 2,
      borderWidth: 1,
      borderColor: 'rgba(229, 196, 131, 0.45)',
      borderRadius: 22,
      padding: space.lg,
      gap: space.md,
      alignItems: 'center',
      backgroundColor: ink.panel,
    },
    head: { flexDirection: 'row', alignItems: 'center', gap: space.md, alignSelf: 'stretch' },
    heading: { flex: 1, fontFamily: DISPLAY_FONT, fontSize: font.display, color: ink.ink, letterSpacing: 1.5 },
    scoreRow: { alignItems: 'center', gap: space.sm },
    big: {
      fontFamily: DISPLAY_FONT,
      fontSize: font.mega,
      color: palette.chalk,
      fontVariant: ['tabular-nums'],
    },
    unit: { fontSize: font.title, color: ink.soft },
    stats: {
      flexDirection: 'row',
      alignSelf: 'stretch',
      borderTopWidth: StyleSheet.hairlineWidth,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: ink.seam,
      paddingVertical: space.sm,
    },
    stat: { flex: 1, alignItems: 'center', gap: 2 },
    statValue: { fontFamily: DISPLAY_FONT, fontSize: font.title, color: ink.ink, fontVariant: ['tabular-nums'] },
    statLabel: { fontSize: font.caption, color: ink.soft },
    rewards: { alignSelf: 'stretch', gap: space.xs },
    rewardsTitle: { fontFamily: DISPLAY_FONT, color: palette.chalk, fontSize: font.body },
    reward: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 32 },
    dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: palette.corgi, marginHorizontal: 7 },
    rewardLabel: { flex: 1, color: ink.ink, fontSize: font.body },
    rewardValue: { fontFamily: DISPLAY_FONT, color: ink.ink, fontSize: font.lead, fontVariant: ['tabular-nums'] },
    empty: { color: ink.soft, fontSize: font.small },
    actions: { gap: space.sm, padding: space.xs },
  }),
);
