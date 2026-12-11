/**
 * Lobby + live match over WebSocket. Everything shown comes from server envelopes; the client never computes scores.
 * Presentation (§05): chalkboard scoreboard with a one-time "answered" mark per opponent (no speed, answer or
 * correctness), fixed rules shown before the first question, final-question multiplier badge, emotes that the
 * player can mute per opponent.
 */
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Chalk, Chalkboard, MultiplierBadge, PaperSheet, RedStamp } from '../../src/components/campus';
import { QuestionView } from '../../src/components/QuestionView';
import { Banner, Body, Button, Row, Screen, Title } from '../../src/components/ui';
import { climaxTenthsAt, matchRulesLines, multiplierLabel, type MatchRulesView } from '../../src/lib/campus.logic';
import { shouldShowEmote } from '../../src/lib/emote.logic';
import { api } from '../../src/lib/api';
import { cue } from '../../src/lib/feedback';
import type { PublicQuestion, Reveal, ServerEnvelope } from '../../src/lib/types';
import { MatchSocket } from '../../src/lib/ws';
import { roomErrorText } from '../../src/lib/ws.logic';
import { useMatchTicket } from '../../src/state/match';
import { useMuted } from '../../src/state/muted';
import { useSession } from '../../src/state/session';
import { colors, font, space } from '../../src/theme';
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
  const [rules, setRules] = useState<MatchRulesView | null>(null);
  const [question, setQuestion] = useState<PublicQuestion | null>(null);
  const [locked, setLocked] = useState(false);
  const [lockedIds, setLockedIds] = useState<ReadonlySet<string>>(new Set());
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

  // emotes are transient (3 s), never sticky
  useEffect(() => {
    if (!emote) return;
    const t = setTimeout(() => setEmote(null), 3000);
    return () => clearTimeout(t);
  }, [emote]);

  useEffect(() => {
    if (!ticket || ticket.roomId !== roomId) return;
    const s = new MatchSocket(
      ticket.url,
      ticket.ticket,
      (m: ServerEnvelope) => {
        const p = m.payload as Record<string, unknown>;
        switch (m.type) {
          case 'SNAPSHOT': {
            // after a reconnect the snapshot is the whole truth for this player: open question, own lock, reveal
            const snap = p as unknown as Lobby & {
              question: PublicQuestion | null;
              myAnswer: { locked: boolean } | null;
              reveal: RevealMsg | null;
            };
            setLobby(snap);
            if (snap.question) setQuestion(snap.question);
            setLocked(!!snap.myAnswer?.locked);
            setReveal(snap.reveal ?? null);
            setLockedIds(new Set());
            break;
          }
          case 'LOBBY':
            setLobby(p as unknown as Lobby);
            setErr(null); // newer room state supersedes an earlier refusal (e.g. "need 2 players")
            break;
          case 'MATCH_START': {
            setErr(null);
            const r = (p.rules ?? {}) as Partial<MatchRulesView>;
            setRules({
              questionCount: Number(p.questionCount ?? 10),
              baseScore: Number(r.baseScore ?? 0),
              answerTimeMs: Number(r.answerTimeMs ?? 0),
              speedEnabled: !!r.speedEnabled,
              speedThresholdsMs: r.speedThresholdsMs,
              speedBonuses: r.speedBonuses,
              climax: Array.isArray(r.climax) ? r.climax : [],
            });
            break;
          }
          case 'QUESTION':
            setQuestion(p as unknown as PublicQuestion);
            setLocked(false);
            setLockedIds(new Set());
            setMyOption(null);
            setReveal(null);
            break;
          case 'PLAYER_LOCKED':
            setLockedIds((ids) => {
              const uid = String(p.userId);
              if (ids.has(uid)) return ids;
              if (uid !== live.current.me?.userId && !live.current.settings.hideOthersEffects) cue('lock');
              return new Set([...ids, uid]);
            });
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
            const mine = r.results.find((x) => x.userId === live.current.me?.userId);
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
            setErr(roomErrorText(String(p.code ?? ''), String(p.message ?? '')));
            break;
        }
      },
      setStatus,
      async () => (await api<{ ws: { ticket: string } }>(`/v1/rooms/${roomId}/ticket`, { method: 'POST' })).ws.ticket,
    );
    sock.current = s;
    s.connect();
    return () => s.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticket, roomId]);

  // Leaving a friend room also frees the player's room reservation (the global one-activity lock), even when the
  // socket is already gone and the room never hears LEAVE. Ranked matches are left through the socket only.
  const leave = () => {
    sock.current?.close();
    if (lobby?.kind !== 'RANKED') void api(`/v1/rooms/${roomId}/leave`, { method: 'POST' }).catch(() => undefined);
    router.replace('/');
  };

  const isHost = lobby?.hostId === me?.userId;
  const board = useMemo(() => {
    const totals = new Map(reveal?.results.map((r) => [r.userId, r.total]) ?? []);
    return (lobby?.players ?? []).map((p) => ({ ...p, total: totals.get(p.userId) ?? p.total }));
  }, [reveal, lobby]);

  if (!ticket) return <Screen>{<Banner kind="error" text="連線資訊已過期，請重新加入。" />}</Screen>;

  const mult =
    rules && question
      ? multiplierLabel(climaxTenthsAt(rules.climax, rules.questionCount, question.questionIndex))
      : null;
  const myRank = end?.standings.find((s) => s.userId === me?.userId)?.rank;

  return (
    <Screen>
      {status === 'closed' && !end ? (
        <>
          <Banner kind="error" text="連線已結束，無法回到這一局。" />
          <Button label="回首頁" kind="secondary" onPress={leave} />
        </>
      ) : status !== 'open' && status !== 'closed' ? (
        <Banner text={status === 'reconnecting' ? '重新連線中…' : '連線中…'} />
      ) : null}
      {err && <Banner kind="error" text={err} />}
      {emote && <Banner text={emote} />}
      {end ? (
        <PaperSheet>
          <View style={styles.endHead}>
            <Title>
              {end.status === 'COMPLETED' ? '成績公布' : end.status === 'NO_CONTEST' ? '本場不計' : '比賽中止'}
            </Title>
            {end.status === 'COMPLETED' && myRank !== undefined && (
              <RedStamp text={`第 ${myRank} 名`} size={font.body + 2} />
            )}
          </View>
          {end.standings.map((s) => (
            <View key={s.userId} style={styles.standing}>
              <Text style={[styles.rank, s.rank === 1 && { color: colors.red }]}>{s.rank}</Text>
              <Text style={styles.standingName}>
                {s.nickname}
                {s.userId === me?.userId ? '（你）' : ''}
              </Text>
              <Text style={styles.standingScore}>{s.total}</Text>
            </View>
          ))}
          {end.standings.length > 1 && end.standings.every((s) => s.rank === 1) && <Body muted>同分和局。</Body>}
          <Button label="離開" onPress={() => router.replace('/')} />
        </PaperSheet>
      ) : question ? (
        <>
          <Chalkboard>
            {board.map((p) => (
              <View key={p.userId} style={styles.scoreRow}>
                <Chalk yellow={p.userId === me?.userId}>
                  {p.nickname}
                  {p.userId === me?.userId ? '（你）' : ''}
                  {p.connected ? '' : '・離線'}
                </Chalk>
                <View style={styles.scoreRight}>
                  {!reveal && lockedIds.has(p.userId) && <Chalk size={font.small}>✓ 已作答</Chalk>}
                  <Chalk yellow={p.userId === me?.userId} size={font.body + 2}>
                    {p.total}
                  </Chalk>
                </View>
              </View>
            ))}
          </Chalkboard>
          <Row style={{ justifyContent: 'space-between' }}>
            <MultiplierBadge label={mult} />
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
                  accessibilityHint="送出表情"
                  onPress={() => sock.current?.send('EMOTE', { emoteId: id })}
                />
              ))}
            </Row>
          )}
        </>
      ) : (
        <>
          {rules && (
            <PaperSheet>
              <Title>本局規則</Title>
              {matchRulesLines(rules).map((l) => (
                <Body key={l}>・{l}</Body>
              ))}
            </PaperSheet>
          )}
          {lobby && (
            <Chalkboard
              title={lobby.kind === 'RANKED' ? '排位對戰準備中' : `房號 ${lobby.code ?? ''}`}
              subtitle={lobby.kind === 'ROOM' ? '所有人按下準備後，房主即可開始。' : '雙方連線後自動開始。'}
            >
              {lobby.players.map((p) => (
                <View key={p.userId} style={styles.scoreRow}>
                  <Chalk yellow={p.userId === me?.userId}>
                    {p.userId === lobby.hostId ? '👑 ' : ''}
                    {p.nickname}
                    {p.ready ? '　✓ 準備' : ''}
                    {p.connected ? '' : '　(離線)'}
                  </Chalk>
                  {p.userId !== me?.userId && (
                    <Pressable
                      onPress={() => toggleMute(p.userId)}
                      style={styles.muteBtn}
                      accessibilityRole="button"
                      accessibilityState={{ selected: muted.has(p.userId) }}
                      accessibilityHint={`只影響你的畫面，不影響 ${p.nickname} 的比賽`}
                    >
                      <Text style={styles.mute}>{muted.has(p.userId) ? '🔇 已靜音' : '🔈 靜音表情'}</Text>
                    </Pressable>
                  )}
                </View>
              ))}
            </Chalkboard>
          )}
          {lobby?.kind === 'ROOM' && ticket.code && ticket.inviteUrl && (
            <Button label="邀請朋友" kind="secondary" onPress={() => shareInvite(ticket.code!, ticket.inviteUrl!)} />
          )}
          {lobby?.kind === 'ROOM' && !isHost && (
            <Button label="準備" onPress={() => sock.current?.send('READY', { ready: true })} />
          )}
          {lobby?.kind === 'ROOM' && isHost && <Button label="開始" onPress={() => sock.current?.send('START', {})} />}
          {lobby && <Button label="離開" kind="secondary" onPress={leave} />}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  scoreRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 32,
  },
  scoreRight: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  muteBtn: { minHeight: 44, minWidth: 44, justifyContent: 'center', paddingHorizontal: space.sm },
  mute: { color: colors.chalkText, fontSize: font.small, textDecorationLine: 'underline' },
  endHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  standing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    paddingVertical: space.sm,
  },
  rank: { width: 28, fontSize: font.title, fontWeight: '900', color: colors.ink, textAlign: 'center' },
  standingName: { flex: 1, fontSize: font.body, color: colors.ink },
  standingScore: { fontSize: font.title - 2, fontWeight: '900', color: colors.ink },
});
