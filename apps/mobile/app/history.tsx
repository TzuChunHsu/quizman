/**
 * Play history and ranked summary (handoff D, NEW-PROF-02). Presentation only: solo rows come from GET /v1/me/history
 * (keyset pages, newest first), matches from the phone (lib/match-log.ts) and season lines from GET /v1/me/ranked. Times are shown in Taipei time.
 */
import { topicLabels } from '../src/lib/topic-catalog-query';
import { CutPanel } from '../src/components/block';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { EmptyView, ErrorView, SectionTitle, SkeletonRows } from '../src/components/campus';
import { Segmented, Tag } from '../src/components/game';
import { HistoryEntry } from '../src/components/history-entry';
import { Banner, Button, Screen } from '../src/components/ui';
import { api, errorText } from '../src/lib/api';
import { historyPageOptions, type HistoryTab } from '../src/lib/history-queries';
import {
  matchResult,
  matchTitle,
  orderSeasons,
  rankedLine,
  runResult,
  runTitle,
  whenText,
  type HistoryPage,
  type RankedSeasonView,
} from '../src/lib/history.logic';
import { useMatchLog } from '../src/lib/match-log';
import { isSurvivalMatch, MATCH_LOG_DAYS } from '../src/lib/match-log.logic';
import { rankProgressText } from '../src/lib/experience';
import { rankedModeLabels } from '../src/lib/remote-config.logic';
import { useDisplay } from '../src/state/display';
import { useSession } from '../src/state/session';
import { DISPLAY_FONT, font, makeThemedStyles, space } from '../src/theme';

export default function History() {
  const styles = useStyles();
  const labels = useDisplay((x) => x.display.ui.answerModeLabels);
  const quizDuel = useDisplay((x) => x.display.quizDuel);
  // a ranked typed season is 極限攻防, which every other ranked page calls it
  const rankedLabels = rankedModeLabels(labels, quizDuel);
  const lowData = useSession((state) => !!state.settings.lowDataMode);
  const { tab: opened } = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<HistoryTab>(opened === 'MATCH' ? 'MATCH' : 'SOLO');
  const qc = useQueryClient();
  const topics = useQuery({
    queryKey: ['topics', 'names'],
    ...topicLabels(qc),
    staleTime: 600_000,
    queryFn: ({ signal }) => api<{ topics: { topicId: string; name: string }[] }>('/v1/topics?view=names', { signal }),
  });
  const topicName = (id: string | null) => topics.data?.topics.find((t) => t.topicId === id)?.name;
  const pages = useInfiniteQuery({
    ...historyPageOptions('SOLO', (path, signal) => api<HistoryPage>(path, { signal }), lowData),
    enabled: tab === 'SOLO',
  });
  const log = useMatchLog(tab !== 'SOLO');
  const ranked = useQuery({
    queryKey: ['me', 'ranked'],
    queryFn: ({ signal }) => api<{ seasons: RankedSeasonView[] }>('/v1/me/ranked', { signal }),
    enabled: tab === 'MATCH',
  });
  const runs = pages.data?.pages.flatMap((p) => p.runs) ?? [];
  const matches = (log.data ?? []).filter((m) => isSurvivalMatch(m) === (tab === 'SURVIVAL'));
  const list = tab === 'SOLO' ? pages : log;
  const empty = tab === 'SOLO' ? runs.length === 0 : matches.length === 0;

  return (
    <Screen>
      <Segmented
        label="紀錄類別"
        hideLabel
        options={[
          { value: 'SOLO' as HistoryTab, label: '單人' },
          { value: 'MATCH' as HistoryTab, label: '對戰' },
          { value: 'SURVIVAL' as HistoryTab, label: '逛三園' },
        ]}
        value={tab}
        onChange={setTab}
      />

      {tab === 'MATCH' && ranked.data && ranked.data.seasons.length > 0 && (
        <>
          <SectionTitle>排位賽季</SectionTitle>
          {orderSeasons(ranked.data.seasons).map((s) => (
            <CutPanel cut={14} lip={5} key={`${s.seasonId}:${s.answerMode}`} style={styles.season}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.seasonName}>
                  {s.seasonName}・{rankedLabels[s.answerMode]}
                </Text>
                <Text style={styles.seasonLine}>{rankedLine(s)}</Text>
                {s.current && s.progress ? <Text style={styles.seasonLine}>{rankProgressText(s.progress)}</Text> : null}
              </View>
              {s.current ? <Tag text="本季" tone="corgi" /> : null}
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={styles.seasonNum}>{s.rating}</Text>
                <Text style={styles.seasonLine}>
                  最高 {s.peakRating}・{s.games} 場
                </Text>
              </View>
            </CutPanel>
          ))}
        </>
      )}

      {tab === 'SOLO' ? null : (
        <>
          <SectionTitle
            right={
              <Button
                compact
                kind="quiet"
                label="補回近期紀錄"
                busy={log.restore.isPending}
                onPress={() => log.restore.mutate()}
              />
            }
          >{`本機近 ${MATCH_LOG_DAYS} 天`}</SectionTitle>
          {log.restore.isError ? <Banner kind="warn" text="暫時無法補回紀錄，本機資料已保留。" /> : null}
        </>
      )}
      {tab === 'SOLO' && (lowData || (pages.data?.pages.length ?? 0) > 1) && pages.data ? (
        <Button label="更新紀錄" kind="quiet" compact busy={pages.isRefetching} onPress={() => void pages.refetch()} />
      ) : null}
      {list.error && list.data ? <Banner kind="warn" text="暫時更新不了，先保留已載入的紀錄。" /> : null}
      {list.isLoading ? (
        <SkeletonRows rows={4} />
      ) : list.error && !list.data ? (
        <ErrorView text={errorText(list.error)} onRetry={() => void list.refetch()} />
      ) : empty ? (
        <EmptyView
          text={
            tab === 'SOLO'
              ? '還沒有單人紀錄。玩一場經典闖關或主題挑戰吧。'
              : tab === 'SURVIVAL'
                ? '近 30 天沒有逛三園紀錄。'
                : '近 30 天沒有對戰紀錄。開個好友房試試？'
          }
        />
      ) : (
        <>
          <View style={{ gap: 9 }}>
            {tab === 'SOLO'
              ? runs.map((r) => (
                  <HistoryEntry
                    key={r.run_id}
                    when={whenText(r.ended_at ?? r.started_at)}
                    title={runTitle(r, labels, topicName(r.topic_id))}
                    result={runResult(r)}
                  />
                ))
              : matches.map((m) => (
                  <HistoryEntry
                    key={m.match_id}
                    when={whenText(m.ended_at)}
                    title={matchTitle(m, labels)}
                    result={matchResult(m)}
                  />
                ))}
          </View>
          {tab === 'SOLO' && pages.hasNextPage && (
            <Button
              label="載入更早的紀錄"
              kind="secondary"
              busy={pages.isFetchingNextPage}
              onPress={() => void pages.fetchNextPage()}
            />
          )}
        </>
      )}
    </Screen>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    season: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md },
    seasonName: { color: palette.ink, fontSize: font.body, fontFamily: DISPLAY_FONT },
    seasonLine: { fontFamily: DISPLAY_FONT, color: palette.inkSoft, fontSize: font.small },
    seasonNum: { color: palette.navy, fontFamily: DISPLAY_FONT, fontSize: font.title },
  }),
);
