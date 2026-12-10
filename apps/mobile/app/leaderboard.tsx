import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Body, Button, Card, Row, Screen } from '../src/components/ui';
import { api } from '../src/lib/api';
import type { AnswerMode } from '../src/lib/types';

const TIER: Record<string, string> = {
  BRONZE: '銅',
  SILVER: '銀',
  GOLD: '金',
  PLATINUM: '白金',
  DIAMOND: '鑽石',
  MASTER: '大師',
  GRANDMASTER: '宗師',
  LEGEND: '傳奇',
};

export default function Leaderboard() {
  const [kind, setKind] = useState<'ranked' | 'classic'>('ranked');
  const [mode, setMode] = useState<AnswerMode>('MULTIPLE_CHOICE');
  const q = useQuery({
    queryKey: ['board', kind, mode],
    queryFn: () =>
      api<{ entries: { rank: number; name: string; rating?: number; tier?: string; score?: number }[] }>(
        `/v1/leaderboards/${kind}?answerMode=${mode}`,
        { auth: false },
      ),
  });
  return (
    <Screen>
      <Row>
        <Button label="排位" kind={kind === 'ranked' ? 'primary' : 'secondary'} onPress={() => setKind('ranked')} />
        <Button label="經典" kind={kind === 'classic' ? 'primary' : 'secondary'} onPress={() => setKind('classic')} />
        <Button
          label={mode === 'MULTIPLE_CHOICE' ? '選擇' : '填空'}
          kind="secondary"
          onPress={() => setMode(mode === 'MULTIPLE_CHOICE' ? 'TEXT_ENTRY' : 'MULTIPLE_CHOICE')}
        />
      </Row>
      {q.data?.entries.length === 0 && <Body muted>本季尚無紀錄</Body>}
      {q.data?.entries.map((e) => (
        <Card key={e.rank}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Body>
              #{e.rank} {e.name}
            </Body>
            <Body>{kind === 'ranked' ? `${e.rating} · ${TIER[e.tier ?? ''] ?? ''}` : e.score}</Body>
          </Row>
        </Card>
      ))}
    </Screen>
  );
}
