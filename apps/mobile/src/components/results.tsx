/**
 * The result of a solo run (docs/DESIGN_SYSTEM.md §Results): what was played, the score as large as the page allows, the
 * corgi's mood beside it, and the rewards in a gold panel. The stamp animates once and can be skipped by tapping; the
 * displayed score counts up to the settled value and rewards use the server's totals.
 */
import { stageChrome as ink } from '../lib/stage-chrome';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { DISPLAY_FONT, font, makeThemedStyles, space } from '../theme';
import { Image } from 'expo-image';
import { CorgiArt } from './campus';
import { CutPanel, LeanTag } from './block';
import { Icon, ResourceIcon, StarMark, type ResourceKind } from './icons';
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
  emptyRewards = '這場一題都沒中，看看復盤，下一場扳回來',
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
  return (
    <View style={styles.outer}>
      <Text style={styles.heading} numberOfLines={1} adjustsFontSizeToFit accessibilityRole="header">
        {heading}
      </Text>
      <Pressable
        onPress={() => setSkipped(true)}
        accessibilityRole="button"
        accessibilityHint="點擊跳過結果動畫"
        accessibilityLabel={`${stamp}，${big}${unit ?? ''}`}
        style={styles.hero}
      >
        <View style={styles.host}>
          {outcome === 'win' ? (
            <PlaySprite kind="victory" size={150} skip={skipped} custom={victory} />
          ) : (
            <CorgiArt
              pose={outcome === 'lose' ? 'resultDefeat' : outcome === 'draw' ? 'resultDraw' : 'classicReady'}
              size={150}
            />
          )}
        </View>
        <View style={styles.score}>
          {/* four digits get their own size: shrinking to fit is not reliable while the number is still counting */}
          <Text style={[styles.big, big.length > 3 && styles.bigLong]} adjustsFontSizeToFit numberOfLines={1}>
            {/^\d+$/.test(big) ? <AnimatedNumber value={Number(big)} skip={skipped} /> : big}
            {unit ? <Text style={styles.unit}> {unit}</Text> : null}
          </Text>
          <Animated.View
            style={{
              transform: [{ scale: reduce || skipped ? 1 : scale }],
              opacity: reduce || skipped ? 1 : opacity,
            }}
          >
            <LeanTag text={stamp} tone={outcome === 'lose' ? 'blue' : outcome === 'win' ? 'gold' : 'red'} size={19} />
          </Animated.View>
          {stars != null && (
            <View style={{ flexDirection: 'row', gap: 3 }} accessible accessibilityLabel={`${stars} 顆星，滿分 3`}>
              {[0, 1, 2].map((i) => (
                <Pop key={i} delay={i * 105} event={!skipped && i < stars ? i : undefined}>
                  <StarMark on={i < stars} size={38} />
                </Pop>
              ))}
            </View>
          )}
        </View>
      </Pressable>

      <View style={styles.stats}>
        {stats.map((s) => (
          <View key={s.label} style={styles.stat}>
            <Text style={styles.statValue} numberOfLines={1} adjustsFontSizeToFit>
              {s.value}
            </Text>
            <Text style={styles.statLabel}>{s.label}</Text>
          </View>
        ))}
      </View>

      {rewards.length ? (
        <CutPanel gold style={{ gap: space.xs }}>
          {rewards.map((r) => (
            <View key={r.label} style={styles.reward}>
              {r.art ? (
                <Pop event={skipped ? undefined : r.label}>
                  <Image source={r.art} style={{ width: 50, height: 46 }} contentFit="contain" accessible={false} />
                </Pop>
              ) : r.resource ? (
                <ResourceIcon kind={r.resource} size={36} />
              ) : (
                <Icon name="xp" size={36} />
              )}
              <Text style={styles.rewardLabel}>{r.label}</Text>
              <Text style={styles.rewardValue}>{r.value}</Text>
            </View>
          ))}
        </CutPanel>
      ) : (
        <Text style={styles.empty}>{emptyRewards}</Text>
      )}
      {note}
      {children ? <View style={styles.actions}>{children}</View> : null}
    </View>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    outer: { gap: space.md },
    heading: { fontFamily: DISPLAY_FONT, fontSize: 34, lineHeight: 44, color: palette.white, marginRight: 52 },
    hero: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    host: { width: 150, height: 156, alignItems: 'center', justifyContent: 'flex-end' },
    score: { flex: 1, gap: space.sm, alignItems: 'flex-start' },
    big: {
      fontFamily: DISPLAY_FONT,
      fontSize: 68,
      lineHeight: 80,
      color: '#FFE27A',
      fontVariant: ['tabular-nums'],
      textShadowColor: 'rgba(8, 12, 40, 0.75)',
      textShadowRadius: 3,
      textShadowOffset: { width: 0, height: 3 },
    },
    bigLong: { fontSize: 46, lineHeight: 58 },
    unit: { fontFamily: DISPLAY_FONT, fontSize: font.title, color: ink.ink },
    stats: { flexDirection: 'row', gap: space.sm },
    stat: { flex: 1, alignItems: 'center', gap: 1 },
    statValue: {
      fontFamily: DISPLAY_FONT,
      fontSize: 28,
      lineHeight: 36,
      color: palette.white,
      fontVariant: ['tabular-nums'],
    },
    statLabel: { fontFamily: DISPLAY_FONT, fontSize: 15, color: ink.soft },
    reward: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 44 },
    rewardLabel: { flex: 1, color: ink.ink, fontFamily: DISPLAY_FONT, fontSize: font.lead },
    rewardValue: { fontFamily: DISPLAY_FONT, color: '#FFE27A', fontSize: 25, fontVariant: ['tabular-nums'] },
    empty: { color: ink.soft, fontFamily: DISPLAY_FONT, fontSize: font.body, textAlign: 'center' },
    actions: { gap: space.sm },
  }),
);
