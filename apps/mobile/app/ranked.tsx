import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Banner, Body, Button, Card, Screen, Title } from '../src/components/ui';
import { api, errorText } from '../src/lib/api';
import type { AnswerMode, ServerEnvelope } from '../src/lib/types';
import { MatchSocket } from '../src/lib/ws';
import { useDisplay } from '../src/state/display';
import { useMatchTicket } from '../src/state/match';

export default function Ranked() {
  const labels = useDisplay((x) => x.display.ui.answerModeLabels);
  const router = useRouter();
  const setTicket = useMatchTicket((s) => s.set);
  const params = useLocalSearchParams<{ mode?: string }>();
  const [mode, setMode] = useState<AnswerMode>(params.mode === 'TEXT_ENTRY' ? 'TEXT_ENTRY' : 'MULTIPLE_CHOICE');
  const [searching, setSearching] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const sock = useRef<MatchSocket | null>(null);

  useEffect(() => () => sock.current?.close(), []);

  const join = async () => {
    setErr(null);
    try {
      const t = await api<{ ws: { url: string; ticket: string }; rating: number }>('/v1/matchmaking/tickets', {
        method: 'POST',
        body: { answerMode: mode },
      });
      setSearching(true);
      setInfo(`目前積分 ${t.rating}，尋找對手中…`);
      const s = new MatchSocket(
        t.ws.url,
        t.ws.ticket,
        (m: ServerEnvelope) => {
          const p = m.payload as Record<string, unknown>;
          if (m.type === 'QUEUE_STATUS' && p.status === 'STILL_SEARCHING')
            setInfo('等待較久了，可以試試另一種作答方式或好友房。');
          if (m.type === 'MATCH_FOUND') {
            const ws = p.ws as { url: string; ticket: string };
            setTicket({ roomId: String(p.matchId), url: ws.url, ticket: ws.ticket });
            router.replace(`/match/${String(p.matchId)}`);
          }
        },
        () => undefined,
      );
      sock.current = s;
      s.connect();
    } catch (e) {
      setErr(errorText(e));
    }
  };

  const cancel = async () => {
    sock.current?.close();
    sock.current = null;
    setSearching(false);
    await api('/v1/matchmaking', { method: 'DELETE' }).catch(() => undefined);
  };

  return (
    <Screen>
      <Title>排位賽</Title>
      <Body muted>同分為和局；中途離開視為落敗。每題同時出題，以伺服器時間計分。</Body>
      {err && <Banner kind="error" text={err} />}
      {searching ? (
        <Card>
          <Body>{info}</Body>
          <Button label="取消配對" kind="secondary" onPress={cancel} />
        </Card>
      ) : (
        <Card>
          <Button
            label={`${labels.MULTIPLE_CHOICE}${mode === 'MULTIPLE_CHOICE' ? ' ✓' : ''}`}
            kind={mode === 'MULTIPLE_CHOICE' ? 'primary' : 'secondary'}
            onPress={() => setMode('MULTIPLE_CHOICE')}
          />
          <Button
            label={`${labels.TEXT_ENTRY}${mode === 'TEXT_ENTRY' ? ' ✓' : ''}`}
            kind={mode === 'TEXT_ENTRY' ? 'primary' : 'secondary'}
            onPress={() => setMode('TEXT_ENTRY')}
          />
          <Button label="開始配對" onPress={join} />
        </Card>
      )}
    </Screen>
  );
}
