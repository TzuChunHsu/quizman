import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Body, Button, Card, Row, Screen } from '../src/components/ui';
import { api } from '../src/lib/api';
import { myRankPath, myRankText, type MyRankEntry } from '../src/lib/leaderboard.logic';
import type { AnswerMode, Difficulty } from '../src/lib/types';
import { useDisplay } from '../src/state/display';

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

type Kind = 'ranked' | 'classic' | 'topic';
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
  const [kind, setKind] = useState<Kind>('ranked');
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
    kind === 'ranked'
      ? `${e.rating} · ${TIER[e.tier ?? ''] ?? ''}`
      : kind === 'topic'
        ? `${e.correct} 題 · ${'★'.repeat(e.stars ?? 0)}`
        : e.score;
  return (
    <Screen>
      <Row style={{ flexWrap: 'wrap' }}>
        <Button label="排位" kind={kind === 'ranked' ? 'primary' : 'secondary'} onPress={() => setKind('ranked')} />
        <Button label="經典" kind={kind === 'classic' ? 'primary' : 'secondary'} onPress={() => setKind('classic')} />
        <Button label="主題" kind={kind === 'topic' ? 'primary' : 'secondary'} onPress={() => setKind('topic')} />
        <Button
          label={labels[mode]}
          kind="secondary"
          onPress={() => setMode(mode === 'MULTIPLE_CHOICE' ? 'TEXT_ENTRY' : 'MULTIPLE_CHOICE')}
        />
      </Row>
      {kind === 'topic' && (
        <Card>
          <Row style={{ flexWrap: 'wrap' }}>
            {topics.data?.topics.map((t) => (
              <Button
                key={t.topicId}
                label={t.name}
                kind={topicId === t.topicId ? 'primary' : 'secondary'}
                onPress={() => setTopicId(t.topicId)}
              />
            ))}
          </Row>
          <Row>
            {(Object.keys(DIFF) as Difficulty[]).map((d) => (
              <Button
                key={d}
                label={DIFF[d]}
                kind={difficulty === d ? 'primary' : 'secondary'}
                onPress={() => setDifficulty(d)}
              />
            ))}
          </Row>
          {!topicId && <Body muted>選一個主題查看排行</Body>}
        </Card>
      )}
      {mine.data && (
        <Card>
          <Body>{myRankText(kind, mine.data.entry)}</Body>
        </Card>
      )}
      {q.data?.entries.length === 0 && <Body muted>{kind === 'topic' ? '此主題尚無紀錄' : '本季尚無紀錄'}</Body>}
      {q.data?.entries.map((e) => (
        <Card key={e.rank}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Body>
              #{e.rank} {e.name}
            </Body>
            <Body>{value(e)}</Body>
          </Row>
        </Card>
      ))}
    </Screen>
  );
}
