/**
 * Play history and ranked summary (handoff D, NEW-PROF-02). Presentation only: rows come from GET /v1/me/history
 * (keyset pages, newest first) and season lines from GET /v1/me/ranked. Times are shown in Taipei time.
 */
import { topicLabels } from '../src/lib/topic-catalog-query';
import { CutPanel } from '../src/components/block';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { EmptyView, ErrorView, SectionTitle, SkeletonRows } from '../src/components/campus';
import { Segmented, Tag } from '../src/components/game';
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
  const [tab, setTab] = useState<HistoryTab>('SOLO');
  const qc = useQueryClient();
  const topics = useQuery({
    queryKey: ['topics', 'names'],
    ...topicLabels(qc),
    staleTime: 600_000,
    queryFn: ({ signal }) => api<{ topics: { topicId: string; name: string }[] }>('/v1/topics?view=names', { signal }),
  });
  const topicName = (id: string | null) => topics.data?.topics.find((t) => t.topicId === id)?.name;
  const pages = useInfiniteQuery(
    historyPageOptions(tab, (path, signal) => api<HistoryPage>(path, { signal }), lowData),
  );
  const ranked = useQuery({
    queryKey: ['me', 'ranked'],
    queryFn: ({ signal }) => api<{ seasons: RankedSeasonView[] }>('/v1/me/ranked', { signal }),
    enabled: tab === 'MATCH',
  });
  const runs = pages.data?.pages.flatMap((p) => p.runs) ?? [];
  const matches = pages.data?.pages.flatMap((p) => p.matches) ?? [];
  const empty = tab === 'SOLO' ? runs.length === 0 : matches.length === 0;

  return (
    <Screen>
      <Segmented
        label="紀錄類別"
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

      <SectionTitle>{tab === 'SOLO' ? '單人紀錄' : tab === 'SURVIVAL' ? '近七天逛三園紀錄' : '對戰紀錄'}</SectionTitle>
      {(lowData || (pages.data?.pages.length ?? 0) > 1) && pages.data ? (
        <Button label="更新紀錄" kind="quiet" compact busy={pages.isRefetching} onPress={() => void pages.refetch()} />
      ) : null}
      {pages.error && pages.data ? <Banner kind="warn" text="暫時更新不了，先保留已載入的紀錄。" /> : null}
      {pages.isLoading ? (
        <SkeletonRows rows={4} />
      ) : pages.error && !pages.data ? (
        <ErrorView text={errorText(pages.error)} onRetry={() => void pages.refetch()} />
      ) : empty ? (
        <EmptyView
          text={
            tab === 'SOLO'
              ? '還沒有單人紀錄。玩一場經典闖關或主題挑戰吧。'
              : tab === 'SURVIVAL'
                ? '近七天沒有逛三園紀錄。'
                : '還沒有對戰紀錄。開個好友房試試？'
          }
        />
      ) : (
        <>
          <View style={{ gap: 9 }}>
            {tab === 'SOLO'
              ? runs.map((r) => (
                  <Entry
                    key={r.run_id}
                    when={whenText(r.ended_at ?? r.started_at)}
                    title={runTitle(r, labels, topicName(r.topic_id))}
                    result={runResult(r)}
                  />
                ))
              : matches.map((m) => (
                  <Entry
                    key={m.match_id}
                    when={whenText(m.ended_at)}
                    title={matchTitle(m, labels)}
                    result={matchResult(m)}
                  />
                ))}
          </View>
          {pages.hasNextPage && (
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

/** One finished game: what was played and when, and how it ended. */
function Entry({ when, title, result }: { when: string; title: string; result: string }) {
  const styles = useStyles();
  // a plain score is worth large figures; a longer outcome gets a line of its own
  const short = Array.from(result).length <= 9;
  // the name of the game alone on its line; how it was played stands with the date
  const [game, ...how] = title.split('・');
  return (
    <CutPanel cut={12} lip={5} style={styles.entry} label={`${when}，${title}，${result}`}>
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={styles.title}>{game}</Text>
        {short ? null : <Text style={styles.result}>{result}</Text>}
        <Text style={styles.when}>{[...how, when].join('　')}</Text>
      </View>
      {short ? <Text style={styles.score}>{result}</Text> : null}
    </CutPanel>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    season: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md },
    seasonName: { color: palette.ink, fontSize: font.body, fontFamily: DISPLAY_FONT },
    seasonLine: { fontFamily: DISPLAY_FONT, color: palette.inkSoft, fontSize: font.small },
    seasonNum: { color: palette.navy, fontFamily: DISPLAY_FONT, fontSize: font.title },
    entry: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 9 },
    title: { color: '#FFFFFF', fontSize: 19, lineHeight: 26, fontFamily: DISPLAY_FONT },
    when: { color: '#DCE6FF', fontSize: 14, lineHeight: 20, fontFamily: DISPLAY_FONT },
    result: { color: '#FFE27A', fontSize: 16, lineHeight: 23, fontFamily: DISPLAY_FONT },
    score: { color: '#FFE27A', fontSize: 25, lineHeight: 34, fontFamily: DISPLAY_FONT },
  }),
);
