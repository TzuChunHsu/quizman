/**
 * Profile record (handoff D, NEW-PROF-01..04): server statistics, achievements and milestones.
 * Presentation only: every number comes from GET /v1/me/stats and GET /v1/me/achievements.
 */
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { api, errorText } from '../lib/api';
import {
  RARITY_LABEL,
  collectionText,
  milestoneText,
  orderedScopes,
  pctText,
  scopeLabel,
  sortAchievements,
  type AwardsView,
  type StatsView,
} from '../lib/record.logic';
import { showcaseItems } from '../lib/achievements.logic';
import { useDisplay } from '../state/display';
import { EmptyView, ErrorView, LoadingView, ProgressBar, SectionTitle } from './campus';
import { Body, Button, Card, Row, Title } from './ui';

/** The profile shows the first few (unlocked newest first, then closest to done); the rest are on /achievements. */
const PREVIEW_COUNT = 4;

export function PlayerRecord() {
  const labels = useDisplay((x) => x.display.ui.answerModeLabels);
  const [showAll, setShowAll] = useState(false);
  const router = useRouter();
  const stats = useQuery({ queryKey: ['me', 'stats'], queryFn: () => api<StatsView>('/v1/me/stats') });
  const awards = useQuery({ queryKey: ['me', 'achievements'], queryFn: () => api<AwardsView>('/v1/me/achievements') });

  return (
    <>
      <SectionTitle>我的戰績</SectionTitle>
      {stats.isLoading ? (
        <LoadingView />
      ) : stats.error ? (
        <ErrorView text={errorText(stats.error)} onRetry={() => void stats.refetch()} />
      ) : !stats.data || stats.data.scopes.length === 0 ? (
        <EmptyView text="還沒有完成的對局。完成一場考試後，戰績會顯示在這裡。" glyph="📊" />
      ) : (
        <>
          {orderedScopes(stats.data.scopes)
            .filter((s) => showAll || !s.scope.includes(':'))
            .map((s) => (
              <Card key={s.scope}>
                <Title>{scopeLabel(s.scope, labels)}</Title>
                <Body>
                  {s.games} 場・作答 {s.questions} 題・答對 {s.correct} 題・正確率 {pctText(s.accuracyPct)}
                </Body>
                {s.bestStreak !== null && s.bestStreak > 0 && <Body muted>單局最高連對 {s.bestStreak} 題</Body>}
                {s.wins !== undefined && (
                  <Body>
                    {s.wins} 勝 {s.losses} 敗 {s.draws} 和・勝率 {pctText(s.winRatePct)}
                  </Body>
                )}
                {s.bestLevels !== null && (
                  <Body muted>
                    最佳紀錄：{s.bestLevels} 關
                    {s.bestScore !== null ? `・${s.bestScore.toLocaleString('zh-TW')} 分` : ''}
                  </Body>
                )}
              </Card>
            ))}
          <Card>
            <Body muted>主題三星：{stats.data.threeStarTiers} 個難度</Body>
            {collectionText(stats.data.collection) ? <Body muted>{collectionText(stats.data.collection)}</Body> : null}
            <Button
              label={showAll ? '收起作答方式細項' : '依作答方式查看'}
              kind="secondary"
              onPress={() => setShowAll((v) => !v)}
            />
            <Button label="查看對局紀錄" kind="secondary" onPress={() => router.push('/history')} />
          </Card>
        </>
      )}

      <SectionTitle
        right={awards.data ? <Body muted>{`${awards.data.unlockedCount}/${awards.data.total}`}</Body> : undefined}
      >
        成就
      </SectionTitle>
      {awards.isLoading ? (
        <LoadingView />
      ) : awards.error ? (
        <ErrorView text={errorText(awards.error)} onRetry={() => void awards.refetch()} />
      ) : awards.data ? (
        <>
          {showcaseItems(awards.data.achievements, awards.data.showcase).length > 0 && (
            <Card>
              <Body muted>展示中</Body>
              <Row style={{ flexWrap: 'wrap' }}>
                {showcaseItems(awards.data.achievements, awards.data.showcase).map((a) => (
                  <Body key={a.id}>
                    🏅 {a.title}（{RARITY_LABEL[a.rarity]}）{'  '}
                  </Body>
                ))}
              </Row>
            </Card>
          )}
          <Card>
            {sortAchievements(awards.data.achievements)
              .slice(0, PREVIEW_COUNT)
              .map((a) => (
                <Row key={a.id} style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <Body style={{ flex: 1 }}>
                    {a.state === 'UNLOCKED' ? '🏅' : a.hidden ? '❔' : '🔒'} {a.title}（{RARITY_LABEL[a.rarity]}）{'\n'}
                    {a.description}
                    {a.progress && a.state !== 'UNLOCKED' ? `　${a.progress.value}/${a.progress.target}` : ''}
                  </Body>
                </Row>
              ))}
            <Button
              label={`查看全部成就與展示（${awards.data.total}）`}
              kind="secondary"
              onPress={() => router.push('/achievements')}
            />
          </Card>
          <SectionTitle>里程碑</SectionTitle>
          <Card>
            {awards.data.milestones.map((m) => (
              <Body key={m.id}>
                {milestoneText(m)}
                {m.next ? '' : ' 🎉'}
              </Body>
            ))}
            {awards.data.milestones
              .filter((m) => m.next)
              .slice(0, 1)
              .map((m) => (
                <ProgressBar
                  key={m.id}
                  fraction={m.next ? m.value / m.next.target : 1}
                  label={`${m.title} 下一階進度`}
                />
              ))}
          </Card>
        </>
      ) : null}
    </>
  );
}
