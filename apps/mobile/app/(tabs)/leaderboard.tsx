/**
 * Leaderboards (排行榜): ranked and classic boards, each per answer mode (ranked 選擇題 and 打字 are separate boards).
 * 2026Q4: the public topic board is removed (the server answers 410; topic progress stays on each topic page) and the
 * classic board is PURE-only. The top three stand on a podium; the rest are a ruled list. The player's own place comes from /v1/me/leaderboard-rank (the
 * server applies the board's filters and tie order). Guests never appear on boards (server rule).
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { EmptyView, ErrorView, SkeletonRows } from '../../src/components/campus';
import { Segmented } from '../../src/components/game';
import { Screen } from '../../src/components/ui';
import { api, errorText } from '../../src/lib/api';
import { RankBadge } from '../../src/components/rank-badge';
import {
  myRankPath,
  myRankText,
  myRankUpdatedText,
  rankTierLabel,
  PURE_NOTE,
  type BoardKind,
  type MyRankEntry,
} from '../../src/lib/leaderboard.logic';
import type { AnswerMode } from '../../src/lib/types';
import { rankedModeLabels } from '../../src/lib/remote-config.logic';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import { DISPLAY_FONT, font, lip, usePalette, makeThemedStyles, radius, space } from '../../src/theme';

interface Entry {
  rank: number;
  name: string;
  rating?: number;
  tier?: string;
  score?: number;
  correct?: number;
  stars?: number;
}

export default function Leaderboard() {
  const palette = usePalette();
  const styles = useStyles();
  const baseLabels = useDisplay((x) => x.display.ui.answerModeLabels);
  const quizDuel = useDisplay((x) => x.display.quizDuel);
  const [kind, setKind] = useState<BoardKind>('ranked');
  const [mode, setMode] = useState<AnswerMode>('MULTIPLE_CHOICE');
  const path = `/v1/leaderboards/${kind}?answerMode=${mode}${kind === 'ranked' ? '&top=100' : ''}`;
  const q = useQuery({
    queryKey: ['board', path],
    staleTime: 30000,
    queryFn: () => api<{ entries: Entry[] }>(path, { auth: false }),
  });
  const minePath = myRankPath(kind, mode);
  const mine = useQuery({
    queryKey: ['board-mine', minePath],
    staleTime: 30000,
    queryFn: () => api<{ entry: MyRankEntry | null }>(minePath),
  });
  const myTier = useSession((x) => x.me?.ratings.find((r) => r.answerMode === mode && r.games > 0)?.tier);
  const value = (e: Entry) => (kind === 'ranked' ? `${e.rating ?? '—'}` : `${e.score ?? 0}`);
  const sub = (e: Entry) => (kind === 'ranked' ? (rankTierLabel(e.tier) ?? '') : '分');
  const entries = q.data?.entries ?? [];
  const top = entries.filter((e) => e.rank <= 3).slice(0, 3);
  const rest = entries.filter((e) => !top.includes(e));

  const labels = kind === 'ranked' ? rankedModeLabels(baseLabels, quizDuel) : baseLabels;
  return (
    <Screen>
      <Segmented
        label="榜單"
        options={[
          { value: 'ranked' as BoardKind, label: '排位' },
          { value: 'classic' as BoardKind, label: '經典 PURE' },
        ]}
        value={kind}
        onChange={setKind}
      />
      {/* the ranked typing board is the 極限攻防 board when the duel is on; classic keeps the plain labels */}
      <Segmented
        label="作答方式"
        options={[
          { value: 'MULTIPLE_CHOICE' as AnswerMode, label: labels.MULTIPLE_CHOICE },
          { value: 'TEXT_ENTRY' as AnswerMode, label: labels.TEXT_ENTRY },
        ]}
        value={mode}
        onChange={setMode}
      />
      {kind === 'classic' && <Text style={styles.pure}>{PURE_NOTE}</Text>}

      {mine.data && (
        <View
          style={styles.mine}
          accessible
          accessibilityLabel={[myRankText(kind, mine.data.entry), myRankUpdatedText(mine.data.entry)]
            .filter(Boolean)
            .join('，')}
        >
          <View style={styles.mineRank}>
            <Text style={styles.mineLabel}>我的名次</Text>
            <Text style={styles.mineNumber} adjustsFontSizeToFit numberOfLines={1}>
              {mine.data.entry ? `#${mine.data.entry.rank}` : '—'}
            </Text>
          </View>
          <View style={styles.mineBody}>
            <Text style={styles.mineText} numberOfLines={2}>
              {mine.data.entry
                ? kind === 'ranked'
                  ? `${mine.data.entry.rating ?? '—'} 分`
                  : `${mine.data.entry.score ?? 0} 分・${mine.data.entry.levels ?? 0} 關`
                : myRankText(kind, mine.data.entry)}
            </Text>
            {mine.data.entry?.topPct ? (
              <View style={styles.pctPill}>
                <Text style={styles.pctText}>約前 {mine.data.entry.topPct}%</Text>
              </View>
            ) : null}
            {myRankUpdatedText(mine.data.entry) && (
              <Text style={styles.mineNote}>{myRankUpdatedText(mine.data.entry)}</Text>
            )}
          </View>
          {kind === 'ranked' && myTier ? <RankBadge tier={myTier} size={64} /> : null}
        </View>
      )}

      {q.isLoading ? (
        <SkeletonRows rows={5} />
      ) : q.error ? (
        <ErrorView text={errorText(q.error)} onRetry={() => void q.refetch()} />
      ) : entries.length === 0 ? (
        <EmptyView text="本季還沒有人上榜，第一名等你來拿。" />
      ) : (
        <>
          <View style={styles.podium} accessibilityLabel="前三名">
            {[1, 0, 2].map((i) => {
              const e = top[i];
              if (!e) return <View key={i} style={{ flex: 1 }} />;
              const h = i === 0 ? 96 : i === 1 ? 72 : 56;
              return (
                <View
                  key={i}
                  style={styles.step}
                  accessible
                  accessibilityLabel={`第 ${e.rank} 名 ${e.name} ${value(e)} ${sub(e)}`}
                >
                  {kind === 'ranked' ? <RankBadge tier={e.tier} size={40} /> : null}
                  <Text style={styles.stepName} numberOfLines={1}>
                    {e.name}
                  </Text>
                  <Text style={styles.stepValue}>{value(e)}</Text>
                  <View style={[styles.block, { height: h, backgroundColor: [palette.gold, '#8C96A8', '#A86A3C'][i] }]}>
                    <Text style={styles.blockRank}>{e.rank}</Text>
                  </View>
                </View>
              );
            })}
          </View>
          {rest.length > 0 && (
            <View style={styles.list}>
              {rest.map((e, i) => (
                <View
                  key={`${e.rank}-${e.name}`}
                  style={[styles.row, i > 0 && styles.rule]}
                  accessible
                  accessibilityLabel={`第 ${e.rank} 名 ${e.name} ${value(e)} ${sub(e)}`}
                >
                  <Text style={styles.rank}>{e.rank}</Text>
                  {kind === 'ranked' ? <RankBadge tier={e.tier} size={28} /> : null}
                  <Text style={styles.name} numberOfLines={1}>
                    {e.name}
                  </Text>
                  <Text style={styles.value}>{value(e)}</Text>
                  {sub(e) ? <Text style={styles.sub}>{sub(e)}</Text> : null}
                </View>
              ))}
            </View>
          )}
        </>
      )}
    </Screen>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    pure: { color: palette.inkSoft, fontSize: font.small, lineHeight: font.small * 1.5 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    mine: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      backgroundColor: palette.navyFill,
      borderRadius: radius.lg,
      paddingVertical: space.md,
      paddingHorizontal: space.lg,
      borderTopWidth: 2,
      borderTopColor: 'rgba(245,196,81,0.6)',
      borderBottomWidth: lip.md,
      borderBottomColor: palette.navyDeep,
      shadowColor: '#000',
      shadowOpacity: 0.35,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 4 },
      elevation: 6,
    },
    mineRank: { alignItems: 'center', minWidth: 72 },
    mineLabel: { color: palette.chalk, fontSize: font.small, fontWeight: '800' },
    mineNumber: { color: palette.white, fontFamily: DISPLAY_FONT, fontSize: 30 },
    mineBody: { flex: 1, gap: 4, alignItems: 'flex-start' },
    pctPill: { backgroundColor: palette.chalk, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 2 },
    pctText: { color: '#271D0A', fontSize: font.small, fontWeight: '900' },
    mineText: { color: palette.white, fontSize: font.body, fontWeight: '800' },
    mineNote: { color: palette.chalk, fontSize: font.small },
    podium: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm, paddingTop: space.sm },
    step: { flex: 1, alignItems: 'center', gap: 2 },
    stepName: { color: palette.ink, fontSize: font.small, fontWeight: '800', maxWidth: '100%' },
    stepValue: { color: palette.navy, fontFamily: DISPLAY_FONT, fontSize: font.lead },
    block: {
      alignSelf: 'stretch',
      borderTopLeftRadius: radius.md,
      borderTopRightRadius: radius.md,
      alignItems: 'center',
      paddingTop: space.xs,
      marginTop: space.xs,
    },
    blockRank: { color: palette.white, fontFamily: DISPLAY_FONT, fontSize: font.display - 6 },
    list: {
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.sm,
      paddingHorizontal: space.md,
    },
    row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 48 },
    rule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line },
    rank: { width: 32, color: palette.inkSoft, fontFamily: DISPLAY_FONT, fontSize: font.body, textAlign: 'center' },
    name: { flex: 1, color: palette.ink, fontSize: font.body, fontWeight: '700' },
    value: { color: palette.ink, fontFamily: DISPLAY_FONT, fontSize: font.body, fontVariant: ['tabular-nums'] },
    sub: { color: palette.inkSoft, fontSize: font.caption, minWidth: 24 },
  }),
);
