import { Image } from 'expo-image';
import { useEffect, useRef } from 'react';
import { Animated, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { roundBonusLabel } from '../lib/campus.logic';
import { gapLabel, streakBadge, roundSummary, type RoundMoment } from '../lib/battle-focus.logic';
import { DISPLAY_FONT } from '../theme';
import { Pop, useGameplayReduceMotion } from './play-feedback';

const lightning = require('../../assets/titles/lightning-reflex.webp');
const crown = require('../../assets/titles/climax-crown.webp');
const flame = require('../../assets/titles/streak-flame.webp');

export function RoundBand({
  index,
  count,
  tenths,
  next,
  baseScore,
  fresh,
  finalBonus = 0,
  nextFinalBonus = 0,
  closeRound = false,
  notice,
  streak,
  rank,
  total,
  players,
  answered,
  gap,
  showCount,
  round,
  thresholds,
  computer,
}: {
  index: number;
  count: number;
  tenths: number;
  next: number;
  baseScore?: number;
  fresh?: boolean;
  finalBonus?: number;
  nextFinalBonus?: number;
  closeRound?: boolean;
  notice?: string;
  streak: number;
  rank: number;
  total: number;
  players: number;
  answered: number;
  gap: number;
  showCount: boolean;
  round?: RoundMoment;
  thresholds?: number[];
  computer?: boolean;
}) {
  const { width } = useWindowDimensions();
  const reduce = useGameplayReduceMotion();
  const sweep = useRef(new Animated.Value(0)).current;
  const hot = tenths > 10 || finalBonus > 0;
  const last = index === count - 1;
  const red = tenths >= 20 || finalBonus >= 1000;
  const preview = !!round && (next > 10 || nextFinalBonus > 0);
  const badge = notice
    ? null
    : streakBadge(
        round?.mine.streak ?? streak,
        thresholds,
        round ? (round.mine.correct ? (round.mine.comboBonus ?? 0) : 0) : undefined,
      );
  const size = badge?.upgraded ? 25 : 18;
  useEffect(() => {
    if (!hot || reduce || round) return;
    sweep.setValue(0);
    const a = Animated.timing(sweep, { toValue: 1, duration: 580, useNativeDriver: true, isInteraction: false });
    a.start();
    return () => a.stop();
  }, [index, hot, reduce, sweep, round]);
  const compact = !!badge && (hot || preview);
  const label =
    !preview && last && finalBonus > 0 && finalBonus === baseScore
      ? '分數加倍'
      : preview
        ? '下題 ' + roundBonusLabel(next, nextFinalBonus, baseScore)
        : hot
          ? (last ? '最終題 ' : '加分題 ') + roundBonusLabel(tenths, finalBonus, baseScore)
          : computer
            ? '電腦補位 · 計分'
            : players > 2
              ? '你 ' + total.toLocaleString('zh-TW') + ' 分'
              : round?.mine.speedBonus
                ? '搶快 +' + round.mine.speedBonus
                : '第 ' + (index + 1) + ' / ' + count + ' 題';
  const info =
    notice ??
    (compact
      ? players > 2
        ? '第 ' + rank + ' 名'
        : gapLabel(gap).replaceAll(' ', '')
      : players > 2
        ? '第 ' +
          rank +
          ' 名 · ' +
          (hot || preview
            ? total.toLocaleString('zh-TW') + ' 分'
            : showCount && !round
              ? answered + '/' + players + ' 已答'
              : players + ' 人')
        : (closeRound && !round && !badge ? '勝負未定 · ' : '') + gapLabel(gap));
  const gold = preview || hot;
  return (
    <View
      accessible
      accessibilityLiveRegion="polite"
      accessibilityLabel={[label, info, badge?.text].filter(Boolean).join('，')}
      style={[s.band, gold && s.gold, (preview ? next >= 20 || nextFinalBonus >= 1000 : red) && s.red]}
    >
      {hot && !reduce && !round ? (
        <Animated.View
          pointerEvents="none"
          style={[
            s.sheen,
            {
              transform: [
                { translateX: sweep.interpolate({ inputRange: [0, 1], outputRange: [-90, width + 90] }) },
                { skewX: '-20deg' },
              ],
            },
          ]}
        />
      ) : null}
      <Pop event={gold ? index + ':' + preview : undefined} style={s.tag}>
        {gold && !(compact && width < 375) ? (
          <Image
            source={(preview ? nextFinalBonus > 0 || next >= 20 : last) ? crown : lightning}
            style={s.art}
            accessible={false}
          />
        ) : null}
        <Text numberOfLines={1} adjustsFontSizeToFit style={[s.text, gold && s.bright, compact && { fontSize: 14 }]}>
          {label}
        </Text>
      </Pop>
      <Text
        adjustsFontSizeToFit
        numberOfLines={1}
        style={[s.text, { flex: 1, textAlign: 'right', fontSize: badge ? 13 : 15 }]}
      >
        {info}
      </Text>
      {badge ? (
        <Pop event={fresh && round ? index : undefined} style={s.tag}>
          <Image source={flame} style={{ width: size, height: size }} accessible={false} />
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            style={[
              s.text,
              {
                flexShrink: 1,
                fontSize: badge.upgraded ? 14 : 13,
                color: gold ? '#FFF5DA' : badge.upgraded ? '#FFB59B' : '#FFE39A',
              },
            ]}
          >
            {badge.text}
          </Text>
        </Pop>
      ) : null}
    </View>
  );
}

export function MatchHighlights({ records, count }: { records: ReadonlyMap<number, RoundMoment>; count: number }) {
  const summary = roundSummary(records, count);
  if (!summary) return null;
  const { highlight, totals, rows, complete } = summary;
  const last = rows.at(-1)!;
  const rival = last.rival;
  const max = Math.max(1, last.mine.total, rival?.total ?? 0);
  return (
    <View style={s.report}>
      <Text style={s.head}>
        {complete
          ? rival
            ? gapLabel(last.mine.total - rival.total)
            : '本場得分'
          : '已記錄 ' + rows.length + ' / ' + count + ' 題'}
      </Text>
      {highlight ? <Text style={s.text}>{highlight}</Text> : null}
      {complete && rival ? (
        <>
          <Text style={s.note}>累積得分　金色為你，藍色為對手</Text>
          <View style={s.chart}>
            {rows.map((row) => (
              <View
                key={row.index}
                style={s.pair}
                accessible
                accessibilityLabel={
                  '第 ' + (row.index + 1) + ' 題，你 ' + row.mine.total + ' 分，對手 ' + (row.rival?.total ?? 0) + ' 分'
                }
              >
                <View
                  style={{ flex: 1, height: Math.max(1, (56 * row.mine.total) / max), backgroundColor: '#FFCA45' }}
                />
                <View
                  style={{
                    flex: 1,
                    height: Math.max(1, (56 * (row.rival?.total ?? 0)) / max),
                    backgroundColor: '#79BAFF',
                  }}
                />
              </View>
            ))}
          </View>
        </>
      ) : null}
      {totals ? (
        <Text style={s.note}>
          搶快 +{totals.speed}　連對 +{totals.combo}　尾題／額外加分 +{totals.extra}
        </Text>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  band: {
    height: 31,
    backgroundColor: '#101E49',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 7,
    gap: 5,
    overflow: 'hidden',
    borderBottomWidth: 2,
    borderBottomColor: '#546B9D',
  },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 3, flexShrink: 1 },
  gold: { backgroundColor: '#6A390B', borderBottomColor: '#FFD75A' },
  red: { backgroundColor: '#951F37', borderBottomColor: '#FFCF49' },
  text: { fontFamily: DISPLAY_FONT, color: '#FFFFFF', fontSize: 15, flexShrink: 1 },
  bright: { color: '#FFEA95', fontSize: 17 },
  art: { height: 24, width: 24 },
  sheen: { position: 'absolute', width: 64, height: 44, backgroundColor: '#FFF5BA38' },
  report: { backgroundColor: '#10214A', padding: 14, borderRadius: 12, gap: 7 },
  head: { fontFamily: DISPLAY_FONT, color: '#FFDB72', fontSize: 20 },
  note: { fontSize: 14, lineHeight: 21, color: '#E0EBFF' },
  chart: { height: 60, flexDirection: 'row', gap: 3 },
  pair: {
    flex: 1,
    flexDirection: 'row',
    gap: 1,
    alignItems: 'flex-end',
    borderBottomWidth: 1,
    borderBottomColor: '#8194BB',
  },
});
