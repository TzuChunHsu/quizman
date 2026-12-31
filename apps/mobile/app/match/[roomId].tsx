import { RoundBand, MatchHighlights } from '../../src/components/battle-focus';
import {
  moment,
  matchesAck,
  finale,
  roundSummary,
  type Attempt,
  type RoundMoment,
} from '../../src/lib/battle-focus.logic';
import { refreshGrant } from '../../src/lib/reward-refresh';
import { topicLabels } from '../../src/lib/topic-catalog-query';
import { RuleLines } from '../../src/components/block';
import { QuestionReport, useReportQuestions } from '../../src/components/QuestionReport';
import { roomStartBlock } from '../../src/lib/ws.logic';
import { showPrize } from '../../src/components/RewardChest';
/**
 * Lobby + live match over WebSocket. Everything shown comes from server envelopes; the client never computes scores.
 * Presentation (§05): chalkboard scoreboard with a one-time "answered" mark per opponent (no speed, answer or
 * correctness), fixed rules shown before the first question, final-question multiplier badge, emotes that the
 * player can mute per opponent.
 */
import { GOLD_LIP, stageChrome as ink } from '../../src/lib/stage-chrome';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ResourceIcon } from '../../src/components/icons';
import { ErrorView } from '../../src/components/campus';
import { Dialog } from '../../src/components/game';
import { InviteFriends, RoomSettings } from '../../src/components/lobby-room';
import { PlayerSheet } from '../../src/components/player-card';
import { RatingChange } from '../../src/components/rating-change';
import { LevelUpMoment } from '../../src/components/level-up';
import { arenaHeight } from '../../src/lib/stage-fit.logic';
import { MatchRecap } from '../../src/components/match-recap';
import { VersusReview } from '../../src/components/versus-review';
import { roomSettingsRequest, secondsText } from '../../src/lib/room.logic';

import { rankName, rankMove, signed, type RatingReceipt } from '../../src/lib/ranked-result.logic';
import type { ReviewStanding } from '../../src/lib/versus-review.logic';
import {
  MatchEmotes,
  MatchProgress,
  RoomCode,
  ScoreStrip,
  SeatChart,
  Standings,
  stickerId,
  type MatchSticker,
} from '../../src/components/match';
import { duelTurn, speedZones, topSpeedBonus, type RevealedPlayer } from '../../src/lib/gameplay-feedback.logic';
import { TodayChest } from '../../src/components/today-chest';
import { pickLine } from '../../src/lib/feedback-copy.logic';
import { useDisplay } from '../../src/state/display';
import { closeLossReason, rankedReason } from '../../src/lib/one-more.logic';
import { OneMore, ResultAction, ResultActionDeck, ResultActionRow } from '../../src/components/ResultActions';
import { ShareScore } from '../../src/components/ShareScore';
import { FinaleCall, FinaleFinish, FinaleLights } from '../../src/components/finale';
import { duelComeback, finaleDelay, quizComeback } from '../../src/lib/finale.logic';
import { StageViewport } from '../../src/components/StageViewport';
import { QuestionView } from '../../src/components/QuestionView';
import { CLOCK_HEIGHT, QuestionCountdown, StageBand } from '../../src/components/stage-hud';
import { SurvivalStage } from '../../src/components/survival';
import { DuelStage, DuelTopicPicker } from '../../src/components/duel';
import {
  duelCue,
  duelEventLine,
  duelResultText,
  parseDuelResult,
  type DuelOutcome,
  parseDuelLegs,
  parseDuelTopics,
  parseDuelUpdate,
  type DuelLegTopic,
  type DuelTopicPick,
  type DuelView,
} from '../../src/lib/duel.logic';
import type { Voter } from '../../src/components/battle-question';
import { Banner, Body, Button, Screen } from '../../src/components/ui';
import { climaxTenthsAt, finalBonusAt, roundBonusLabel, type MatchRulesView } from '../../src/lib/campus.logic';
import { shouldShowEmote } from '../../src/lib/emote.logic';
import { ApiError, api, errorText, newKey, serverClock } from '../../src/lib/api';
import { useCosmeticEquipment, useOpponentOutfits } from '../../src/lib/cosmetics';
import type { PlayerLooks } from '../../src/lib/cosmetics.logic';
import { battleMusic, cue, resultMusic } from '../../src/lib/feedback';
import {
  categoryName,
  cuesFor,
  eventLine,
  myRejection,
  parseCatalog,
  parseCsEvents,
  applyCsDelta,
  buildCsChallengePayload,
  buildCsVotePayload,
  parseCsView,
  parseStandings,
  settledText,
  survivalLobbyLines,
  type CsStanding,
  type CsView,
} from '../../src/lib/survival.logic';
import type { AnswerMode, PublicQuestion, Reveal, ServerEnvelope } from '../../src/lib/types';
import { MatchSocket } from '../../src/lib/ws';
import { useSocketWake } from '../../src/lib/ws-wake';
import { lockedUserIds, roomErrorText } from '../../src/lib/ws.logic';
import { shouldLeaveFriendRoom } from '../../src/lib/navigation-shell.logic';
import { forgetMatch } from '../../src/lib/match-resume';
import { useMatchTicket } from '../../src/state/match';
import { useRoomEdit, type RoomNow } from '../../src/state/room-edit';
import { logFinishedMatch } from '../../src/lib/match-log';
import { useMuted } from '../../src/state/muted';
import { useSession } from '../../src/state/session';
import { DISPLAY_FONT, font, makeThemedStyles } from '../../src/theme';
import { SceneBackdrop } from '../../src/components/cosmetic-scenes';
import { MatchIntro, QueueStage, ResultBanner } from '../../src/components/battle-stage';
import { LoadingScene } from '../../src/components/loading-scene';
import { STAGE_DEFAULT } from '../../src/lib/battle-art';
import { lockBeat } from '../../src/lib/arena-motion.logic';
import { resultOutcome } from '../../src/lib/battle-stage.logic';
import { matchFacts } from '../../src/lib/stage.logic';
import { sceneUri } from '../../src/lib/cosmetic-scenes.logic';
import { shareInvite } from '../room';

type Receipt = {
  rival?: boolean;
  rated?: boolean;
  opponentRating?: number;
  coins: number;
  xp: number;
  bonus?: {
    both?: boolean;
    coins: number;
    gems: number;
    first: boolean;
    medals: number;
    remaining: number;
    chest?: 'bronze' | 'silver' | 'gold' | 'repeat';
  };
  rating?: RatingReceipt;
};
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
    answerMode?: AnswerMode;
    topicIds?: string[];
    difficulty?: string;
    questionCount?: number;
    timeLimitMs?: number;
    maxPlayers?: number;
    comboClimax?: boolean;
    finalBonusEnabled?: boolean;
    speedEnabled?: boolean;
    pressureTrial?: boolean;
    survival?: {
      categoryId: string;
      outcome: 'FIRST_OUT' | 'LAST_SURVIVOR';
      turnSeconds: number;
      allowSpectators?: boolean;
      customCategory?: { title: string; rules?: string };
    };
  };
  players: {
    userId: string;
    nickname: string;
    ready: boolean;
    connected: boolean;
    total: number;
    looks?: PlayerLooks;
  }[];
}
interface RevealMsg {
  questionIndex: number;
  correctOptionId: string | null;
  officialAnswer: string | null;
  results: RevealedPlayer[];
  /** server time at which the next question opens, or the match ends */
  nextAt?: number;
}

/** survival.maxAnswerChars default; the server re-checks the published value and refuses longer answers */
const CS_MAX_ANSWER_CHARS = 32;

function matchRules(count: number, raw: Partial<MatchRulesView>): MatchRulesView {
  return {
    questionCount: count,
    answerTimeMs: raw.answerTimeMs ?? 0,
    baseScore: raw.baseScore ?? 0,
    speedEnabled: !!raw.speedEnabled,
    speedBonuses: raw.speedBonuses,
    speedThresholdsMs: raw.speedThresholdsMs,
    climax: raw.climax ?? [],
    finalBonusPoints: raw.finalBonusPoints,
    comboBonuses: raw.comboBonuses,
    comboThresholds: raw.comboThresholds,
    climaxAppliesTo: raw.climaxAppliesTo,
  };
}

export default function MatchRoute() {
  const { roomId } = useLocalSearchParams<{ roomId: string }>();
  return <MatchScreen key={roomId} roomId={roomId} />;
}

