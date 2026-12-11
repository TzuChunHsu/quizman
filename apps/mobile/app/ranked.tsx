import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Banner, Body, Button, Card, Screen, Title } from '../src/components/ui';
import { api, ApiError, errorText } from '../src/lib/api';
import { apiErrorText } from '../src/lib/errors.logic';
import type { AnswerMode, ServerEnvelope } from '../src/lib/types';
import { MatchSocket } from '../src/lib/ws';
import { renewalIsFinal } from '../src/lib/ws.logic';
import { useDisplay } from '../src/state/display';
import { useMatchTicket } from '../src/state/match';

interface Admission {
  ws: { url: string; ticket: string };
  rating: number;
  matchId?: string;
}

export default function Ranked() {
  const labels = useDisplay((x) => x.display.ui.answerModeLabels);
  const router = useRouter();
  const setTicket = useMatchTicket((s) => s.set);
  const params = useLocalSearchParams<{ mode?: string }>();
  const [mode, setMode] = useState<AnswerMode>(params.mode === 'TEXT_ENTRY' ? 'TEXT_ENTRY' : 'MULTIPLE_CHOICE');
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const sock = useRef<MatchSocket | null>(null);
  const pending = useRef<Promise<Admission> | null>(null);
  const cancelling = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      sock.current?.close();
    };
  }, []);

  const openMatch = (roomId: string, ws: Admission['ws']) => {
    sock.current?.close();
    sock.current = null;
    setTicket({ roomId, url: ws.url, ticket: ws.ticket });
    router.replace(`/match/${roomId}`);
  };

  const join = async () => {
    setErr(null);
    setBusy(true);
    const requestTicket = async () => {
      if (cancelling.current || !mounted.current) throw new ApiError('TEMPORARY_UNAVAILABLE', '', 503, null);
      const request = api<Admission>('/v1/matchmaking/tickets', {
        method: 'POST',
        body: { answerMode: mode },
      });
      pending.current = request;
      try {
        return await request;
      } finally {
        if (pending.current === request) pending.current = null;
      }
    };
    try {
      const t = await requestTicket();
      if (!mounted.current) {
        if (!t.matchId) await api('/v1/matchmaking', { method: 'DELETE' }).catch(() => undefined);
        return;
      }
      if (t.matchId) {
        openMatch(t.matchId, t.ws);
        return;
      }
      setSearching(true);
      setInfo(`目前積分 ${t.rating}，尋找對手中…`);
      const s = new MatchSocket(
        t.ws.url,
        t.ws.ticket,
        (m: ServerEnvelope) => {
          const p = m.payload as Record<string, unknown>;
          if (m.type === 'QUEUE_STATUS' && p.status === 'STILL_SEARCHING')
            setInfo('等待較久了，可以試試另一種作答方式或好友房。');
          if (m.type === 'ERROR' && typeof p.code === 'string') setErr(apiErrorText(p.code, p.details));
          if (m.type === 'MATCH_FOUND') {
            const ws = p.ws as { url: string; ticket: string };
            openMatch(String(p.matchId), ws);
          }
        },
        (status) => {
          if (status === 'reconnecting') setInfo('正在重新連線至排位佇列…');
          if (status === 'open') setInfo(`目前積分 ${t.rating}，尋找對手中…`);
          if (status === 'closed') setSearching(false);
        },
        async () => {
          try {
            const renewed = await requestTicket();
            if (renewed.matchId && mounted.current) openMatch(renewed.matchId, renewed.ws);
            return renewed.ws.ticket;
          } catch (error) {
            if (error instanceof ApiError && renewalIsFinal(error.code)) setErr(errorText(error));
            throw error;
          }
        },
      );
      sock.current = s;
      s.connect();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    if (cancelling.current) return;
    cancelling.current = true;
    setBusy(true);
    setErr(null);
    try {
      await pending.current?.catch(() => undefined);
      await api('/v1/matchmaking', { method: 'DELETE' });
      sock.current?.close();
      sock.current = null;
      setSearching(false);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      cancelling.current = false;
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Title>排位賽</Title>
      <Body muted>同分為和局；中途離開視為落敗。每題同時出題，以伺服器時間計分。</Body>
      {err && <Banner kind="error" text={err} />}
      {searching ? (
        <Card>
          <Body>{info}</Body>
          <Button label="取消配對" kind="secondary" onPress={cancel} busy={busy} />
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
          <Button label="開始配對" onPress={join} busy={busy} />
        </Card>
      )}
    </Screen>
  );
}
