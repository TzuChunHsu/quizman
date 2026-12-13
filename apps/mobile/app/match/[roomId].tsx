/**
 * Lobby + live match over WebSocket. Everything shown comes from server envelopes; the client never computes scores.
 * Presentation (§05): chalkboard scoreboard with a one-time "answered" mark per opponent (no speed, answer or
 * correctness), fixed rules shown before the first question, final-question multiplier badge, emotes that the
 * player can mute per opponent.
 */
import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  ErrorView,
  LoadingView,
  MultiplierBadge,
  PaperSheet,
  ReactionLine,
  SectionTitle,
} from '../../src/components/campus';
import { useReaction } from '../../src/lib/use-reaction';
import { VsBanner } from '../../src/components/game';
import { RoomCode, ScoreStrip, SeatChart, Standings } from '../../src/components/match';
import { ShareScore } from '../../src/components/ShareScore';
import { QuestionView } from '../../src/components/QuestionView';
import { Certificate } from '../../src/components/results';
import { SurvivalStage } from '../../src/components/survival';
import { Banner, Body, Button, Screen } from '../../src/components/ui';
import { climaxTenthsAt, matchRulesLines, multiplierLabel, type MatchRulesView } from '../../src/lib/campus.logic';
import { shouldShowEmote } from '../../src/lib/emote.logic';
import { api, errorText, newKey, serverClock } from '../../src/lib/api';
import { cue, resultMusic } from '../../src/lib/feedback';
import {
  categoryName,
  cuesFor,
  eventLine,
  myRejection,
  parseCatalog,
  parseCsEvents,
  parseCsView,
  parseStandings,
  settledText,
  survivalLobbyLines,
  type CsStanding,
  type CsView,
} from '../../src/lib/survival.logic';
import type { PublicQuestion, Reveal, ServerEnvelope } from '../../src/lib/types';
import { MatchSocket } from '../../src/lib/ws';
import { lockedUserIds, roomErrorText } from '../../src/lib/ws.logic';
import { useMatchTicket } from '../../src/state/match';
import { useMuted } from '../../src/state/muted';
import { useSession } from '../../src/state/session';
import { DISPLAY_FONT, font, lip, makeThemedStyles, radius, space } from '../../src/theme';
import { shareInvite } from '../room';

interface EntryQuote {
  roomId: string;
  quoteId: string;
  expiresAt: string;
  cost: number;
  coversWholeRoom: boolean;
  resource: string;
}
interface Lobby {
  entry?: { required: true; cost: number; status: 'OPEN' | 'CLAIMING' | 'HELD' | 'COMMITTED'; payerId: string | null };
  roomId: string;
  code: string | null;
  kind: 'ROOM' | 'RANKED';
  phase: string;
  hostId: string | null;
  settings?: {
    mode?: string;
    survival?: { categoryId: string; outcome: 'FIRST_OUT' | 'LAST_SURVIVOR'; turnSeconds: number };
  };
  players: { userId: string; nickname: string; ready: boolean; connected: boolean; total: number }[];
}
interface RevealMsg {
  questionIndex: number;
  correctOptionId: string | null;
  officialAnswer: string | null;
  results: { userId: string; correct: boolean; points: number; total: number; streak: number }[];
}

