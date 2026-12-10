/**
 * Lobby + live match over WebSocket. Everything shown comes from server envelopes; the client never computes scores.
 */
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { QuestionView } from '../../src/components/QuestionView';
import { Banner, Body, Button, Card, Row, Screen, Title } from '../../src/components/ui';
import { shouldShowEmote } from '../../src/lib/emote.logic';
import { cue } from '../../src/lib/feedback';
import type { PublicQuestion, Reveal, ServerEnvelope } from '../../src/lib/types';
import { MatchSocket } from '../../src/lib/ws';
import { useMatchTicket } from '../../src/state/match';
import { useMuted } from '../../src/state/muted';
import { useSession } from '../../src/state/session';
import { shareInvite } from '../room';

interface Lobby {
  roomId: string;
  code: string | null;
  kind: 'ROOM' | 'RANKED';
  phase: string;
  hostId: string | null;
  players: { userId: string; nickname: string; ready: boolean; connected: boolean; total: number }[];
}
interface RevealMsg {
  questionIndex: number;
  correctOptionId: string | null;
  officialAnswer: string | null;
  results: { userId: string; correct: boolean; points: number; total: number; streak: number }[];
}

/** ids must match config.emotes.defaultIds (server-validated) */
const EMOTES: Record<string, string> = {
  surprised: '😮',
  sweat: '😅',
  clap: '👏',
  respect: '🫡',
  cheer: '📣',
  gg: '🤝',
};

