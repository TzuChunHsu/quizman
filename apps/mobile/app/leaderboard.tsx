/**
 * Leaderboards (排行榜): ranked, classic and per-topic boards, each per answer mode. The top three stand on a
 * sports-day podium; the rest are a ruled list. The player's own place comes from /v1/me/leaderboard-rank (the
 * server applies the board's filters and tie order). Guests never appear on boards (server rule).
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Chip, EmptyView, ErrorView, SkeletonRows, Stars } from '../src/components/campus';
import { Segmented } from '../src/components/game';
import { Icon } from '../src/components/icons';
import { Screen } from '../src/components/ui';
import { api, errorText } from '../src/lib/api';
import {
  myRankPath,
  myRankText,
  myRankUpdatedText,
  type BoardKind,
  type MyRankEntry,
} from '../src/lib/leaderboard.logic';
import type { AnswerMode, Difficulty } from '../src/lib/types';
import { useDisplay } from '../src/state/display';
import { DISPLAY_FONT, font, lip, palette, radius, space } from '../src/theme';

const TIER: Record<string, string> = {
  BRONZE: '銅',
  SILVER: '銀',
  GOLD: '金',
  PLATINUM: '白金',
  DIAMOND: '鑽石', // rank tier name, not the retired currency
  MASTER: '大師',
  GRANDMASTER: '宗師',
  LEGEND: '傳奇',
};
const DIFF: Record<Difficulty, string> = { EASY: '簡單', NORMAL: '普通', HARD: '困難' };
const PODIUM = [palette.gold, '#8C96A8', '#A86A3C'] as const;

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
  const labels = useDisplay((x) => x.display.ui.answerModeLabels);
  const [kind, setKind] = useState<BoardKind>('ranked');
  const [mode, setMode] = useState<AnswerMode>('MULTIPLE_CHOICE');
  const [topicId, setTopicId] = useState<string | null>(null);
  const [difficulty, setDifficulty] = useState<Difficulty>('NORMAL');
  const topics = useQuery({
    queryKey: ['topics'],
    queryFn: () => api<{ topics: { topicId: string; name: string }[] }>('/v1/topics'),
    enabled: kind === 'topic',
  });
  const path =
    kind === 'topic'
      ? topicId
        ? `/v1/leaderboards/topics/${topicId}?answerMode=${mode}&difficulty=${difficulty}`
        : null
      : `/v1/leaderboards/${kind}?answerMode=${mode}`;
  const q = useQuery({
    queryKey: ['board', path],
    queryFn: () => api<{ entries: Entry[] }>(path!, { auth: false }),
    enabled: path !== null,
  });
  const minePath = myRankPath(kind, mode, topicId, difficulty);
  const mine = useQuery({
    queryKey: ['board-mine', minePath],
    queryFn: () => api<{ entry: MyRankEntry | null }>(minePath!),
    enabled: minePath !== null,
  });
  const value = (e: Entry) =>
    kind === 'ranked' ? `${e.rating ?? '—'}` : kind === 'topic' ? `${e.correct ?? 0} 題` : `${e.score ?? 0}`;
  const sub = (e: Entry) => (kind === 'ranked' ? (TIER[e.tier ?? ''] ?? '') : kind === 'classic' ? '分' : '');
  const entries = q.data?.entries ?? [];
  const top = entries.filter((e) => e.rank <= 3).slice(0, 3);
  const rest = entries.filter((e) => !top.includes(e));

  return (
    <Screen>
      <Segmented
        label="榜單"
        options={[
          { value: 'ranked' as BoardKind, label: '排位' },
          { value: 'classic' as BoardKind, label: '經典' },
          { value: 'topic' as BoardKind, label: '主題' },
        ]}
        value={kind}
        onChange={setKind}
      />
      <Segmented
        label="作答方式"
        options={[
          { value: 'MULTIPLE_CHOICE' as AnswerMode, label: labels.MULTIPLE_CHOICE },
          { value: 'TEXT_ENTRY' as AnswerMode, label: labels.TEXT_ENTRY },
        ]}
        value={mode}
        onChange={setMode}
      />
      {kind === 'topic' && (
        <>
          <View style={styles.chips}>
            {topics.data?.topics.map((t) => (
              <Chip
                key={t.topicId}
                label={t.name}
                selected={topicId === t.topicId}
                onPress={() => setTopicId(t.topicId)}
              />
            ))}
          </View>
          <Segmented
            label="難度"
            options={(Object.keys(DIFF) as Difficulty[]).map((d) => ({ value: d, label: DIFF[d] }))}
            value={difficulty}
            onChange={setDifficulty}
          />
        </>
      )}

      {mine.data && (
        <View
          style={styles.mine}
          accessible
          accessibilityLabel={[myRankText(kind, mine.data.entry), myRankUpdatedText(mine.data.entry)]
            .filter(Boolean)
            .join('，')}
        >
          <Icon name="idcard" size={20} color={palette.chalk} />
          <View style={styles.mineBody}>
            <Text style={styles.mineText}>{myRankText(kind, mine.data.entry)}</Text>
            {myRankUpdatedText(mine.data.entry) && (
              <Text style={styles.mineNote}>{myRankUpdatedText(mine.data.entry)}</Text>
            )}
          </View>
        </View>
      )}

      {kind === 'topic' && !topicId ? (
        <EmptyView text="先選一個主題，就能看到這一科的排行。" />
      ) : q.isLoading ? (
        <SkeletonRows rows={5} />
      ) : q.error ? (
        <ErrorView text={errorText(q.error)} onRetry={() => void q.refetch()} />
      ) : entries.length === 0 ? (
        <EmptyView
          text={kind === 'topic' ? '這一科還沒有人上榜，第一名等你來拿。' : '本季還沒有人上榜，第一名等你來拿。'}
        />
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
                  <Text style={styles.stepName} numberOfLines={1}>
                    {e.name}
                  </Text>
                  <Text style={styles.stepValue}>{value(e)}</Text>
                  {kind === 'topic' && e.stars ? <Stars count={e.stars} size={12} /> : null}
                  <View style={[styles.block, { height: h, backgroundColor: PODIUM[i] }]}>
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
                  <Text style={styles.name} numberOfLines={1}>
                    {e.name}
                  </Text>
                  {kind === 'topic' && e.stars ? <Stars count={e.stars} size={12} /> : null}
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

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  mine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    backgroundColor: palette.navy,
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
});