/** survival.maxAnswerChars default; the server re-checks the published value and refuses longer answers */
const CS_MAX_ANSWER_CHARS = 32;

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
  const styles = useStyles();
  const { roomId } = useLocalSearchParams<{ roomId: string }>();
  const reaction = useReaction();
  const router = useRouter();
  const ticket = useMatchTicket((s) => s.t);
  const me = useSession((s) => s.me);
  const settings = useSession((s) => s.settings);
  const [status, setStatus] = useState('connecting');
  const [quote, setQuote] = useState<EntryQuote | null>(null);
  const [quoting, setQuoting] = useState(false);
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
  // Category Survival (逛三園): the server's public view, my last judge refusal, a short event ticker, the result
  const [cs, setCs] = useState<CsView | null>(null);
  const [csNotice, setCsNotice] = useState<string | null>(null);
  const [csTicker, setCsTicker] = useState<string[]>([]);
  const [csEnd, setCsEnd] = useState<{ status: string; standings: CsStanding[] } | null>(null);
  const csCatalog = useQuery({
    queryKey: ['survival-categories'],
    queryFn: async () => parseCatalog(await api<unknown>('/v1/survival/categories')),
    enabled: !!cs || lobby?.settings?.mode === 'CATEGORY_SURVIVAL',
    retry: false,
  });
  const [emote, setEmote] = useState<string | null>(null);
  const sock = useRef<MatchSocket | null>(null);
  const muted = useMuted((s) => s.ids);
  const toggleMute = useMuted((s) => s.toggle);
  // the socket handler is created once per ticket: read the latest values through refs, not stale closures
  const entry = lobby?.kind === 'ROOM' ? lobby.entry : undefined;
  const canQuote = status === 'open' && entry?.status === 'OPEN';
  useEffect(() => {
    if (!canQuote || quote?.roomId !== roomId) {
      setQuote(null);
      return;
    }
    const timer = setTimeout(() => setQuote(null), Math.max(0, Date.parse(quote.expiresAt) - serverClock.now()));
    return () => clearTimeout(timer);
  }, [canQuote, quote, roomId]);
  async function getQuote() {
    setQuoting(true);
    setErr(null);
    try {
      const q = await api<EntryQuote>(`/v1/rooms/${roomId}/entry-quotes`, { method: 'POST', idempotencyKey: newKey() });
      if (
        q.roomId !== roomId ||
        !q.coversWholeRoom ||
        q.resource !== 'play_credit' ||
        !Number.isSafeInteger(q.cost) ||
        q.cost < 0 ||
        !(Date.parse(q.expiresAt) > serverClock.now())
      ) {
        setErr('報價已失效，請重新取得。');
        return;
      }
      setQuote(q);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setQuoting(false);
    }
  }
  function confirmEntry() {
    if (!canQuote || !quote || quote.roomId !== roomId) return;
    setQuote(null);
    if (Date.parse(quote.expiresAt) <= serverClock.now()) {
      setErr('報價已過期，請重新取得。');
      return;
    }
    sock.current?.send('ENTRY_CLAIM', { quoteId: quote.quoteId, consent: true });
  }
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
              lockedUserIds?: string[];
              survival?: unknown;
            };
            setLobby(snap);
            setCs(parseCsView(snap.survival));
            if (snap.question) setQuestion(snap.question);
            setLocked(!!snap.myAnswer?.locked);
            setReveal(snap.reveal ?? null);
            setLockedIds(new Set(snap.lockedUserIds ?? []));
            break;
          }
          case 'LOBBY':
            setLobby(p as unknown as Lobby);
            setErr(null); // newer room state supersedes an earlier refusal (e.g. "need 2 players")
            break;
          case 'MATCH_START': {
            resultMusic(false);
            cue('start');
            setErr(null);
            if (p.mode === 'CATEGORY_SURVIVAL') break; // no quiz rules; the CS_UPDATE that follows carries the game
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
            cue('question');
            setQuestion(p as unknown as PublicQuestion);
            setLocked(false);
            setLockedIds(new Set());
            setMyOption(null);
            setReveal(null);
            break;
          case 'PLAYER_LOCKED':
            // one message may name several players (rooms of 3+ send locks in short batches); one cue per message
            setLockedIds((ids) => {
              const fresh = lockedUserIds(p).filter((uid) => !ids.has(uid));
              if (!fresh.length) return ids;
              if (fresh.some((uid) => uid !== live.current.me?.userId) && !live.current.settings.hideOthersEffects)
                cue('lock');
              return new Set([...ids, ...fresh]);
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
            if (p.mode === 'CATEGORY_SURVIVAL') {
              resultMusic(true);
              setCsEnd({ status: String(p.status ?? ''), standings: parseStandings(p.standings) });
            } else setEnd(p as never);
            break;
          case 'CS_UPDATE': {
            const view = parseCsView(p.survival);
            if (!view) break;
            const events = parseCsEvents(p.events);
            const l = live.current;
            const meId = l.me?.userId;
            setCs(view);
            setErr(null);
            for (const c of cuesFor(events, meId, !!l.settings.hideOthersEffects)) cue(c);
            const rejected = myRejection(events, meId);
            if (rejected) setCsNotice(rejected);
            else if (events.some((e) => e.type === 'turn')) setCsNotice(null);
            const name = (id: string) => l.lobby?.players.find((x) => x.userId === id)?.nickname ?? '玩家';
            const lines = events.map((e) => eventLine(e, meId, name)).filter((x): x is string => !!x);
            if (lines.length) setCsTicker((t) => [...lines.reverse(), ...t].slice(0, 4));
            break;
          }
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

  const mult =
    rules && question
      ? multiplierLabel(climaxTenthsAt(rules.climax, rules.questionCount, question.questionIndex))
      : null;
  const myRank = end?.standings.find((s) => s.userId === me?.userId)?.rank;
  const myTotal = end?.standings.find((s) => s.userId === me?.userId)?.total ?? 0;
  const ranked = lobby?.kind === 'RANKED';
  const allTied = !!end && end.standings.length > 1 && end.standings.every((s) => s.rank === 1);
  useEffect(() => {
    if (end?.status === 'COMPLETED' && myRank !== undefined) {
      resultMusic(true);
      cue(allTied ? 'draw' : myRank === 1 ? 'victory' : 'defeat');
    }
  }, [end?.status, myRank, allTied]);
  if (!ticket)
    return (
      <Screen>
        <ErrorView text="連線資訊已過期，請從對戰頁重新加入。" onRetry={() => router.replace('/battle')} />
      </Screen>
    );

  const myReady = !!lobby?.players.find((p) => p.userId === me?.userId)?.ready;
  const myReveal = reveal?.results.find((r) => r.userId === me?.userId);

  const connection =
    status === 'closed' && !end ? (
      <Banner kind="error" text="連線已結束，無法回到這一局。" action={{ label: '回首頁', onPress: leave }} />
    ) : status !== 'open' && status !== 'closed' ? (
      <Banner kind="warn" text={status === 'reconnecting' ? '重新連線中…作答不會遺失。' : '連線中…'} />
    ) : null;

  const nickname = (id: string) => lobby?.players.find((x) => x.userId === id)?.nickname ?? '玩家';
  const csCategories = csCatalog.data?.categories ?? [];
  const csLobbyCategories = csCategories;

  if (csEnd) {
    const mine = csEnd.standings.find((s) => s.userId === me?.userId);
    const done = csEnd.status === 'COMPLETED';
    return (
      <Screen>
        <Stack.Screen options={{ title: '逛三園結果' }} />
        <Certificate
          heading={done ? `逛三園・${categoryName(cs, csCategories)}` : '這一局已取消'}
          stamp={!done ? '不計' : mine?.won ? '存活' : mine?.rank ? `第 ${mine.rank} 名` : '觀戰'}
          big={String(mine?.accepted ?? 0)}
          unit="個答案"
          outcome={!done || !mine ? 'neutral' : mine.won ? 'win' : 'neutral'}
          stats={[
            { label: '名次', value: mine?.rank ? `${mine.rank}` : '—' },
            { label: '參賽', value: `${csEnd.standings.length} 人` },
            { label: '答案總數', value: `${cs?.accepted.length ?? 0}` },
          ]}
          rewards={[]}
          emptyRewards="逛三園是好友間的對決，這一局不發獎勵。"
          note={done ? settledText(cs?.settledReason ?? null) || undefined : undefined}
        >
          <Standings
            unit="個答案"
            meId={me?.userId}
            rows={csEnd.standings.map((s) => ({
              userId: s.userId,
              nickname: s.nickname || nickname(s.userId),
              total: s.accepted,
              rank: s.rank || csEnd.standings.length,
            }))}
          />
          <Button label="回對戰頁" icon="buzzer" onPress={() => router.replace('/battle')} />
          <Button label="回首頁" kind="secondary" icon="home" onPress={() => router.replace('/')} />
        </Certificate>
      </Screen>
    );
  }

  if (cs && cs.phase !== 'LOBBY')
    return (
      <Screen footer={<Button label="離開房間" kind="quiet" onPress={leave} />}>
        <Stack.Screen options={{ title: '逛三園' }} />
        {connection}
        {err && <Banner kind="error" text={err} />}
        <SurvivalStage
          view={cs}
          category={categoryName(cs, csCategories)}
          meId={me?.userId}
          nameOf={nickname}
          notice={csNotice}
          ticker={csTicker}
          maxChars={CS_MAX_ANSWER_CHARS}
          onSubmit={(text) => {
            setCsNotice(null);
            sock.current?.send('CS_SUBMIT', { text });
          }}
          onPass={() => sock.current?.send('CS_PASS', {})}
        />
      </Screen>
    );

  if (end)
    return (
      <Screen>
        <Stack.Screen options={{ title: ranked ? '排位結果' : '成績公布' }} />
        <Certificate
          heading={end.status === 'COMPLETED' ? '成績公布' : end.status === 'NO_CONTEST' ? '本場不計' : '比賽中止'}
          stamp={
            end.status !== 'COMPLETED' ? '不計' : allTied ? '和局' : myRank !== undefined ? `第 ${myRank} 名` : '完賽'
          }
          big={String(myTotal)}
          unit="分"
          outcome={
            end.status !== 'COMPLETED'
              ? 'neutral'
              : allTied
                ? 'draw'
                : myRank === 1
                  ? 'win'
                  : ranked
                    ? 'lose'
                    : 'neutral'
          }
          stats={[
            { label: '名次', value: myRank !== undefined ? `${myRank}` : '—' },
            { label: '參賽', value: `${end.standings.length} 人` },
          ]}
          rewards={[]}
          emptyRewards={ranked ? '排位積分由伺服器結算，回到對戰頁可看最新積分。' : '好友房不計排位積分，純比實力。'}
          note={allTied ? '同分為和局，不以毫秒分勝負。' : undefined}
        >
          {end.status === 'COMPLETED' && myRank !== undefined ? (
            <ReactionLine
              text={reaction(allTied ? 'draw' : myRank === 1 ? 'win' : 'lose', `${roomId}:end`)}
              tone={allTied ? 'neutral' : myRank === 1 ? 'good' : 'neutral'}
            />
          ) : null}
          <Standings rows={end.standings} meId={me?.userId} />
          {end.status === 'COMPLETED' && myRank !== undefined && (
            <ShareScore
              result={{
                mode: ranked ? 'ranked' : 'friends',
                score: myTotal,
                players: end.standings.length,
                rank: myRank,
                tied: allTied,
              }}
            />
          )}
          <Button label="回對戰頁" icon="buzzer" onPress={() => router.replace('/battle')} />
          <Button label="回首頁" kind="secondary" icon="home" onPress={() => router.replace('/')} />
        </Certificate>
      </Screen>
    );

  if (question)
    return (
      <Screen>
        <Stack.Screen options={{ title: ranked ? '排位對戰' : '好友房' }} />
        {connection}
        {err && <Banner kind="error" text={err} />}
        <ScoreStrip players={board} meId={me?.userId} answered={lockedIds} revealed={!!reveal} />
        {(mult || (locked && !reveal)) && (
          <View style={styles.statusRow}>
            <MultiplierBadge label={mult} />
            {locked && !reveal ? <Text style={styles.waiting}>已送出，等其他人作答…</Text> : null}
          </View>
        )}
        <QuestionView
          key={question.questionIndex}
          streak={myReveal?.streak}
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
          graded={myReveal ? myReveal.correct : null}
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
        {reveal && myReveal ? (
          <ReactionLine
            text={reaction(myReveal.correct ? 'correct' : 'wrong', `${roomId}:${question.questionIndex}`)}
            tone={myReveal.correct ? 'good' : 'bad'}
          />
        ) : null}
        {reveal && (
          <View style={styles.emotes} accessibilityLabel="送出表情">
            {Object.entries(EMOTES).map(([id, e]) => (
              <Pressable
                key={id}
                onPress={() => sock.current?.send('EMOTE', { emoteId: id })}
                accessibilityRole="button"
                accessibilityLabel={`送出表情 ${EMOTE_NAMES[id] ?? id}`}
                style={({ pressed }) => [styles.emote, pressed && { transform: [{ scale: 0.92 }] }]}
              >
                <Text style={styles.emoteText}>{e}</Text>
              </Pressable>
            ))}
          </View>
        )}
        {emote && (
          <View style={styles.toast} accessibilityLiveRegion="polite">
            <Text style={styles.toastText}>{emote}</Text>
          </View>
        )}
      </Screen>
    );

  const footer = lobby ? (
    <>
      {lobby.kind === 'ROOM' && isHost && (
        <Button
          label="開始比賽"
          disabled={status !== 'open' || (!!entry && entry.status !== 'HELD')}
          icon="buzzer"
          onPress={() => sock.current?.send('START', {})}
          accessibilityHint="至少兩人，且其他人都已準備"
        />
      )}
      {lobby.kind === 'ROOM' && !isHost && (
        <Button
          label={myReady ? '取消準備' : '我準備好了'}
          kind={myReady ? 'secondary' : 'primary'}
          icon={myReady ? 'close' : 'check'}
          onPress={() => sock.current?.send('READY', { ready: !myReady })}
        />
      )}
      <Button label={ranked ? '離開配對' : '離開房間'} kind="quiet" onPress={leave} />
    </>
  ) : undefined;

  return (
    <Screen footer={footer}>
      <Stack.Screen options={{ title: ranked ? '排位對戰' : '好友房' }} />
      {connection}
      {err && <Banner kind="error" text={err} />}
      {entry && (
        <View accessibilityLiveRegion="polite">
          <SectionTitle>本局闖關券</SectionTitle>
          <Body>
            {entry.status === 'OPEN'
              ? '任一人支付一次，全房就能開賽。'
              : entry.status === 'CLAIMING'
                ? '正在確認付款…'
                : `${lobby?.players.find((p) => p.userId === entry.payerId)?.nickname ?? '房內玩家'} 已支付本局入場費`}
          </Body>
          {canQuote &&
            (quote ? (
              <>
                <Body>確認用自己的 {quote.cost} 點靈感支付全房本局入場費？開賽前離房或取消本局會退還。</Body>
                <Button label={`確認支付 ${quote.cost} 點靈感`} onPress={confirmEntry} />
                <Button label="先不要" kind="quiet" onPress={() => setQuote(null)} />
              </>
            ) : (
              <Button label="查看費用" busy={quoting} onPress={() => void getQuote()} />
            ))}
        </View>
      )}
      {!lobby && status === 'open' && <LoadingView text="正在進入房間…" />}
      {lobby?.kind === 'ROOM' && (
        <View style={styles.door}>
          <Text style={styles.doorLabel}>房號</Text>
          <RoomCode code={lobby.code ?? ticket.code ?? '------'} />
          {ticket.code && ticket.inviteUrl ? (
            <Button
              label="傳邀請給朋友"
              kind="secondary"
              icon="share"
              compact
              onPress={() => void shareInvite(ticket.code!, ticket.inviteUrl!)}
            />
          ) : (
            <Text style={styles.doorNote}>把房號念給朋友，從「對戰 → 好友房」輸入就能加入。</Text>
          )}
        </View>
      )}
      {ranked && lobby && (
        <VsBanner
          left={<Text style={styles.vsName}>{lobby.players[0]?.nickname ?? '…'}</Text>}
          right={<Text style={styles.vsName}>{lobby.players[1]?.nickname ?? '等待對手'}</Text>}
          caption="雙方連線後自動開始"
        />
      )}
      {lobby?.settings?.mode === 'CATEGORY_SURVIVAL' && lobby.settings.survival && (
        <PaperSheet>
          <Text style={styles.rulesTitle}>逛三園</Text>
          {survivalLobbyLines(lobby.settings.survival, csLobbyCategories).map((l) => (
            <Body key={l}>・{l}</Body>
          ))}
        </PaperSheet>
      )}
      {rules && (
        <PaperSheet>
          <Text style={styles.rulesTitle}>本局規則</Text>
          {matchRulesLines(rules).map((l) => (
            <Body key={l}>・{l}</Body>
          ))}
        </PaperSheet>
      )}
      {lobby && (
        <>
          <SectionTitle right={<Text style={styles.count}>{lobby.players.length} 人</Text>}>座位表</SectionTitle>
          <SeatChart
            players={lobby.players}
            hostId={lobby.hostId}
            meId={me?.userId}
            muted={muted}
            onToggleMute={toggleMute}
            showReady={lobby.kind === 'ROOM'}
          />
          {lobby.kind === 'ROOM' && (
            <Body muted small>
              {isHost ? '其他人都按下準備後，就可以開始。' : '按下準備，等房主開始。'}
              右邊的按鈕可以靜音某位玩家的表情，只影響你的畫面。
            </Body>
          )}
        </>
      )}
    </Screen>
  );
}

/** spoken names for the emote buttons (screen readers do not read every emoji well) */
const EMOTE_NAMES: Record<string, string> = {
  surprised: '驚訝',
  sweat: '冒汗',
  clap: '拍手',
  respect: '敬禮',
  cheer: '加油',
  gg: '好比賽',
};

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    statusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
    waiting: { color: palette.inkSoft, fontSize: font.small, fontWeight: '700' },
    emotes: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, justifyContent: 'center' },
    emote: {
      width: 52,
      height: 52,
      borderRadius: 26,
      backgroundColor: palette.plaster,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.sm,
      alignItems: 'center',
      justifyContent: 'center',
    },
    emoteText: { fontSize: 26 },
    toast: {
      alignSelf: 'center',
      backgroundColor: palette.navyFill,
      borderRadius: radius.pill,
      paddingHorizontal: space.lg,
      paddingVertical: space.sm,
    },
    toastText: { color: palette.white, fontSize: font.body, fontWeight: '700' },
    door: {
      alignItems: 'center',
      gap: space.sm,
      padding: space.md,
      backgroundColor: palette.plaster,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.md,
    },
    doorLabel: { color: palette.inkSoft, fontSize: font.small, fontWeight: '800', letterSpacing: 6 },
    doorNote: { color: palette.inkSoft, fontSize: font.small, textAlign: 'center' },
    vsName: { color: palette.white, fontFamily: DISPLAY_FONT, fontSize: font.lead, textAlign: 'center' },
    rulesTitle: { fontFamily: DISPLAY_FONT, fontSize: font.lead, color: palette.ink },
    count: { color: palette.inkSoft, fontFamily: DISPLAY_FONT, fontSize: font.body },
  }),
);
