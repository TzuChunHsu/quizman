import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Share, TextInput } from 'react-native';
import { Banner, Body, Button, Card, Row, Screen, Title } from '../src/components/ui';
import { api, errorText } from '../src/lib/api';
import type { AnswerMode } from '../src/lib/types';
import { useDisplay } from '../src/state/display';
import { useMatchTicket } from '../src/state/match';
import { colors } from '../src/theme';

export default function Room() {
  const labels = useDisplay((x) => x.display.ui.answerModeLabels);
  const router = useRouter();
  const setTicket = useMatchTicket((s) => s.set);
  const topics = useQuery({
    queryKey: ['topics'],
    queryFn: () => api<{ topics: { topicId: string; name: string }[] }>('/v1/topics'),
  });
  const [mode, setMode] = useState<AnswerMode>('MULTIPLE_CHOICE');
  const [topicIds, setTopicIds] = useState<string[]>([]);
  const [count, setCount] = useState<10 | 15 | 20 | 30>(10);
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const create = async () => {
    try {
      const r = await api<{ roomId: string; code: string; inviteUrl: string; ws: { url: string; ticket: string } }>(
        '/v1/rooms',
        {
          method: 'POST',
          body: {
            answerMode: mode,
            topicIds,
            difficulty: 'MIXED',
            questionCount: count,
            timeLimitMs: mode === 'MULTIPLE_CHOICE' ? 15_000 : 25_000,
            maxPlayers: 8,
          },
        },
      );
      setTicket({ roomId: r.roomId, url: r.ws.url, ticket: r.ws.ticket, code: r.code, inviteUrl: r.inviteUrl });
      router.push(`/match/${r.roomId}`);
    } catch (e) {
      setErr(errorText(e));
    }
  };
  const join = async () => {
    try {
      const r = await api<{ roomId: string; ws: { url: string; ticket: string } }>('/v1/rooms/join', {
        method: 'POST',
        body: { code: code.toUpperCase() },
      });
      setTicket({ roomId: r.roomId, url: r.ws.url, ticket: r.ws.ticket });
      router.push(`/match/${r.roomId}`);
    } catch (e) {
      setErr(errorText(e));
    }
  };

  return (
    <Screen>
      {err && <Banner kind="error" text={err} />}
      <Card>
        <Title>加入房間</Title>
        <TextInput
          value={code}
          onChangeText={setCode}
          autoCapitalize="characters"
          maxLength={6}
          placeholder="6 碼房號"
          accessibilityLabel="房號"
          style={{
            borderWidth: 2,
            borderColor: colors.ink,
            borderRadius: 8,
            padding: 12,
            fontSize: 22,
            letterSpacing: code ? 6 : 0, // wide spacing for the code only, not the placeholder
          }}
        />
        <Button label="加入" onPress={join} disabled={code.length !== 6} />
      </Card>
      <Card>
        <Title>開新房間</Title>
        <Row>
          <Button
            label={labels.MULTIPLE_CHOICE}
            kind={mode === 'MULTIPLE_CHOICE' ? 'primary' : 'secondary'}
            onPress={() => setMode('MULTIPLE_CHOICE')}
          />
          <Button
            label={labels.TEXT_ENTRY}
            kind={mode === 'TEXT_ENTRY' ? 'primary' : 'secondary'}
            onPress={() => setMode('TEXT_ENTRY')}
          />
        </Row>
        <Body>題數</Body>
        <Row>
          {([10, 15, 20, 30] as const).map((n) => (
            <Button
              key={n}
              label={String(n)}
              kind={count === n ? 'primary' : 'secondary'}
              onPress={() => setCount(n)}
            />
          ))}
        </Row>
        <Body>主題（可複選）</Body>
        {topics.data?.topics.map((t) => (
          <Button
            key={t.topicId}
            kind={topicIds.includes(t.topicId) ? 'primary' : 'secondary'}
            label={t.name}
            onPress={() =>
              setTopicIds((ids) =>
                ids.includes(t.topicId) ? ids.filter((x) => x !== t.topicId) : [...ids, t.topicId].slice(0, 10),
              )
            }
          />
        ))}
        <Button label="開房" onPress={create} disabled={topicIds.length === 0} />
      </Card>
    </Screen>
  );
}

export async function shareInvite(code: string, url: string) {
  await Share.share({ message: `來知識競技場一起考試！房號 ${code}\n${url}` });
}
