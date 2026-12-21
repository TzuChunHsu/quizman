import { stageChrome as ink } from '../src/lib/stage-chrome';
/** Seasonal ranked leaderboards per answer mode. The server remains authoritative for tier and position. */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { ArenaArtShade, ArenaBackdrop, arenaInk } from '../src/components/arena-stage';
import { Image } from 'expo-image';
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
import { DISPLAY_FONT, font, radius, space } from '../src/theme';

interface Entry {
  rank: number;
  name: string;
  rating?: number;
  tier?: string;
}

export default function Leaderboard() {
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
        contentContainerStyle={styles.content}
        ListHeaderComponent={
          <View style={styles.header}>
            <View style={styles.selector} accessibilityLabel="作答方式">
              {(['MULTIPLE_CHOICE', 'TEXT_ENTRY'] as const).map((key) => (
                <Pressable
                  key={key}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: mode === key }}
                  onPress={() => setMode(key)}
                  style={({ pressed }) => [styles.tab, mode === key && styles.tabSelected, pressed && styles.pressed]}
                >
                  <Text style={[styles.tabLabel, mode === key && styles.tabTextSelected]}>{labels[key]}</Text>
                </Pressable>
              ))}
            </View>
            <View style={styles.seasonHeader}>
              <Text accessibilityRole="header" style={styles.season}>
                本季前 100 名
              </Text>
              <Text style={styles.seasonNote}>積分榜</Text>
            </View>

            {mine.data && (
              <View
                style={styles.mine}
                accessible
                accessibilityLabel={[myRankText('ranked', mine.data.entry), myRankUpdatedText(mine.data.entry)]
                  .filter(Boolean)
                  .join('，')}
              >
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
              <View style={styles.stateRow} accessibilityLiveRegion="polite">
                <ActivityIndicator color={score.gold} />
                <Text style={styles.stateDetail}>正在更新本季排名</Text>
              </View>
            ) : q.error ? (
              <View style={styles.statePanel}>
                <Text style={styles.stateTitle}>暫時讀不到榜單</Text>
                <Text style={styles.stateDetail}>{errorText(q.error)}</Text>
                <Pressable accessibilityRole="button" style={styles.retry} onPress={() => void q.refetch()}>
                  <Text style={styles.tabLabel}>重新讀取</Text>
                </Pressable>
              </View>
            ) : entries.length === 0 ? (
              <View style={[styles.statePanel, styles.empty]}>
                <Image
                  source={require('../assets/round2/arena-leaderboard.webp')}
                  style={styles.emptyArt}
                  contentPosition={{ left: '50%', top: '25%' }}
                  contentFit="cover"
                  accessible={false}
                />
                <ArenaArtShade color={score.surface} />
                <Text accessibilityRole="header" style={styles.stateTitle}>
                  榜首席位等你
                </Text>
                <Text style={styles.stateDetail}>本季還沒有人上榜。</Text>
              </View>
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
                        style={[styles.block, { height: h, backgroundColor: [score.gold, '#C5C9D0', '#D5AC8A'][i] }]}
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
            style={[styles.row, index % 2 === 1 && styles.altRow]}
            accessible
            accessibilityLabel={`第 ${e.rank} 名 ${e.name} ${value(e)} ${sub(e)}`}
          >
            <Text style={styles.rank}>{e.rank}</Text>
            <RankBadge tier={e.tier} size={28} />
            <View style={styles.player}>
              <Text style={styles.name} numberOfLines={1}>
                {e.name}
              </Text>
              {sub(e) ? <Text style={styles.sub}>{sub(e)}</Text> : null}
            </View>
            <Text style={styles.value}>{value(e)}</Text>
          </View>
        )}
      />
    </Screen>
  );
}

const score = {
  surface: ink.panel,
  inset: '#1E2D45',
  line: ink.seam,
  gold: ink.gold,
  text: ink.ink,
  muted: ink.soft,
  ink: ink.shell,
} as const;
const styles = StyleSheet.create({
  content: { paddingBottom: space.md },
  header: { gap: 10, marginBottom: 10 },
  selector: {
    flexDirection: 'row',
    gap: 3,
    padding: 4,
    borderRadius: 9,
    backgroundColor: score.surface,
    borderWidth: 1,
    borderColor: score.line,
  },
  tab: {
    flex: 1,
    minHeight: 44,
    borderRadius: 6,
    paddingHorizontal: 4,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabSelected: { backgroundColor: score.gold },
  tabLabel: { color: score.text, fontWeight: '800', fontSize: font.small, textAlign: 'center' },
  tabTextSelected: { color: score.ink },
  pressed: { opacity: 0.84 },
  seasonHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 6 },
  season: { color: arenaInk.text, fontFamily: DISPLAY_FONT, fontSize: font.lead, flex: 1 },
  seasonNote: { color: score.muted, fontSize: font.small, fontWeight: '700' },
  mine: {
    backgroundColor: score.inset,
    borderLeftWidth: 3,
    borderLeftColor: score.gold,
    borderRadius: radius.md,
    padding: 11,
  },
  mineBody: { gap: 3 },
  mineText: { color: score.text, fontSize: font.body, fontWeight: '800' },
  mineNote: { color: score.muted, fontSize: font.small },
  stateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 14,
    backgroundColor: score.surface,
    borderRadius: 10,
  },
  statePanel: {
    gap: 5,
    overflow: 'hidden',
    padding: 16,
    backgroundColor: score.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: score.line,
  },
  stateTitle: { color: score.text, fontFamily: DISPLAY_FONT, fontSize: font.title },
  stateDetail: { color: score.muted, fontSize: font.body },
  empty: { minHeight: 152, justifyContent: 'flex-end' },
  emptyArt: { position: 'absolute', height: '100%', width: '61%', right: 0 },
  retry: {
    minHeight: 44,
    alignSelf: 'flex-start',
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 6,
    backgroundColor: score.inset,
  },
  podium: { flexDirection: 'row', alignItems: 'flex-end', gap: 7, paddingTop: 4 },
  step: { flex: 1, alignItems: 'center', gap: 3 },
  stepName: { color: score.text, fontSize: font.small, fontWeight: '800', maxWidth: '100%' },
  stepValue: { color: score.gold, fontFamily: DISPLAY_FONT, fontSize: font.lead },
  block: {
    alignSelf: 'stretch',
    borderTopLeftRadius: radius.md,
    borderTopRightRadius: radius.md,
    alignItems: 'center',
    paddingTop: 4,
    marginTop: 3,
  },
  blockRank: { color: score.ink, fontFamily: DISPLAY_FONT, fontSize: font.display - 6 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 56,
    paddingVertical: 7,
    paddingHorizontal: 9,
    backgroundColor: score.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: score.line,
  },
  altRow: { backgroundColor: score.inset },
  rank: { minWidth: 32, color: score.muted, fontFamily: DISPLAY_FONT, fontSize: font.body, textAlign: 'center' },
  player: { flex: 1, gap: 2 },
  name: { color: score.text, fontSize: font.body, fontWeight: '800' },
  value: { color: score.gold, fontFamily: DISPLAY_FONT, fontSize: font.lead, fontVariant: ['tabular-nums'] },
  sub: { color: score.muted, fontSize: font.caption },
});
