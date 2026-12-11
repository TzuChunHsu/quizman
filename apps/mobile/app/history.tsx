/**
 * Play history and ranked summary (handoff D, NEW-PROF-02). Presentation only: rows come from GET /v1/me/history
 * (keyset pages, newest first) and season lines from GET /v1/me/ranked. Times are shown in Taipei time.
 */
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Chip, EmptyView, ErrorView, LoadingView, SectionTitle } from '../src/components/campus';
import { Body, Button, Card, Row, Screen, Title } from '../src/components/ui';
import { api, errorText } from '../src/lib/api';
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
import { useDisplay } from '../src/state/display';

type Tab = 'SOLO' | 'MATCH';
const PAGE = 20;

export default function History() {
  const labels = useDisplay((x) => x.display.ui.answerModeLabels);
  const [tab, setTab] = useState<Tab>('SOLO');
  const topics = useQuery({
    queryKey: ['topics'],
    queryFn: () => api<{ topics: { topicId: string; name: string }[] }>('/v1/topics'),
  });
  const topicName = (id: string | null) => topics.data?.topics.find((t) => t.topicId === id)?.name;
  const pages = useInfiniteQuery({
    queryKey: ['me', 'history', tab],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const qs = new URLSearchParams({ type: tab, limit: String(PAGE) });
      if (pageParam) qs.set(tab === 'SOLO' ? 'runsBefore' : 'matchesBefore', pageParam);
      return api<HistoryPage>(`/v1/me/history?${qs.toString()}`);
    },
    getNextPageParam: (last) => (tab === 'SOLO' ? last.nextRunsCursor : last.nextMatchesCursor),
  });
  const ranked = useQuery({
    queryKey: ['me', 'ranked'],
    queryFn: () => api<{ seasons: RankedSeasonView[] }>('/v1/me/ranked'),
    enabled: tab === 'MATCH',
  });
  const runs = pages.data?.pages.flatMap((p) => p.runs) ?? [];
  const matches = pages.data?.pages.flatMap((p) => p.matches) ?? [];
  const empty = tab === 'SOLO' ? runs.length === 0 : matches.length === 0;

  return (
    <Screen>
      <Row>
        <Chip label="單人" selected={tab === 'SOLO'} onPress={() => setTab('SOLO')} />
        <Chip label="對戰" selected={tab === 'MATCH'} onPress={() => setTab('MATCH')} />
      </Row>

      {tab === 'MATCH' && ranked.data && ranked.data.seasons.length > 0 && (
        <>
          <SectionTitle>排位賽季</SectionTitle>
          {orderSeasons(ranked.data.seasons).map((s) => (
            <Card key={`${s.seasonId}:${s.answerMode}`}>
              <Title>
                {s.seasonName}・{labels[s.answerMode]}
                {s.current ? '（本季）' : ''}
              </Title>
              <Body>
                積分 {s.rating}・最高 {s.peakRating}・{s.games} 場
              </Body>
              <Body muted>{rankedLine(s)}</Body>
            </Card>
          ))}
        </>
      )}

      <SectionTitle>{tab === 'SOLO' ? '單人紀錄' : '對戰紀錄'}</SectionTitle>
      {pages.isLoading ? (
        <LoadingView />
      ) : pages.error ? (
        <ErrorView text={errorText(pages.error)} onRetry={() => void pages.refetch()} />
      ) : empty ? (
        <EmptyView
          text={tab === 'SOLO' ? '還沒有單人紀錄。玩一場經典闖關或主題考試吧。' : '還沒有對戰紀錄。'}
          glyph="🗂️"
        />
      ) : (
        <>
          {tab === 'SOLO'
            ? runs.map((r) => (
                <Card key={r.run_id}>
                  <Title>{runTitle(r, labels, topicName(r.topic_id))}</Title>
                  <Body>{runResult(r)}</Body>
                  <Body muted>{whenText(r.ended_at ?? r.started_at)}</Body>
                </Card>
              ))
            : matches.map((m) => (
                <Card key={m.match_id}>
                  <Title>{matchTitle(m, labels)}</Title>
                  <Body>{matchResult(m)}</Body>
                  <Body muted>{whenText(m.ended_at)}</Body>
                </Card>
              ))}
          {pages.hasNextPage && (
            <Button
              label="載入更多"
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
