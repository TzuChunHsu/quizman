/** Seasonal ranked leaderboards per answer mode. The server remains authoritative for tier and position. */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { EmptyView, ErrorView, SkeletonRows } from '../src/components/campus';
import { ArenaBackdrop, arenaInk } from '../src/components/arena-stage';
import { Segmented } from '../src/components/game';
import { Icon } from '../src/components/icons';
import { Screen } from '../src/components/ui';
import { api, errorText } from '../src/lib/api';
import { RankBadge } from '../src/components/rank-badge';
import {
  myRankPath,
  myRankText,
  myRankUpdatedText,
  rankTierLabel,
  type MyRankEntry,
} from '../src/lib/leaderboard.logic';
import type { AnswerMode } from '../src/lib/types';
import { rankedModeLabels } from '../src/lib/remote-config.logic';
import { useDisplay } from '../src/state/display';
import { useSession } from '../src/state/session';
import { DISPLAY_FONT, font, lip, usePalette, makeThemedStyles, radius, space } from '../src/theme';

interface Entry {
  rank: number;
  name: string;
  rating?: number;
  tier?: string;
}

export default function Leaderboard() {
  const palette = usePalette();
  const styles = useStyles();
  const baseLabels = useDisplay((x) => x.display.ui.answerModeLabels);
  const quizDuel = useDisplay((x) => x.display.quizDuel);
  const me = useSession((x) => x.me);
  const staleTime = useSession((s) => s.settings.lowDataMode) ? 120_000 : 30_000;
  const [mode, setMode] = useState<AnswerMode>('MULTIPLE_CHOICE');
  const path = `/v1/leaderboards/ranked?answerMode=${mode}&top=100`;
  const q = useQuery({
    queryKey: ['board', path],
    staleTime,
    queryFn: ({ signal }) => api<{ entries: Entry[] }>(path, { auth: false, signal }),
  });
  const minePath = myRankPath('ranked', mode);
  const mine = useQuery({
    queryKey: ['board-mine', me?.userId, minePath],
    enabled: !!me && !me.isGuest,
    staleTime,
    queryFn: ({ signal }) => api<{ entry: MyRankEntry | null }>(minePath, { signal }),
  });
  const value = (e: Entry) => `${e.rating ?? '—'}`;
  const sub = (e: Entry) => rankTierLabel(e.tier) ?? '';
  const entries = q.data?.entries ?? [];
  const top = entries.filter((e) => e.rank <= 3).slice(0, 3);
  const rest = entries.filter((e) => !top.includes(e));

  const labels = rankedModeLabels(baseLabels, quizDuel);
  return (
    <Screen scroll={false} backdrop={<ArenaBackdrop />}>
      <FlatList
        data={rest}
        keyExtractor={(e) => String(e.rank) + ':' + e.name}
        initialNumToRender={12}
        maxToRenderPerBatch={10}
        windowSize={7}
        ListHeaderComponent={
          <View style={styles.header}>
            <Segmented
              label="作答方式"
              options={[
                { value: 'MULTIPLE_CHOICE' as AnswerMode, label: labels.MULTIPLE_CHOICE },
                { value: 'TEXT_ENTRY' as AnswerMode, label: labels.TEXT_ENTRY },
              ]}
              value={mode}
              onChange={setMode}
            />
            <Text style={styles.season}>本季前 100 名</Text>

            {mine.data && (
              <View
                style={styles.mine}
                accessible
                accessibilityLabel={[myRankText('ranked', mine.data.entry), myRankUpdatedText(mine.data.entry)]
                  .filter(Boolean)
                  .join('，')}
              >
                <Icon name="idcard" size={20} color={palette.chalk} />
                <View style={styles.mineBody}>
                  <Text style={styles.mineText}>
                    {myRankText('ranked', mine.data.entry)}
                    {mine.data.entry?.topPct ? ` · 約前 ${mine.data.entry.topPct}%` : ''}
                  </Text>
                  {myRankUpdatedText(mine.data.entry) && (
                    <Text style={styles.mineNote}>{myRankUpdatedText(mine.data.entry)}</Text>
                  )}
                </View>
              </View>
            )}

            {q.isLoading ? (
              <SkeletonRows rows={5} />
            ) : q.error ? (
              <ErrorView text={errorText(q.error)} onRetry={() => void q.refetch()} />
            ) : entries.length === 0 ? (
              <EmptyView text="本季還沒有人上榜，第一名等你來拿。" />
            ) : (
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
                      <RankBadge tier={e.tier} size={40} />
                      <Text style={styles.stepName} numberOfLines={1}>
                        {e.name}
                      </Text>
                      <Text style={styles.stepValue}>{value(e)}</Text>
                      {sub(e) ? <Text style={styles.sub}>{sub(e)}</Text> : null}
                      <View
                        style={[styles.block, { height: h, backgroundColor: [palette.gold, '#8C96A8', '#A86A3C'][i] }]}
                      >
                        <Text style={styles.blockRank}>{e.rank}</Text>
                      </View>
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        }
        renderItem={({ item: e, index }) => (
          <View
            style={[styles.row, index > 0 && styles.rule]}
            accessible
            accessibilityLabel={`第 ${e.rank} 名 ${e.name} ${value(e)} ${sub(e)}`}
          >
            <Text style={styles.rank}>{e.rank}</Text>
            <RankBadge tier={e.tier} size={28} />
            <Text style={styles.name} numberOfLines={1}>
              {e.name}
            </Text>
            <Text style={styles.value}>{value(e)}</Text>
            {sub(e) ? <Text style={styles.sub}>{sub(e)}</Text> : null}
          </View>
        )}
      />
    </Screen>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    header: { gap: space.sm, marginBottom: space.sm },
    season: { color: arenaInk.text, fontSize: font.small, fontWeight: '800' },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    mine: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      backgroundColor: palette.navyFill,
      borderRadius: radius.md,
      padding: space.md,
      borderBottomWidth: lip.sm,
      borderBottomColor: palette.navyDeep,
    },
    mineBody: { flex: 1, gap: 2 },
    mineText: { color: palette.white, fontSize: font.body, fontWeight: '800' },
    mineNote: { color: palette.chalk, fontSize: font.small },
    podium: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm, paddingTop: space.sm },
    step: { flex: 1, alignItems: 'center', gap: 2 },
    stepName: { color: arenaInk.text, fontSize: font.small, fontWeight: '800', maxWidth: '100%' },
    stepValue: { color: palette.chalk, fontFamily: DISPLAY_FONT, fontSize: font.lead },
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
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: 48,
      paddingHorizontal: 8,
      backgroundColor: '#132744',
    },
    rule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line },
    rank: { width: 32, color: arenaInk.text, fontFamily: DISPLAY_FONT, fontSize: font.body, textAlign: 'center' },
    name: { flex: 1, color: arenaInk.text, fontSize: font.body, fontWeight: '700' },
    value: { color: palette.chalk, fontFamily: DISPLAY_FONT, fontSize: font.body, fontVariant: ['tabular-nums'] },
    sub: { color: arenaInk.text, fontSize: font.caption, minWidth: 24 },
  }),
);