function MatchScreen({ roomId }: { roomId: string }) {
  useEffect(() => {
    resultMusic(false);
  }, []);
  const styles = useStyles();
  const qc = useQueryClient();
  const router = useRouter();
  const outfit = useCosmeticEquipment();
  const battleBg = sceneUri('battle_background', outfit.data?.battle_background, outfit.data?.cdn);

  const ticket = useMatchTicket((s) => s.t);
  const setTicket = useMatchTicket((s) => s.set);
  const me = useSession((s) => s.me);
  const settings = useSession((s) => s.settings);
  const [status, setStatus] = useState('connecting');
  const [quote, setQuote] = useState<EntryQuote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [lobby, setLobby] = useState<Lobby | null>(null);
  // other players' outfits; empty unless the room shares looks (server flag opponentCosmetics)
  const outfits = useOpponentOutfits(lobby?.players, me?.userId);
  const outfitOf = (userId: string) => (userId === me?.userId ? outfit.data : outfits.get(userId));
  const [rules, setRules] = useState<MatchRulesView | null>(null);
  const [question, setQuestion] = useState<PublicQuestion | null>(null);
  const seen = useReportQuestions(roomId, question);
  const chestShown = useRef(false);
  // my option of every question, for the 復盤 after the match
  const [marks, setMarks] = useState<ReadonlyMap<number, boolean>>(new Map());
  const [picks, setPicks] = useState<ReadonlyMap<number, string | null>>(new Map());
  const publicScoring = useDisplay((x) => x.display.scoring);
  const [moments, setMoments] = useState<ReadonlyMap<number, RoundMoment>>(new Map());
  const attempt = useRef<Attempt | null>(null);
  const confirmed = useRef(-1);
  const syncing = useRef(true);
  const [syncingView, setSyncing] = useState(true);
  const [pendingAnswer, setPendingAnswer] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const [rankedLock, setRankedLock] = useState<ReturnType<typeof lockBeat>>(null);
  const [lockedIds, setLockedIds] = useState<ReadonlySet<string>>(new Set());
  const [myOption, setMyOption] = useState<string | null>(null);
  const [reveal, setReveal] = useState<RevealMsg | null>(null);
  const [end, setEnd] = useState<{
    matchId?: string;
    endedAt: string;
    mode: AnswerMode;
    duel: boolean;
    status: string;
    standings: ReviewStanding[];
  } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [startsAt, setStartsAt] = useState<number | null>(null);
  const [profileOf, setProfileOf] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [askLeave, setAskLeave] = useState(false);
  // Category Survival (逛三園): the server's public view, my last judge refusal, a short event ticker, the result
  const [cs, setCs] = useState<CsView | null>(null);
  const [csNotice, setCsNotice] = useState<string | null>(null);
  const [csTicker, setCsTicker] = useState<string[]>([]);
  const [csEnd, setCsEnd] = useState<{
    status: string;
    matchId?: string;
    endedAt: string;
    standings: CsStanding[];
  } | null>(null);
  // 極限攻防 (Quiz Duel): the server's public duel view, both players' questions, a short ticker, the final view
  const [duel, setDuel] = useState<DuelView | null>(null);
  const [duelQuestions, setDuelQuestions] = useState<Record<string, PublicQuestion>>({});
  const [duelTicker, setDuelTicker] = useState<string[]>([]);
  const [duelEffect, setDuelEffect] = useState<{ key: string; userId: string } | null>(null);
  const [duelEnd, setDuelEnd] = useState<DuelOutcome | null>(null);
  // ranked 極限攻防 topic pick: the pick while the room waits, then the topic of every leg
  const [duelTopics, setDuelTopics] = useState<DuelTopicPick | null>(null);
  const [duelLegs, setDuelLegs] = useState<DuelLegTopic[]>([]);
  const csCatalog = useQuery({
    queryKey: ['survival-categories'],
    queryFn: async () => parseCatalog(await api<unknown>('/v1/survival/categories')),
    enabled: !!cs || lobby?.settings?.mode === 'CATEGORY_SURVIVAL',
    retry: false,
  });
  const [emote, setEmote] = useState<MatchSticker | null>(null);
  const over = !!(end || csEnd || duelEnd);
  useEffect(() => {
    if (over) forgetMatch();
  }, [over]);
  const [totals, setTotals] = useState<ReadonlyMap<string, number>>(new Map());
  const [streak, setStreak] = useState(0);
  const [turn, setTurn] = useState<{ question: number; overtook: boolean; brokeStreak: boolean } | null>(null);
  const [survivalRecord, setSurvivalRecord] = useState(false);
  const [returning, setReturning] = useState(false);
  /** the next room of the same people, once its host opened it */
  const nextRoomId = useRef<string | undefined>(undefined);
  const [nextCode, setNextCode] = useState<string | null>(null);
  const endPlayed = useRef(false);
  const rulesRef = useRef<MatchRulesView | null>(null);
  const played = useRef({
    index: -1,
    revealed: -1,
    locked: new Set<string>(),
    streaks: new Map<string, number>(),
    lastThree: false,
    ownBeat: -1,
  });
  const deck = useDisplay((s) => s.display.copy);
  const feverThreshold = useDisplay((s) => s.display.presentation.feverTiers[0]);
  const friendsOn = useDisplay((s) => s.display.friendsEnabled);
  const { height: viewportHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const topicCatalog = useQuery({
    queryKey: ['topics', 'names'],
    ...topicLabels(qc),
    staleTime: 600_000,
    queryFn: ({ signal }) => api<{ topics: { topicId: string; name: string }[] }>('/v1/topics?view=names', { signal }),
    enabled: !!lobby?.settings?.topicIds?.length && lobby.phase === 'LOBBY',
  });
  const modeLabels = useDisplay((s) => s.display.ui.answerModeLabels);

  const sock = useRef<MatchSocket | null>(null);
  useSocketWake(sock);
  useEffect(() => {
    if (!pendingAnswer) return;
    const timer = setTimeout(() => {
      if (attempt.current?.id === pendingAnswer) sock.current?.requestSnapshot();
    }, 1800);
    return () => clearTimeout(timer);
  }, [pendingAnswer]);
  function submitAnswer(q: PublicQuestion, choice: { optionId: string } | { text: string; pass: boolean }) {
    const index = q.questionIndex;
    if (
      played.current.index !== index ||
      played.current.revealed >= index ||
      confirmed.current === index ||
      attempt.current ||
      syncing.current ||
      status !== 'open'
    )
      return;
    const payload =
      'optionId' in choice
        ? { optionId: choice.optionId }
        : { action: choice.pass ? 'PASS' : 'SUBMIT', ...(choice.pass ? {} : { answerText: choice.text }) };
    const id = sock.current?.send('ANSWER', { questionIndex: index, answerMode: q.answerMode, ...payload });
    if (!id) {
      setErr('尚未送出，請確認連線再試一次。');
      return;
    }
    setErr(null);
    attempt.current = {
      index,
      id,
      ...('optionId' in choice ? { optionId: choice.optionId } : { typed: choice.pass ? undefined : choice.text }),
    };
    setPendingAnswer(id);
    cue('lock');
    setMyOption(attempt.current.optionId ?? null);
  }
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
  const visibleSticker = emote && shouldShowEmote(settings, muted, emote.userId, me?.userId) ? emote : null;
  const live = useRef({ settings, muted, lobby, me, feverThreshold });
  live.current = { settings, muted, lobby, me, feverThreshold };

  // emotes are transient (3 s), never sticky
  useEffect(() => {
    if (!emote) return;
    const t = setTimeout(() => setEmote(null), 3000);
    return () => clearTimeout(t);
  }, [emote]);

  useEffect(() => {
    if (!ticket || ticket.roomId !== roomId) return;
    let currentCs: CsView | null = null;
    let duelRev = -1;
    const applyDuel = (raw: unknown, fresh: boolean) => {
      const u = parseDuelUpdate(raw);
      if (!u) return;
      if (!fresh && u.view.rev < duelRev) return; // an older update after a newer one: keep the newer view
      const newRev = u.view.rev > duelRev;
      duelRev = u.view.rev;
      setDuel(u.view);
      setDuelQuestions((q) => (fresh ? u.questions : { ...q, ...u.questions }));
      const l = live.current;
      const meId = l.me?.userId;
      if (fresh) setDuelEffect(null);
      else if (newRev) {
        const correct = u.events.find((e) => e.type === 'CORRECT');
        if (correct?.type === 'CORRECT') {
          setDuelEffect(
            correct.userId === meId ? { key: `${u.view.leg}:${u.view.rev}`, userId: correct.userId } : null,
          );
        } else if (u.view.phase !== 'HANDOFF' && u.view.phase !== 'TURN') setDuelEffect(null);
      }
      for (const e of u.events) {
        const c = duelCue(e, meId);
        if (c && !(c === 'buzz_in' && l.settings.hideOthersEffects)) cue(c);
      }
      const name = (id: string) => l.lobby?.players.find((x) => x.userId === id)?.nickname ?? '玩家';
      const lines = u.events.map((e) => duelEventLine(e, meId, name, u.reveals)).filter((x): x is string => !!x);
      if (lines.length) setDuelTicker((t) => [...lines.reverse(), ...t].slice(0, 4));
      setErr(null);
    };
    const showResult = (result: Record<string, unknown>) => {
      const status = String(result.status ?? '');
      const endedAt = new Date(
        typeof result.endedAtMs === 'number' ? result.endedAtMs : serverClock.now(),
      ).toISOString();
      if (result.mode === 'QUIZ_DUEL') {
        const final = parseDuelResult(result.duel);
        if (final) setDuelEnd(final);
      }
      if (result.mode === 'CATEGORY_SURVIVAL') {
        resultMusic(true);
        setCsEnd({
          status,
          endedAt,
          matchId: typeof result.matchId === 'string' ? result.matchId : undefined,
          standings: parseStandings(result.standings),
        });
      } else if (Array.isArray(result.standings)) {
        setEnd({
          status,
          endedAt,
          duel: result.mode === 'QUIZ_DUEL',
          mode:
            result.answerMode === 'TEXT_ENTRY' || result.mode === 'QUIZ_DUEL'
              ? 'TEXT_ENTRY'
              : result.answerMode === 'MULTIPLE_CHOICE'
                ? 'MULTIPLE_CHOICE'
                : (live.current.lobby?.settings?.answerMode ?? ticket.queue?.mode) === 'TEXT_ENTRY'
                  ? 'TEXT_ENTRY'
                  : 'MULTIPLE_CHOICE',
          matchId: typeof result.matchId === 'string' ? result.matchId : undefined,
          standings: result.standings,
        });
      }
    };
    const ready = () => {
      syncing.current = false;
      setSyncing(false);
    };
    const record = (r: RevealMsg) => {
      const index = r.questionIndex;
      const active = attempt.current;
      const item = moment(
        index,
        r.results,
        live.current.me?.userId,
        rulesRef.current,
        active?.index === index ? active.typed : undefined,
      );
      if (item) {
        setMoments((all) => new Map(all).set(index, { ...item, typed: item.typed ?? all.get(index)?.typed }));
        setPicks((all) => new Map(all).set(index, item.mine.optionId ?? null));
      }
      const own = r.results.find((x) => x.userId === live.current.me?.userId);
      if (own) setMarks((all) => new Map(all).set(index, !!own.correct));
      setPendingAnswer(null);
      attempt.current = null;
    };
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
              myStreak: number;
              myMarks?: boolean[];
              myAnswer: { locked: boolean; optionId?: string | null } | null;
              reveal: RevealMsg | null;
              lockedUserIds?: string[];
              survival?: unknown;
              duel?: unknown;
              duelTopics?: unknown;
              duelLegs?: unknown;
              result?: Record<string, unknown>;
              questionCount?: number;
              rules?: MatchRulesView;
              nextCode?: string;
              nextRoomId?: string;
            };
            ready();
            setErr(null);
            setLobby(snap);
            nextRoomId.current = snap.nextRoomId;
            if (snap.nextCode) setNextCode(snap.nextCode);
            currentCs = parseCsView(snap.survival);
            setCs(currentCs);
            if (snap.duel) applyDuel(snap.duel, true);
            setDuelTopics(parseDuelTopics(snap.duelTopics, Date.now()));
            setDuelLegs(parseDuelLegs(snap.duelLegs));
            if (snap.result) showResult(snap.result);
            if (snap.rules) {
              rulesRef.current = matchRules(snap.questionCount ?? 10, snap.rules);
              setRules(rulesRef.current);
            }
            const prev = played.current;
            prev.index = snap.question?.questionIndex ?? prev.index;
            prev.locked = new Set(snap.lockedUserIds ?? []);
            setQuestion(snap.question);
            setStreak(snap.myStreak ?? 0);
            if (snap.myMarks) setMarks(new Map(snap.myMarks.map((ok, i) => [i, ok])));
            setTotals(new Map(snap.players.map((player) => [player.userId, player.total])));
            if (snap.reveal) {
              record(snap.reveal);
              prev.revealed = snap.reveal.questionIndex;
              prev.streaks = new Map(snap.reveal.results.map((player) => [player.userId, player.streak]));
              setStreak(prev.streaks.get(live.current.me?.userId ?? '') ?? 0);
            }
            const saved = attempt.current;
            const same = saved?.index === snap.question?.questionIndex;
            const accepted = !!snap.myAnswer?.locked;
            confirmed.current = accepted ? prev.index : -1;
            if (!accepted && same && saved && !snap.reveal) setErr('未收到答案，請重新作答。');
            if (!same || !accepted) attempt.current = null;
            setPendingAnswer(null);
            setMyOption(
              snap.reveal?.results.find((x) => x.userId === live.current.me?.userId)?.optionId ??
                (accepted ? (snap.myAnswer?.optionId ?? attempt.current?.optionId ?? null) : null),
            );
            setLocked(!!snap.myAnswer?.locked);
            setRankedLock(null);
            setTurn(null);
            if (snap.myAnswer?.locked) prev.ownBeat = prev.index;
            setReveal(snap.reveal ?? null);
            setLockedIds(new Set(snap.lockedUserIds ?? []));
            break;
          }
          case 'LOBBY':
            setLobby(p as unknown as Lobby);
            // A failed plan sends ERROR immediately followed by LOBBY. Keep it visible until retry.
            break;
          case 'MATCH_START': {
            resultMusic(false);
            setMarks(new Map());
            cue('start');
            setStartsAt(typeof p.startsAt === 'number' ? p.startsAt : null);
            setLobby((current) => (current ? { ...current, phase: 'COUNTDOWN' } : current));
            setErr(null);
            if (p.mode === 'CATEGORY_SURVIVAL') break; // no quiz rules; the CS_UPDATE that follows carries the game
            if (p.mode === 'QUIZ_DUEL') {
              setDuelTicker([]);
              setDuelTopics(null);
              setDuelLegs(parseDuelLegs((p.duel as { legs?: unknown } | undefined)?.legs));
              break; // the DUEL_UPDATE that follows carries the clocks and questions
            }
            const r = (p.rules ?? {}) as Partial<MatchRulesView>;
            rulesRef.current = matchRules(Number(p.questionCount ?? 10), r);
            setRules(rulesRef.current);
            break;
          }
          case 'QUESTION': {
            const next = p as unknown as PublicQuestion;
            const previous = played.current;
            if (next.questionIndex <= previous.index) break;
            ready();
            setErr(null);
            attempt.current = null;
            confirmed.current = -1;
            setPendingAnswer(null);
            const r = rulesRef.current;
            const climax = !!r && climaxTenthsAt(r.climax, r.questionCount, next.questionIndex) > 10;
            // the last question was already called out, before its clock started
            if (r?.questionCount !== next.questionIndex + 1) cue(climax ? 'final_question' : 'question');
            previous.index = next.questionIndex;
            previous.locked = new Set();
            setQuestion(next);
            setLocked(false);
            setLockedIds(previous.locked);
            setMyOption(null);
            setReveal(null);
            setTurn(null);
            setRankedLock(null);
            break;
          }
          case 'PLAYER_LOCKED': {
            const state = played.current;
            if (typeof p.questionIndex === 'number' && p.questionIndex !== state.index) break;
            const fresh = lockedUserIds(p).filter((uid) => !state.locked.has(uid));
            if (!fresh.length) break;
            state.locked = new Set([...state.locked, ...fresh]);
            setLockedIds(state.locked);
            const theirLock = fresh.some((uid) => uid !== live.current.me?.userId);
            if (theirLock && !live.current.settings.hideOthersEffects) cue('buzz_in');
            if (theirLock && typeof p.questionIndex === 'number') {
              const effect = lockBeat(p.questionIndex, state.index, false, !!live.current.settings.hideOthersEffects);
              if (effect) setRankedLock(effect);
            }
            break;
          }
          case 'ANSWER_ACK': {
            if (
              !matchesAck(attempt.current, played.current.index, m.requestId, p) ||
              confirmed.current === played.current.index
            )
              break;
            confirmed.current = played.current.index;
            setPendingAnswer(null);
            setLocked(true);
            const state = played.current;
            if (p.locked === true && typeof p.questionIndex === 'number' && p.questionIndex !== state.ownBeat) {
              const effect = lockBeat(p.questionIndex, state.index, true, false);
              if (effect) {
                state.ownBeat = p.questionIndex;
                setRankedLock(effect);
              }
            }
            break;
          }
          case 'DEADLINE_REVISION':
            if (p.questionIndex !== played.current.index) break;
            setQuestion((q) => (q ? { ...q, deadlineAt: p.deadlineAt as number } : q));
            break;
          case 'REVEAL': {
            const r = p as unknown as RevealMsg;
            const state = played.current;
            if (r.questionIndex !== state.index || state.revealed >= r.questionIndex) break;
            state.revealed = r.questionIndex;
            record(r);
            setErr(null);
            const { me: player, feverThreshold, settings: prefs } = live.current;
            const mine = r.results.find((x) => x.userId === player?.userId);
            const beat = duelTurn(r.results, state.streaks, player?.userId);
            const prior = mine ? (mine.previousStreak ?? state.streaks.get(mine.userId) ?? 0) : 0;
            setTurn({
              question: r.questionIndex,
              overtook: beat.overtook,
              brokeStreak: !prefs.hideOthersEffects && beat.brokeStreak,
            });
            state.streaks = new Map(r.results.map((x) => [x.userId, x.streak]));
            if (mine && mine.optionId !== undefined) setMyOption(mine.optionId);

            setStreak(mine?.streak ?? 0);
            setReveal(r);
            setTotals(new Map(r.results.map((x) => [x.userId, x.total])));
            if (!mine) break;
            if (beat.overtook) cue('opponent_overtaken');
            else if (beat.brokeStreak && !prefs.hideOthersEffects) cue('streak_breaker');
            else if (!mine.correct && prior >= feverThreshold) cue('fever_end');
            else if (mine.streak >= feverThreshold && prior < feverThreshold) cue('fever');
            else if (mine.streak === 2) cue('combo_start');
            else if (!mine.missed)
              cue(mine.correct ? (topSpeedBonus(mine, rulesRef.current) ? 'fast_correct' : 'correct') : 'wrong');
            break;
          }
          case 'ROOM_NEXT':
            nextRoomId.current = typeof p.roomId === 'string' ? p.roomId : undefined;
            if (typeof p.code === 'string') setNextCode(p.code);
            break;
          case 'EMOTE': {
            const l = live.current;
            const id = p.emoteId;
            const sender = String(p.userId);
            if (stickerId(id) && shouldShowEmote(l.settings, l.muted, sender, l.me?.userId))
              setEmote({ userId: sender, id, sequence: m.seq });
            break;
          }
          case 'MATCH_END':
            showResult(p);
            break;
          case 'CS_DELTA': {
            const events = parseCsEvents(p.events);
            const l = live.current;
            const meId = l.me?.userId;
            const prev = currentCs;
            if (!prev) {
              s.requestSnapshot();
              break;
            }
            const applied = applyCsDelta(prev, {
              rev: Number(p.rev ?? 0),
              phase: (p.phase as typeof prev.phase) ?? prev.phase,
              currentPlayerId: (p.currentPlayerId as string | null) ?? null,
              turnDeadline: typeof p.turnDeadline === 'number' ? p.turnDeadline : null,
              pausedRemainingMs: typeof p.pausedRemainingMs === 'number' ? p.pausedRemainingMs : null,
              acceptedCount: Number(p.acceptedCount ?? prev.accepted.length),
              wordChainNextEdge: (p.wordChainNextEdge as string | null | undefined) ?? null,
              finalDuel: Boolean(p.finalDuel),
              players: Array.isArray(p.players) ? (p.players as typeof prev.players) : undefined,
              activeVote: (p.activeVote as typeof prev.activeVote) ?? null,
              events,
            });
            if (applied.needsResync) {
              s.requestSnapshot();
              break;
            }
            if (applied.view === prev) break;
            currentCs = applied.view;
            setCs(currentCs);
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
          case 'RESYNC_REQUIRED': {
            s.requestSnapshot();
            break;
          }
          case 'CS_UPDATE': {
            const view = parseCsView(p.survival);
            if (!view) break;
            const events = parseCsEvents(p.events);
            const l = live.current;
            const meId = l.me?.userId;
            currentCs = view;
            setCs(view);
            setErr(null);
            for (const c of cuesFor(events, meId, !!l.settings.hideOthersEffects)) cue(c);
            if (
              !played.current.lastThree &&
              view.players.filter((player) => player.alive).length === 3 &&
              events.some((event) => event.type === 'eliminated')
            ) {
              played.current.lastThree = true;
              cue('cs_last_three');
            }
            const rejected = myRejection(events, meId);
            if (rejected) setCsNotice(rejected);
            else if (events.some((e) => e.type === 'turn')) setCsNotice(null);
            const name = (id: string) => l.lobby?.players.find((x) => x.userId === id)?.nickname ?? '玩家';
            const lines = events.map((e) => eventLine(e, meId, name)).filter((x): x is string => !!x);
            if (lines.length) setCsTicker((t) => [...lines.reverse(), ...t].slice(0, 4));
            break;
          }
          case 'DUEL_UPDATE':
            applyDuel(p, false);
            break;
          case 'DUEL_TOPICS':
            setDuelTopics(parseDuelTopics(p, Date.now()));
            break;
          case 'ROOM_CLOSED':
            setErr('房間已關閉');
            break;
          case 'ERROR':
            if (m.requestId && attempt.current?.id === m.requestId && confirmed.current !== attempt.current.index) {
              attempt.current = null;
              setPendingAnswer(null);
              setMyOption(null);
              setLocked(false);
            }
            setErr(roomErrorText(String(p.code ?? ''), String(p.message ?? '')));
            break;
        }
      },
      (state) => {
        if (state !== 'open') {
          syncing.current = true;
          setSyncing(true);
        }
        setStatus(state);
      },
      async () => (await api<{ ws: { ticket: string } }>(`/v1/rooms/${roomId}/ticket`, { method: 'POST' })).ws.ticket,
      true,
    );
    sock.current = s;
    s.connect();
    return () => s.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticket, roomId]);

  // Release the reservation on hardware back as well as the explicit leave action; the socket may already be gone.
  const closeMatch = useCallback(() => {
    forgetMatch();
    sock.current?.close();
    if (shouldLeaveFriendRoom(roomId, ticket, lobby?.kind, !!(end || csEnd || duelEnd)))
      void api(`/v1/rooms/${roomId}/leave`, { method: 'POST' }).catch(() => undefined);
  }, [ticket, lobby?.kind, end, csEnd, duelEnd, roomId]);
  const leave = () => {
    closeMatch();
    router.dismissTo('/');
  };
  const backFromMatch = useCallback(() => {
    closeMatch();
    if (router.canGoBack()) router.back();
    else router.dismissTo('/');
  }, [closeMatch, router]);
  const inPlay = useRef(false);
  inPlay.current =
    (!!question || !!duel || (!!cs && cs.phase !== 'LOBBY')) && !end && !csEnd && !duelEnd && status !== 'closed';
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        if (inPlay.current) setAskLeave(true);
        else backFromMatch();
        return true;
      });
      return () => sub.remove();
    }, [backFromMatch]),
  );
  /** Leaving a running game costs the player, so the ✕ asks first; a lobby or a finished game just closes. */
  const running = (!!question || !!duel || (!!cs && cs.phase !== 'LOBBY')) && !end && !csEnd && !duelEnd;
  const onClose = () => (running ? setAskLeave(true) : backFromMatch());
  const leaveDialog = (
    <Dialog visible={askLeave && running} title="要離開這場比賽嗎？" onClose={() => setAskLeave(false)}>
      <Body>{lobby?.kind === 'RANKED' ? '排位中途離開算落敗，積分會下降。' : '離開後這一局就不能再回來。'}</Body>
      <Button label="繼續比賽" onPress={() => setAskLeave(false)} />
      <Button label="離開" kind="danger" compact onPress={backFromMatch} />
    </Dialog>
  );
  const playerSheet = (
    <PlayerSheet
      userId={profileOf}
      onClose={() => setProfileOf(null)}
      context={(end ?? csEnd)?.matchId}
      muted={!!profileOf && muted.has(profileOf)}
      onToggleMute={profileOf && profileOf !== me?.userId ? () => toggleMute(profileOf) : undefined}
    />
  );

  const isHost = lobby?.hostId === me?.userId;
  const board = useMemo(
    () => (lobby?.players ?? []).map((p) => ({ ...p, total: totals.get(p.userId) ?? p.total })),
    [lobby, totals],
  );
  const voters = useMemo(() => {
    const groups = new Map<string, Voter[]>();
    for (const result of reveal?.results ?? []) {
      if (!result.optionId) continue;
      const player = board.find((p) => p.userId === result.userId);
      if (!player) continue;
      const group = groups.get(result.optionId) ?? [];
      group.push({
        userId: player.userId,
        nickname: player.nickname,
        color: player.userId === me?.userId ? '#FF4350' : '#2F7BFF',
        outfit: player.userId === me?.userId ? outfit.data : outfits.get(player.userId),
      });
      groups.set(result.optionId, group);
    }
    return groups;
  }, [board, me?.userId, outfit.data, outfits, reveal]);
  const myRank = end?.standings.find((s) => s.userId === me?.userId)?.rank;
  // the battle score runs from the VS screen to the last reveal, and speeds up on multiplied questions
  const fighting = !end && !csEnd && !duelEnd && (!!question || !!duel || lobby?.phase === 'COUNTDOWN');
  const finalStretch =
    !!rules &&
    !!question &&
    (climaxTenthsAt(rules.climax, rules.questionCount, question.questionIndex) > 10 ||
      question.questionIndex === rules.questionCount - 1);
  const decider = !!duel && duel.leg === duel.legs - 1 && duel.legs > 1 && duel.phase !== 'SETTLED';
  useEffect(() => {
    battleMusic(fighting && !cs ? (finalStretch || decider ? 'final' : 'fight') : null);
  }, [cs, decider, fighting, finalStretch]);
  // 決勝時刻: the call for the last question ends exactly when the server opens it
  const [calling, setCalling] = useState(false);
  const callAt = rules && reveal?.questionIndex === rules.questionCount - 2 ? reveal.nextAt : undefined;
  useEffect(() => {
    const wait = finaleDelay(serverClock.now(), callAt);
    if (wait === null) return;
    const t = setTimeout(() => setCalling(true), wait);
    return () => clearTimeout(t);
  }, [callAt]);
  const lastRound = !!rules && question?.questionIndex === rules.questionCount - 1;
  const fromBehind = lastRound && !!reveal && quizComeback(reveal.results, me?.userId);
  const [callingDecider, setCallingDecider] = useState(false);
  const duelFromBehind = !!duelEnd && duelComeback(duelEnd, me?.userId);
  const deciderCalled = useRef(false);
  useEffect(() => {
    if (!decider || deciderCalled.current) return;
    deciderCalled.current = true;
    // a player who comes back in the middle of the round has missed the call
    if (duel?.phase === 'LEG_BREAK') setCallingDecider(true);
  }, [decider, duel?.phase]);
  const allTied = !!end && end.standings.length > 1 && end.standings.every((s) => s.rank === 1);
  // both kinds of game are settled by the server, a moment after the players see the result
  const settled = end ?? csEnd;
  const csMine = csEnd?.standings.find((s) => s.userId === me?.userId);
  const csTied = !!csEnd && csEnd.standings.length > 1 && csEnd.standings.every((s) => s.rank === csMine?.rank);
  const mood = (csEnd ? csTied : allTied) ? 'draw' : (csEnd ? csMine?.won : myRank === 1) ? 'win' : 'lose';
  const [receiptPending, setReceiptPending] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  useEffect(() => {
    const uid = me?.userId;
    if (!uid || settled?.status !== 'COMPLETED' || chestShown.current) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function read(attempt: number) {
      let paid: Receipt | null = null;
      try {
        if (settled?.matchId)
          paid = (
            await api<{ receipt: typeof receipt }>(`/v1/me/matches/${settled.matchId}/rewards`, {
              signal: abort.signal,
            })
          ).receipt;
      } catch {
        /* Settlement may still be processing. Never infer a payout from rank. */
      }
      if (abort.signal.aborted || useSession.getState().me?.userId !== uid || chestShown.current) return;
      if (!paid && settled?.matchId && attempt < 4) {
        timer = setTimeout(() => void read(attempt + 1), 350 * 2 ** attempt);
        return;
      }
      chestShown.current = true;
      const bonus = paid?.bonus;
      if (paid && bonus) paid = { ...paid, coins: paid.coins + bonus.coins };
      setReceipt(paid);
      const move = paid?.rating && rankMove(paid.rating.before, paid.rating.after);
      if (move === 'TIER_UP' || move === 'STEP_UP') cue('rank_up');
      // ProfileSync observes the account query. Refresh once after settlement, including the timeout fallback.
      void refreshGrant(qc, paid?.rating || (lobby?.kind ?? ticket?.kind) === 'RANKED' ? 'ranked' : 'match');
      // the game moved the missions and today's chest
      void qc.invalidateQueries({ queryKey: ['missions'] });
      void qc.invalidateQueries({ queryKey: ['liveops'] });
      const chest = bonus?.chest;
      // a match over the daily limits pays nothing: the result page is enough, an empty prize window is not
      if (!paid) {
        setReceiptPending(true);
        return;
      }
      if (!paid.coins && !paid.xp && !bonus?.gems && !bonus?.medals && !chest) return;
      showPrize(
        [bonus?.first ? '今天的首勝加碼也算進去了' : '', bonus?.both ? '循環寶箱也一起打開了' : '']
          .filter(Boolean)
          .join('、'),
        { coins: paid?.coins, gems: bonus?.gems, xp: paid?.xp, medals: bonus?.medals },
        chest
          ? `${{ bronze: '銅牌', silver: '銀牌', gold: '黃金', repeat: '循環' }[chest]}寶箱開啟！`
          : { win: '勝利獎勵', draw: '平手獎勵', lose: '參加獎' }[mood],
        undefined,
        {
          mood,
          chest,
          note: bonus ? `再 ${bonus.remaining} 枚勳章開下一個寶箱` : undefined,
          // 「逆轉勝」 has the screen first
          ...(duelFromBehind ? { waitMs: 1900 } : {}),
        },
      );
    }
    void read(0);
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [settled, me?.userId, mood, qc, lobby?.kind, ticket?.kind, duelFromBehind]);
  const myTotal = end?.standings.find((s) => s.userId === me?.userId)?.total ?? 0;
  const ranked = (lobby?.kind ?? ticket?.kind) === 'RANKED';
  useEffect(() => {
    const uid = me?.userId;
    if (!uid || settled?.status !== 'COMPLETED' || !settled.matchId) return;
    const common = { match_id: settled.matchId, ended_at: settled.endedAt, players: settled.standings.length };
    if (csMine) {
      logFinishedMatch(qc, uid, {
        ...common,
        kind: 'CATEGORY_SURVIVAL',
        rank: csMine.rank,
        correct: csMine.accepted,
        abandoned: csMine.abandoned,
        outcome: csMine.won ? 'WIN' : null,
      });
      return;
    }
    const mine = end?.standings.find((s) => s.userId === uid);
    if (!end || !mine) return;
    const rating = receipt?.rating;
    logFinishedMatch(qc, uid, {
      ...common,
      kind: ranked ? 'RANKED' : 'ROOM',
      answer_mode: end.mode,
      season_id: null,
      status: end.status,
      total: mine.total,
      correct: mine.correct ?? 0,
      question_count: mine.marks?.length,
      duel: end.duel,
      rank: mine.rank,
      outcome: ranked ? (allTied ? 'DRAW' : mine.rank === 1 ? 'WIN' : 'LOSS') : null,
      abandoned: !!mine.abandoned,
      coins_awarded: receipt?.coins ?? 0,
      rival: receipt?.rival,
      rating_delta: rating ? rating.after.rating - rating.before.rating : null,
      rating_after: rating?.after.rating ?? null,
    });
  }, [qc, me?.userId, settled, csMine, end, ranked, receipt, allTied]);
  useEffect(() => {
    if (end?.status === 'COMPLETED' && myRank !== undefined && !endPlayed.current) {
      endPlayed.current = true;
      resultMusic(true);
      // a round won from behind has its own fanfare
      if (!duelFromBehind) cue(allTied ? 'draw' : myRank === 1 ? 'victory' : 'defeat');
    }
  }, [end?.status, myRank, allTied, duelFromBehind]);
  const csCategory = cs?.categoryId;
  const csOutcome = cs?.settings.outcome;
  const csTurnSeconds = cs?.settings.turnSeconds;
  useEffect(() => {
    if (!csEnd || csEnd.status !== 'COMPLETED' || endPlayed.current || !me?.userId) return;
    const own = csEnd.standings.find((stand) => stand.userId === me.userId);
    if (!own) return;
    endPlayed.current = true;
    const tied = csEnd.standings.length > 1 && csEnd.standings.every((x) => x.rank === own.rank);
    cue(tied ? 'draw' : own.won ? 'victory' : 'defeat');
  }, [csEnd, me?.userId]);
  useEffect(() => {
    if (csEnd?.status !== 'COMPLETED' || !csCategory || !me?.userId) return;
    const own = csEnd.standings.find((stand) => stand.userId === me.userId);
    if (!own?.accepted) return;
    let current = true;
    const key = `quizman:cs-record:${me.userId}:${csCategory}:${csOutcome}:${csTurnSeconds}`;
    void AsyncStorage.getItem(key)
      .then(async (saved) => {
        if (!(own.accepted > Number(saved ?? 0))) return;
        await AsyncStorage.setItem(key, String(own.accepted));
        if (current) {
          setSurvivalRecord(true);
          cue('cs_record');
        }
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [csEnd, csCategory, csOutcome, csTurnSeconds, me?.userId]);

  // 回到房間 (friend rooms only): the host opens the next room with the same settings and tells everyone its code; the
  // others follow with one tap. Ranked never offers the same opponent again.
  async function backToRoom() {
    if (returning) return;
    const config = lobby?.settings;
    if (isHost ? !config : !nextCode) return;
    setReturning(true);
    setErr(null);
    try {
      type NextRoom = { roomId: string; code?: string; inviteUrl?: string; ws: { url: string; ticket: string } };
      let sameRoom = true;
      const open = (body: object) => api<NextRoom>('/v1/rooms', { method: 'POST', body });
      const room =
        isHost && config
          ? await open({ previousRoomId: roomId, settings: roomSettingsRequest(config) }).catch((e: unknown) => {
              // the old code is gone (a long game or a long break): the group still goes on, with a new code
              if (!(e instanceof ApiError) || e.code !== 'ROOM_NOT_FOUND') throw e;
              sameRoom = false;
              return open(roomSettingsRequest(config));
            })
          : await api<NextRoom>('/v1/rooms/join', {
              method: 'POST',
              body: { code: nextCode, expectedRoomId: nextRoomId.current },
            });
      if (isHost && room.code)
        sock.current?.send('ROOM_NEXT', { code: room.code, ...(sameRoom ? { roomId: room.roomId } : {}) });
      const old = sock.current;
      setTimeout(() => old?.close(), 400); // let the announcement leave before the socket closes
      setTicket({
        kind: 'ROOM',
        roomId: room.roomId,
        url: room.ws.url,
        ticket: room.ws.ticket,
        ...(room.code || nextCode ? { code: room.code ?? nextCode!, inviteUrl: room.inviteUrl } : {}),
      });
      router.replace(`/match/${room.roomId}`);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setReturning(false);
    }
  }
  const roomAgain = (
    <ResultAction
      primary
      label={isHost || nextCode ? '回到房間' : '等房主回到房間'}
      disabled={!isHost && !nextCode}
      busy={returning}
      onPress={() => void backToRoom()}
    />
  );
  const quickQueue = () =>
    router.replace({
      pathname: '/ranked',
      params: {
        mode:
          duelEnd || duel || lobby?.settings?.mode === 'QUIZ_DUEL'
            ? 'TEXT_ENTRY'
            : (question?.answerMode ?? lobby?.settings?.answerMode ?? ticket?.queue?.mode),
        requeue: '1',
      },
    });

  // the built-in stage is already dark in the middle, where the words stand
  const stageBackdrop = (
    <>
      <SceneBackdrop uri={battleBg ?? STAGE_DEFAULT} scrim={battleBg ? 0.5 : 0} scrimColor={ink.deep} />
      <FinaleLights on={calling || lastRound || decider} />
    </>
  );

  if (!ticket)
    return (
      <Screen onClose={() => router.dismissTo('/battle')}>
        <ErrorView text="連線已過期，請重新加入。" retryLabel="回對戰頁" onRetry={() => router.dismissTo('/battle')} />
      </Screen>
    );

  const myReady = !!lobby?.players.find((p) => p.userId === me?.userId)?.ready;
  const myReveal = reveal?.results.find((r) => r.userId === me?.userId);

  const connection =
    status === 'closed' && !end && !csEnd ? (
      <Banner kind="error" text="連線已結束，無法回到這一局。" action={{ label: '回首頁', onPress: leave }} />
    ) : status !== 'open' && status !== 'closed' ? (
      <Banner kind="warn" text={status === 'reconnecting' ? '重新連線中…' : '連線中…'} />
    ) : null;

  const nickname = (id: string) => lobby?.players.find((x) => x.userId === id)?.nickname ?? '玩家';
  const csCategories = csCatalog.data?.categories ?? [];
  const csLobbyCategories = csCategories;

  const receiptWait = receiptPending ? (
    <Banner
      text="尚未取得結算結果，稍後可到對局紀錄查看。"
      action={{ label: '對局紀錄', onPress: () => router.push('/history') }}
    />
  ) : null;
  const earned =
    receipt && (receipt.coins || receipt.bonus || receipt.xp) ? (
      <View style={styles.earned}>
        {receipt.coins ? <Earned kind="coins" value={receipt.coins} /> : null}
        {receipt.bonus?.gems ? <Earned kind="gems" value={receipt.bonus.gems} /> : null}
        {receipt.xp ? <Text style={styles.earnedText}>經驗 +{receipt.xp}</Text> : null}
        {receipt.bonus ? <Text style={styles.earnedText}>勳章 +{receipt.bonus.medals}</Text> : null}
      </View>
    ) : null;
  if (csEnd) {
    const mine = csEnd.standings.find((s) => s.userId === me?.userId);
    const done = csEnd.status === 'COMPLETED';
    const csRival = csEnd.standings.length === 2 ? csEnd.standings.find((s) => s !== mine) : undefined;
    const tied = csEnd.standings.length > 1 && csEnd.standings.every((x) => x.rank === mine?.rank);
    const outcome = done && mine ? (tied ? 'draw' : mine.won ? 'win' : 'lose') : null;
    const reason = done ? settledText(cs?.settledReason ?? null) : '';
    return (
      <Screen
        onClose={onClose}
        backdrop={<SceneBackdrop uri={STAGE_DEFAULT} scrim={outcome === 'lose' ? 0.72 : 0.3} scrimColor={ink.shell} />}
      >
        {outcome ? (
          <ResultBanner outcome={outcome} />
        ) : (
          <Text accessibilityRole="header" style={styles.verdict}>
            {done ? '比賽結束' : '這一局已取消'}
          </Text>
        )}
        <View style={{ alignItems: 'center', gap: 2 }}>
          <Text style={styles.csCategory}>{categoryName(cs, csCategories)}</Text>
          <Text style={styles.reason}>大家一共說了 {cs?.accepted.length ?? 0} 個答案</Text>
          {reason ? <Text style={styles.reason}>{reason}</Text> : null}
        </View>
        {done && csRival && mine ? (
          <VersusReview
            unit="個"
            mine={{ ...mine, nickname: mine.nickname || nickname(mine.userId), total: mine.accepted }}
            rival={{ ...csRival, nickname: csRival.nickname || nickname(csRival.userId), total: csRival.accepted }}
            mineOutfit={outfitOf(mine.userId)}
            rivalOutfit={outfitOf(csRival.userId)}
            onOpenRival={() => setProfileOf(csRival.userId)}
          />
        ) : (
          <Standings
            unit="個"
            meId={me?.userId}
            outfitOf={outfitOf}
            onOpen={setProfileOf}
            rows={csEnd.standings.map((s) => ({
              userId: s.userId,
              nickname: s.nickname || nickname(s.userId),
              total: s.accepted,
              rank: s.rank || csEnd.standings.length,
            }))}
          />
        )}
        {survivalRecord ? <Text style={styles.record}>你的新紀錄：{mine?.accepted ?? 0} 個！</Text> : null}
        {done ? receiptWait : null}
        {earned}
        {done ? <TodayChest /> : null}
        {err && <Banner kind="error" text={err} />}
        <ResultActionDeck>
          {roomAgain}
          <ResultActionRow>
            <ResultAction label="回到大廳" onPress={() => router.dismissTo('/')} />
            <ResultAction label="回對戰" onPress={() => router.dismissTo('/battle')} />
          </ResultActionRow>
        </ResultActionDeck>
        {playerSheet}
      </Screen>
    );
  }

  if (cs && cs.phase !== 'LOBBY')
    return (
      <Screen scroll={false} bleed backdrop={stageBackdrop} edges={[]}>
        {leaveDialog}
        {connection || err ? (
          <View style={styles.overNotice}>
            {connection}
            {err && <Banner kind="error" text={err} />}
          </View>
        ) : null}
        <SurvivalStage
          offline={status !== 'open'}
          onClose={onClose}
          view={cs}
          category={categoryName(cs, csCategories)}
          meId={me?.userId}
          nameOf={nickname}
          outfitOf={outfitOf}
          notice={csNotice}
          ticker={csTicker}
          maxChars={CS_MAX_ANSWER_CHARS}
          onSubmit={(text) => {
            setCsNotice(null);
            sock.current?.send('CS_SUBMIT', { text });
          }}
          onPass={() => sock.current?.send('CS_PASS', {})}
          onVote={(voteId, choice) => sock.current?.send('CS_VOTE', buildCsVotePayload(voteId, choice))}
          onChallenge={(pendingId, action) =>
            sock.current?.send('CS_CHALLENGE', buildCsChallengePayload(pendingId, action))
          }
        />
      </Screen>
    );

  if (duelTopics && !duel && !end)
    return (
      <Screen scroll={false} onClose={onClose} backdrop={stageBackdrop}>
        {connection}
        {err && <Banner kind="error" text={err} />}
        <DuelTopicPicker
          pick={duelTopics}
          meId={me?.userId}
          opponentName={nickname(lobby?.players.find((x) => x.userId !== me?.userId)?.userId ?? '')}
          onPick={(topicId) => sock.current?.send('DUEL_PICK_TOPIC', { topicId })}
        />
      </Screen>
    );

  if (duel && !end && !duelEnd)
    return (
      <Screen
        scroll={false}
        bleed
        backdrop={stageBackdrop}
        edges={[]}
        overlay={callingDecider ? <FinaleCall title="決勝局" onDone={() => setCallingDecider(false)} /> : null}
      >
        {leaveDialog}
        {connection || err ? (
          <View style={styles.overNotice}>
            {connection}
            {err && <Banner kind="error" text={err} />}
          </View>
        ) : null}
        <DuelStage
          offline={status !== 'open'}
          onClose={onClose}
          view={duel}
          questions={duelQuestions}
          meId={me?.userId}
          nameOf={nickname}
          outfitOf={outfitOf}
          ticker={duelTicker}
          sceneBackground={!!battleBg}
          answerEffect={duelEffect}
          notice={null}
          legs={duelLegs}
          onAnswer={(rev, answerText) => sock.current?.send('DUEL_ANSWER', { rev, answerText })}
          onSkip={(rev) => sock.current?.send('DUEL_SKIP', { rev })}
        />
      </Screen>
    );

  const duelText = duelEnd ? duelResultText(duelEnd, me?.userId) : null;

  if (end) {
    const done = end.status === 'COMPLETED';
    const outcome = resultOutcome(done, allTied, myRank);
    const own = end.standings.find((x) => x.userId === me?.userId);
    const rival = end.standings.length === 2 ? end.standings.find((x) => x !== own) : undefined;
    const opponent = rival ? outfits.get(rival.userId) : undefined;
    const frame = receipt?.rival ? opponent?.frame : undefined;
    return (
      <Screen
        onClose={onClose}
        backdrop={<SceneBackdrop uri={STAGE_DEFAULT} scrim={outcome === 'lose' ? 0.72 : 0.3} scrimColor={ink.shell} />}
        overlay={duelFromBehind ? <FinaleFinish comeback title="逆轉勝！" /> : null}
      >
        <LevelUpMoment user={me?.userId} />
        {outcome && end.standings.length === 2 ? <ResultBanner outcome={outcome} /> : null}
        {outcome && end.standings.length === 2 ? (
          <Text style={styles.quip}>{pickLine(deck, outcome, end.matchId ?? roomId)}</Text>
        ) : null}
        {!done ? (
          <Text accessibilityRole="header" style={styles.verdict}>
            {end.status === 'NO_CONTEST' ? '這一場不列入計算' : '比賽中止了'}
          </Text>
        ) : end.standings.length > 2 ? (
          <Text accessibilityRole="header" style={styles.verdict}>
            {allTied ? '大家平手！' : myRank === 1 ? '你是全場第一！' : `你拿下第 ${myRank ?? '—'} 名`}
          </Text>
        ) : null}
        {done && own && rival ? (
          <VersusReview
            mine={own}
            rival={rival}
            mineOutfit={outfit.data}
            rivalOutfit={
              settings.hideOthersEffects && opponent ? { ...opponent, victory_animation: undefined } : opponent
            }
            unit={duelText ? '局' : '分'}
            onOpenRival={ranked && (!receipt || receipt.rival) ? undefined : () => setProfileOf(rival.userId)}
          />
        ) : (
          <Standings rows={end.standings} meId={me?.userId} outfitOf={outfitOf} onOpen={setProfileOf} />
        )}
        {/* what a ranked player looks for first */}
        {receipt?.rival && (
          <View style={{ gap: 6 }}>
            {receipt.rated ? null : <Text style={styles.reason}>本場未計分</Text>}
            {frame?.itemId && (
              <Button
                compact
                kind="quiet"
                label={`查看對手頭框「${frame.name}」`}
                onPress={() => router.push({ pathname: '/shop', params: { item: frame.itemId, category: 'frame' } })}
              />
            )}
          </View>
        )}
        {done ? receiptWait : null}
        {ranked && done && receipt?.rating && (!receipt.rival || receipt.rated) ? (
          <RatingChange rating={receipt.rating} />
        ) : null}
        {done ? (
          <>
            <MatchHighlights records={moments} count={rules?.questionCount ?? 0} />
            <MatchRecap
              moments={moments}
              matchId={end.matchId}
              mine={own?.marks}
              theirs={rival?.marks}
              rivalName={rival?.nickname}
              picks={picks}
            />
          </>
        ) : null}
        {duelText?.reason ? <Text style={styles.reason}>{duelText.reason}</Text> : null}
        {earned}
        {done ? <TodayChest /> : null}
        {err && <Banner kind="error" text={err} />}
        <ResultActionDeck>
          {done ? (
            <OneMore
              text={
                ranked
                  ? receipt?.rating && (!receipt.rival || receipt.rated)
                    ? rankedReason(receipt.rating)
                    : null
                  : duelText
                    ? null
                    : closeLossReason(myTotal, Math.max(...end.standings.map((x) => x.total)), rules?.baseScore ?? 0)
              }
            />
          ) : null}
          {ranked ? <ResultAction primary label="再排一場" onPress={quickQueue} /> : roomAgain}
          <ResultActionRow>
            {done && myRank !== undefined && (
              <ShareScore
                facts={matchFacts({
                  tag: duelText ? '極限攻防' : ranked ? '排位競技' : '好友對戰',
                  ranked,
                  outcome: outcome ?? null,
                  rank: myRank,
                  players: end.standings.length,
                  marks: own?.marks,
                  theirs: rival ? { score: String(rival.total), marks: rival.marks } : undefined,
                  moment: duelText ? null : roundSummary(moments, rules?.questionCount ?? 0)?.highlight,
                  rating: receipt?.rating
                    ? {
                        after: receipt.rating.after.rating,
                        delta: receipt.rating.after.rating - receipt.rating.before.rating,
                        tier: rankName(receipt.rating.after.tier, receipt.rating.after.division),
                      }
                    : null,
                })}
                extra={
                  duelText
                    ? `極限攻防 · ${duelText.score}`
                    : (roundSummary(moments, rules?.questionCount ?? 0)?.highlight ??
                      (receipt?.rating
                        ? `排位積分 ${signed(receipt.rating.after.rating - receipt.rating.before.rating)}`
                        : `本場最高 ${Math.max(...end.standings.map((x) => x.total), 0)} 分`))
                }
                result={{
                  mode: ranked ? 'ranked' : 'friends',
                  score: myTotal,
                  players: end.standings.length,
                  rank: myRank,
                  tied: allTied,
                }}
              />
            )}
            <ResultAction label="回到大廳" onPress={() => router.dismissTo('/')} />
            <ResultAction label="回對戰" onPress={() => router.dismissTo('/battle')} />
          </ResultActionRow>
        </ResultActionDeck>
        {done ? null : <QuestionReport context={end.matchId ?? roomId} seen={seen} />}
        {playerSheet}
      </Screen>
    );
  }

  if (question) {
    const questionCount = rules?.questionCount ?? lobby?.settings?.questionCount ?? 10;
    const climaxTenths = rules ? climaxTenthsAt(rules.climax, questionCount, question.questionIndex) : 10;
    const index = question.questionIndex;
    const finalBonus = finalBonusAt(rules, index);
    const emphasis = finalBonus >= 1000 ? 20 : finalBonus > 0 ? 15 : climaxTenths; // visual only; never scoring
    const other = board.find((p) => p.userId !== me?.userId);
    const total = board.find((p) => p.userId === me?.userId)?.total ?? 0;
    const myRankNow = 1 + board.filter((p) => p.total > total).length;
    const focus = (
      <RoundBand
        index={index}
        count={questionCount}
        tenths={climaxTenths}
        next={climaxTenthsAt(rules?.climax ?? [], questionCount, index + 1)}
        baseScore={rules?.baseScore}
        fresh={turn?.question === index}
        finalBonus={finalBonus}
        nextFinalBonus={finalBonusAt(rules, index + 1)}
        closeRound={
          board.length === 2 &&
          index === questionCount - 1 &&
          Math.abs(total - (other?.total ?? 0)) < (rules?.baseScore ?? 0) + finalBonus
        }
        streak={streak}
        thresholds={rules?.comboThresholds}
        rank={myRankNow}
        total={total}
        players={board.length}
        answered={lockedIds.size}
        gap={total - (other?.total ?? 0)}
        round={reveal ? moments.get(index) : undefined}
        showCount={!settings.hideOthersEffects}
        notice={
          reveal
            ? undefined
            : syncingView
              ? '同步中…'
              : pendingAnswer
                ? '送出中…'
                : locked
                  ? board.length > 2 && !settings.hideOthersEffects
                    ? '已鎖定 · 第 ' + myRankNow + ' 名'
                    : '已鎖定，等待揭曉'
                  : undefined
        }
      />
    );
    const timer = <QuestionCountdown question={question} zones={locked ? [] : speedZones(rules, question.limitMs)} />;
    const theirReveal = board.length === 2 ? reveal?.results.find((x) => x.userId !== me?.userId) : undefined;
    return (
      <Screen
        scroll={false}
        bleed
        backdrop={stageBackdrop}
        edges={['bottom']}
        overlay={
          calling && callAt !== undefined ? (
            <FinaleCall
              title="最終題"
              note={roundBonusLabel(
                climaxTenthsAt(rules?.climax ?? [], questionCount, index + 1),
                finalBonusAt(rules, index + 1),
                rules?.baseScore,
              )}
            />
          ) : fromBehind ? (
            <FinaleFinish comeback title="逆轉勝！" delayMs={800} />
          ) : null
        }
      >
        {leaveDialog}
        <StageViewport
          fixed
          pageKey={question?.questionId}
          keyboardHud={
            reveal ? undefined : (
              <View style={{ paddingTop: insets.top }}>
                {timer}
                {focus}
              </View>
            )
          }
          hud={
            <View style={{ zIndex: 20 }}>
              <StageBand
                sceneBackground={!!battleBg}
                onClose={onClose}
                closeLabel="離開比賽"
                progress={
                  <MatchProgress
                    count={questionCount}
                    index={question.questionIndex}
                    climax={rules?.climax ?? []}
                    baseScore={rules?.baseScore}
                    finalBonus={rules?.finalBonusPoints}
                    marks={marks}
                  />
                }
                trailing={
                  <MatchEmotes
                    reveal={!!reveal}
                    questionIndex={question.questionIndex}
                    sendable={!!reveal && status === 'open'}
                    onSend={(emoteId) => sock.current?.send('EMOTE', { emoteId })}
                  />
                }
              >
                <View style={{ position: 'relative' }}>
                  <ScoreStrip
                    players={board}
                    outfit={outfit.data}
                    outfits={outfits}
                    meId={me?.userId}
                    answered={
                      settings.hideOthersEffects
                        ? new Set(lockedIds.has(me?.userId ?? '') ? [me!.userId] : [])
                        : lockedIds
                    }
                    revealed={!!reveal}
                    points={myReveal?.points}
                    burst={turn}
                    gains={{ mine: myReveal?.points ?? 0, theirs: theirReveal?.points ?? 0 }}
                    question={question.questionIndex}
                    tenths={emphasis}
                    arena={arenaHeight(viewportHeight - insets.top - insets.bottom)}
                    impact={
                      rankedLock && 'side' in rankedLock && rankedLock.side === 'rival' && settings.hideOthersEffects
                        ? null
                        : rankedLock
                    }
                    sticker={visibleSticker}
                  />
                </View>
              </StageBand>
              {/* the bar keeps its place after the reveal, so the page never jumps */}
              {reveal ? (
                <View style={styles.spentClock}>
                  {board.length > 2 ? (
                    <Text style={{ fontFamily: DISPLAY_FONT, color: '#FFE27A', textAlign: 'center', fontSize: 18 }}>
                      第 {myRankNow} 名　你 {total} 分　+{myReveal?.points ?? 0}
                    </Text>
                  ) : null}
                </View>
              ) : (
                timer
              )}
              {focus}
            </View>
          }
        >
          <QuestionView
            key={question.questionIndex}
            streak={streak}
            total={rules?.questionCount ?? lobby?.settings?.questionCount}
            voters={voters}
            question={question}
            locked={locked || !!pendingAnswer || status !== 'open' || syncingView}
            missed={myReveal?.missed}
            multiplier={emphasis}
            reveal={
              reveal
                ? ({
                    correctOptionId: reveal.correctOptionId,
                    officialAnswer: reveal.officialAnswer,
                    // explained after the match, in 復盤
                    explanation: '',
                    source: { text: '', url: null },
                  } satisfies Reveal)
                : null
            }
            graded={myReveal ? myReveal.correct : null}
            answerBurst={!!reveal && turn?.question === question.questionIndex}
            finale={lastRound}
            myOptionId={myOption}
            onAnswerOption={(optionId) => submitAnswer(question, { optionId })}
            onAnswerText={(text, pass) => submitAnswer(question, { text, pass })}
          />
        </StageViewport>
        {/* over the page, not in it: a connection notice must not push the answers off the screen */}
        {connection || err ? (
          <View style={styles.overNotice}>
            {connection}
            {err && <Banner kind="error" text={err} />}
          </View>
        ) : null}
      </Screen>
    );
  }

  // VS intro over the server's pre-match countdown (1v1 quiz and 極限攻防; not Category Survival)
  const introPlayers = lobby?.phase === 'COUNTDOWN' && lobby.players.length === 2 ? lobby.players : null;
  if (introPlayers && lobby?.settings?.mode !== 'CATEGORY_SURVIVAL') {
    const mine = introPlayers.find((p) => p.userId === me?.userId) ?? introPlayers[0]!;
    const rival = introPlayers.find((p) => p !== mine)!;
    return (
      <Screen scroll={false} bleed backdrop={stageBackdrop} edges={[]}>
        {connection ? <View style={styles.overNotice}>{connection}</View> : null}
        <MatchIntro
          me={{ userId: mine.userId, nickname: mine.nickname, outfit: outfit.data }}
          rival={{ userId: rival.userId, nickname: rival.nickname, outfit: outfits.get(rival.userId) }}
          mode={lobby?.settings?.mode === 'QUIZ_DUEL' ? 'TEXT_ENTRY' : lobby?.settings?.answerMode}
          startsAt={startsAt}
          caption={
            lobby?.settings?.mode === 'QUIZ_DUEL'
              ? '極限攻防'
              : `${ranked ? '排位競技' : '好友房'}　${modeLabels[lobby?.settings?.answerMode ?? 'MULTIPLE_CHOICE']}`
          }
        />
      </Screen>
    );
  }

  // a found rival who is still on the way: the queue page simply goes on until both are in, then the VS page starts
  if (ticket.queue && !err && status !== 'closed' && (!lobby || lobby.phase === 'WAITING'))
    return (
      <View style={{ flex: 1 }}>
        <QueueStage
          me={{ userId: me?.userId ?? '', nickname: me?.nickname ?? '你', outfit: outfit.data }}
          caption={ticket.queue.caption}
          mode={ticket.queue.mode}
          title="對手找到了！"
          note={status === 'reconnecting' ? '重新連線中…' : '正在進場…'}
          searching
        >
          <Button label="離開" kind="secondary" onPress={leave} />
        </QueueStage>
      </View>
    );

  // before the room's first state arrives: the loading scene instead of an empty page
  if (!lobby && !entry && !err && status !== 'closed')
    return (
      <View style={{ flex: 1 }}>
        <LoadingScene title="正在進入房間…" onCancel={leave} cancelLabel="離開" />
      </View>
    );

  const startBlock = lobby ? roomStartBlock(lobby.phase, lobby.players, lobby.hostId, entry?.status) : null;
  const footer = lobby ? (
    <>
      {lobby.kind === 'ROOM' && isHost && (
        <Button
          label={status !== 'open' ? '連線中…' : (startBlock ?? '開始比賽')}
          disabled={status !== 'open' || !!startBlock}
          onPress={() => {
            setErr(null);
            sock.current?.send('START', {});
          }}
          accessibilityHint="至少兩人，且其他人都已準備"
        />
      )}
      {lobby.kind === 'ROOM' && !isHost && (
        <Button
          label={myReady ? '取消準備' : '我準備好了'}
          kind={myReady ? 'secondary' : 'primary'}
          disabled={status !== 'open' || lobby.phase !== 'LOBBY'}
          onPress={() => {
            setErr(null);
            sock.current?.send('READY', { ready: !myReady });
          }}
        />
      )}
    </>
  ) : undefined;

  const set = lobby?.settings;
  const quizMode = set?.mode === undefined || set.mode === 'QUIZ' || set.mode === 'QUIZ_RACE';
  const topicNames = (set?.topicIds ?? [])
    .map((id) => topicCatalog.data?.topics.find((t) => t.topicId === id)?.name)
    .filter((x): x is string => !!x);
  const settingRows = !set
    ? []
    : [
        {
          label: '玩法',
          value:
            set.mode === 'CATEGORY_SURVIVAL'
              ? '逛三園'
              : set.mode === 'QUIZ_DUEL'
                ? '極限攻防'
                : modeLabels[set.answerMode ?? 'MULTIPLE_CHOICE'],
        },
        ...(quizMode && set.questionCount ? [{ label: '題數', value: `${set.questionCount} 題` }] : []),
        ...(quizMode && set.timeLimitMs ? [{ label: '每題', value: secondsText(set.timeLimitMs) }] : []),
        ...(set.survival ? [{ label: '每回合', value: `${set.survival.turnSeconds} 秒` }] : []),
        {
          label: '人數',
          value: `${lobby?.players.length ?? 0} / ${set.mode === 'QUIZ_DUEL' ? 2 : (set.maxPlayers ?? 2)}`,
        },
        ...(quizMode && set.speedEnabled !== undefined
          ? [{ label: '搶快加分', value: set.speedEnabled ? '有' : '沒有' }]
          : []),
        ...(quizMode && set.comboClimax !== undefined && set.answerMode === 'MULTIPLE_CHOICE'
          ? [{ label: '連對加分', value: set.comboClimax ? '開啟' : '關閉' }]
          : []),
        ...(quizMode && set.comboClimax !== undefined
          ? [
              {
                label: '尾題加分',
                value:
                  (set.finalBonusEnabled ?? set.comboClimax)
                    ? finale(publicScoring?.[set.answerMode ?? 'MULTIPLE_CHOICE'], set.questionCount) || '依房規'
                    : '關閉',
                wide: true,
              },
            ]
          : []),
        ...(topicNames.length ? [{ label: '出題範圍', value: topicNames.join('、'), wide: true }] : []),
      ];
  const canInvite = lobby?.kind === 'ROOM' && isHost && friendsOn && !!lobby.code;
  return (
    <Screen
      onClose={onClose}
      footer={footer}
      backdrop={battleBg ? <SceneBackdrop uri={battleBg} scrim={0.6} scrimColor={ink.deep} /> : undefined}
    >
      {connection}
      {err && <Banner kind="error" text={err} />}

      {lobby?.kind === 'ROOM' && (
        <View style={styles.sign}>
          <Text style={styles.signLabel}>房號</Text>
          <RoomCode code={lobby.code ?? ticket.code ?? '------'} />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {canInvite ? (
              <Button label="邀請好友" compact onPress={() => setInviting(true)} style={{ flex: 1 }} />
            ) : null}
            {ticket.code && ticket.inviteUrl ? (
              <Button
                label="傳房號"
                kind="secondary"
                compact
                onPress={() => void shareInvite(ticket.code!, ticket.inviteUrl!)}
                style={{ flex: 1 }}
              />
            ) : null}
          </View>
        </View>
      )}

      {lobby && (
        <View style={{ zIndex: 4 }}>
          <View style={styles.seatHead}>
            <Text accessibilityRole="header" style={styles.heading}>
              參賽玩家
            </Text>
            {['LOBBY', 'WAITING'].includes(lobby.phase) && (
              <MatchEmotes
                sendable={status === 'open'}
                onSend={(emoteId) => sock.current?.send('EMOTE', { emoteId })}
              />
            )}
          </View>
          {!ranked && lobby.phase === 'LOBBY' ? (
            <Text style={styles.reason}>
              已準備 {lobby.players.filter((p) => p.ready || p.userId === lobby.hostId).length} / {lobby.players.length}
              {isHost && lobby.players.some((p) => !p.ready && p.userId !== lobby.hostId)
                ? '　等待 ' +
                  lobby.players
                    .filter((p) => !p.ready && p.userId !== lobby.hostId)
                    .map((p) => p.nickname)
                    .join('、')
                : ''}
            </Text>
          ) : null}
          <SeatChart
            players={lobby.players}
            hostId={lobby.kind === 'ROOM' ? lobby.hostId : null}
            meId={me?.userId}
            mine={outfit.data}
            showReady={lobby.kind === 'ROOM'}
            outfits={outfits}
            sticker={visibleSticker}
            seats={ranked || set?.mode === 'QUIZ_DUEL' ? 2 : set?.maxPlayers}
            onOpenPlayer={setProfileOf}
            onInvite={canInvite ? () => setInviting(true) : undefined}
          />
        </View>
      )}

      {settingRows.length ? (
        <View style={{ gap: 6 }}>
          <View style={styles.settingHead}>
            <Text accessibilityRole="header" style={styles.heading}>
              比賽設定
            </Text>
            {lobby?.kind === 'ROOM' && isHost && lobby.phase === 'LOBBY' && set ? (
              <Button
                label="更改設定"
                kind="secondary"
                compact
                disabled={status !== 'open'}
                accessibilityHint="換玩法、主題、時間或人數，大家留在房間裡"
                onPress={() => {
                  useRoomEdit
                    .getState()
                    .set({ roomId: lobby.roomId, players: lobby.players.length, settings: set as RoomNow });
                  router.push({ pathname: '/room', params: { edit: lobby.roomId } });
                }}
              />
            ) : null}
          </View>
          <RoomSettings rows={settingRows} />
        </View>
      ) : null}
      {set?.mode === 'CATEGORY_SURVIVAL' && set.survival ? (
        <RuleLines lines={survivalLobbyLines(set.survival, csLobbyCategories)} />
      ) : null}

      {entry && (
        <View accessibilityLiveRegion="polite" style={styles.entry}>
          <Text style={styles.heading}>入場費</Text>
          <Body small>
            {entry.status === 'OPEN'
              ? '一個人付一次，全房就能開賽。'
              : entry.status === 'CLAIMING'
                ? '正在確認付款…'
                : `${lobby?.players.find((p) => p.userId === entry.payerId)?.nickname ?? '房內玩家'} 已經付好了`}
          </Body>
          {canQuote &&
            (quote ? (
              <>
                <Body small>用你的 {quote.cost} 點靈感付全房這一局？開賽前離房或取消會退還。</Body>
                <Button label={`付 ${quote.cost} 點靈感`} onPress={confirmEntry} />
                <Button label="先不要" kind="quiet" onPress={() => setQuote(null)} />
              </>
            ) : (
              <Button
                label={`我來付，${entry.cost} 點靈感`}
                kind="secondary"
                compact
                busy={quoting}
                onPress={() => void getQuote()}
              />
            ))}
        </View>
      )}
      {playerSheet}
      <InviteFriends
        visible={inviting}
        onClose={() => setInviting(false)}
        roomCode={lobby?.code ?? ''}
        inRoom={new Set(lobby?.players.map((p) => p.userId))}
        onShare={ticket.code && ticket.inviteUrl ? () => void shareInvite(ticket.code!, ticket.inviteUrl!) : undefined}
        onAddFriend={() => {
          setInviting(false);
          router.push('/friends?section=add');
        }}
      />
    </Screen>
  );
}

function Earned({ kind, value }: { kind: 'coins' | 'gems'; value: number }) {
  const styles = useStyles();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <ResourceIcon kind={kind} size={26} />
      <Text style={styles.earnedText}>+{value}</Text>
    </View>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    overNotice: { position: 'absolute', left: 12, right: 12, top: 96, zIndex: 30, gap: 6 },
    spentClock: { height: CLOCK_HEIGHT, backgroundColor: ink.deep, borderBottomWidth: 5, borderBottomColor: GOLD_LIP },
    verdict: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: font.display, textAlign: 'center' },
    reason: { fontFamily: DISPLAY_FONT, color: '#FFFFFF', fontSize: font.body, textAlign: 'center' },
    quip: { fontFamily: DISPLAY_FONT, color: '#FFFFFF', fontSize: font.lead, textAlign: 'center' },
    csCategory: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: font.title, textAlign: 'center' },
    record: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: font.lead, textAlign: 'center' },
    earned: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'center',
      alignItems: 'center',
      gap: 16,
      minHeight: 36,
    },
    earnedText: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: font.lead },
    sign: { gap: 10, paddingTop: 4, paddingRight: 0 },
    signLabel: { color: palette.inkSoft, fontFamily: DISPLAY_FONT, fontSize: font.body, textAlign: 'center' },
    seatHead: {
      minHeight: 46,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      zIndex: 4,
    },
    heading: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: font.lead + 1 },
    settingHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    entry: { gap: 8 },
  }),
);