export default function MatchScreen() {
  const { roomId } = useLocalSearchParams<{ roomId: string }>();
  const router = useRouter();
  const ticket = useMatchTicket((s) => s.t);
  const me = useSession((s) => s.me);
  const settings = useSession((s) => s.settings);
  const [status, setStatus] = useState('connecting');
  const [lobby, setLobby] = useState<Lobby | null>(null);
  const [question, setQuestion] = useState<PublicQuestion | null>(null);
  const [locked, setLocked] = useState(false);
  const [myOption, setMyOption] = useState<string | null>(null);
  const [reveal, setReveal] = useState<RevealMsg | null>(null);
  const [end, setEnd] = useState<{
    status: string;
    standings: { userId: string; nickname: string; total: number; rank: number }[];
  } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [emote, setEmote] = useState<string | null>(null);
  const sock = useRef<MatchSocket | null>(null);
  const muted = useMuted((s) => s.ids);
  const toggleMute = useMuted((s) => s.toggle);
  // the socket handler is created once per ticket: read the latest values through refs, not stale closures
  const live = useRef({ settings, muted, lobby, me });
  live.current = { settings, muted, lobby, me };

  useEffect(() => {
    if (!ticket || ticket.roomId !== roomId) return;
    const s = new MatchSocket(
      ticket.url,
      ticket.ticket,
      (m: ServerEnvelope) => {
        const p = m.payload as Record<string, unknown>;
        switch (m.type) {
          case 'SNAPSHOT':
            setLobby(p as unknown as Lobby);
            if (p.question) setQuestion(p.question as PublicQuestion);
            break;
          case 'LOBBY':
            setLobby(p as unknown as Lobby);
            break;
          case 'QUESTION':
            setQuestion(p as unknown as PublicQuestion);
            setLocked(false);
            setMyOption(null);
            setReveal(null);
            break;
          case 'ANSWER_ACK':
            setLocked(true);
            break;
          case 'DEADLINE_REVISION':
            setQuestion((q) => (q ? { ...q, deadlineAt: p.deadlineAt as number } : q));
            break;
          case 'REVEAL': {
            const r = p as unknown as RevealMsg;
            setReveal(r);
            const mine = r.results.find((x) => x.userId === me?.userId);
            if (mine) cue(mine.correct ? 'correct' : 'wrong');
            break;
          }
          case 'EMOTE': {
            const l = live.current;
            if (shouldShowEmote(l.settings, l.muted, String(p.userId), l.me?.userId))
              setEmote(
                `${l.lobby?.players.find((x) => x.userId === p.userId)?.nickname ?? ''} ${EMOTES[String(p.emoteId)] ?? ''}`,
              );
            break;
          }
          case 'MATCH_END':
            setEnd(p as never);
            break;
          case 'ROOM_CLOSED':
            setErr('房間已關閉');
            break;
          case 'ERROR':
            setErr(String(p.message ?? p.code));
            break;
        }
      },
      setStatus,
    );
    sock.current = s;
    s.connect();
    return () => s.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticket, roomId]);

  const isHost = lobby?.hostId === me?.userId;
  const myScore = useMemo(
    () =>
      reveal?.results.find((r) => r.userId === me?.userId)?.total ??
      lobby?.players.find((x) => x.userId === me?.userId)?.total ??
      0,
    [reveal, lobby, me],
  );

  if (!ticket) return <Screen>{<Banner kind="error" text="連線資訊已過期，請重新加入。" />}</Screen>;

  return (
    <Screen>
      {status !== 'open' && <Banner text={status === 'reconnecting' ? '重新連線中…' : '連線中…'} />}
      {err && <Banner kind="error" text={err} />}
      {emote && <Banner text={emote} />}
      {end ? (
        <Card>
          <Title>
            {end.status === 'COMPLETED' ? '成績公布' : end.status === 'NO_CONTEST' ? '本場不計' : '比賽中止'}
          </Title>
          {end.standings.map((s) => (
            <Body key={s.userId}>
              第 {s.rank} 名 {s.nickname} — {s.total}
            </Body>
          ))}
          <Button label="離開" onPress={() => router.replace('/')} />
        </Card>
      ) : question ? (
        <>
          <Row style={{ justifyContent: 'space-between' }}>
            <Body>我的分數 {myScore}</Body>
            {locked && !reveal && <Body muted>已鎖定，等待其他人…</Body>}
          </Row>
          <QuestionView
            question={question}
            locked={locked}
            reveal={
              reveal
                ? ({
                    correctOptionId: reveal.correctOptionId,
                    officialAnswer: reveal.officialAnswer,
                    explanation: '',
                    source: { text: '', url: null },
                  } satisfies Reveal)
                : null
            }
            myOptionId={myOption}
            onAnswerOption={(id) => {
              setMyOption(id);
              cue('lock');
              sock.current?.send('ANSWER', {
                questionIndex: question.questionIndex,
                answerMode: 'MULTIPLE_CHOICE',
                optionId: id,
              });
            }}
            onAnswerText={(text, pass) => {
              cue('lock');
              sock.current?.send('ANSWER', {
                questionIndex: question.questionIndex,
                answerMode: 'TEXT_ENTRY',
                action: pass ? 'PASS' : 'SUBMIT',
                ...(pass ? {} : { answerText: text }),
              });
            }}
          />
          {reveal && (
            <Row style={{ flexWrap: 'wrap' }}>
              {Object.entries(EMOTES).map(([id, e]) => (
                <Button
                  key={id}
                  kind="secondary"
                  label={e}
                  onPress={() => sock.current?.send('EMOTE', { emoteId: id })}
                />
              ))}
            </Row>
          )}
        </>
      ) : (
        lobby && (
          <Card>
            <Title>{lobby.kind === 'RANKED' ? '排位對戰準備中' : `房號 ${lobby.code ?? ''}`}</Title>
            {lobby.players.map((p) => (
              <Row key={p.userId} style={{ justifyContent: 'space-between' }}>
                <Body>
                  {p.userId === lobby.hostId ? '👑 ' : ''}
                  {p.nickname} {p.ready ? '✓' : ''} {p.connected ? '' : '(離線)'}
                </Body>
                {p.userId !== me?.userId && (
                  <Button
                    kind="secondary"
                    label={muted.has(p.userId) ? '取消靜音' : '靜音表情'}
                    accessibilityHint={`只影響你的畫面，不影響 ${p.nickname} 的比賽`}
                    onPress={() => toggleMute(p.userId)}
                  />
                )}
              </Row>
            ))}
            {lobby.kind === 'ROOM' && ticket.code && ticket.inviteUrl && (
              <Button label="邀請朋友" kind="secondary" onPress={() => shareInvite(ticket.code!, ticket.inviteUrl!)} />
            )}
            {lobby.kind === 'ROOM' && !isHost && (
              <Button label="準備" onPress={() => sock.current?.send('READY', { ready: true })} />
            )}
            {lobby.kind === 'ROOM' && isHost && <Button label="開始" onPress={() => sock.current?.send('START', {})} />}
            <Button
              label="離開"
              kind="secondary"
              onPress={() => {
                sock.current?.close();
                router.replace('/');
              }}
            />
          </Card>
        )
      )}
    </Screen>
  );
}
