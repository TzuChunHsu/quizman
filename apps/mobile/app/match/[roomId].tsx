import { QuestionReport, useReportQuestions } from '../../src/components/QuestionReport';
import { roomStartBlock } from '../../src/lib/ws.logic';
import { showPrize } from '../../src/components/RewardChest';
/**
 * Lobby + live match over WebSocket. Everything shown comes from server envelopes; the client never computes scores.
 * Presentation (§05): chalkboard scoreboard with a one-time "answered" mark per opponent (no speed, answer or
 * correctness), fixed rules shown before the first question, final-question multiplier badge, emotes that the
 * player can mute per opponent.
 */
import { stageChrome as ink } from '../../src/lib/stage-chrome';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter, type NativeStackNavigationOptions } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import { Icon } from '../../src/components/icons';
import { ErrorView, LoadingView, PaperSheet, SectionTitle } from '../../src/components/campus';
import { VsBanner } from '../../src/components/game';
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
import {
  awardedSpeedBonus,
  duelTurn,
  speedZones,
  topSpeedBonus,
  type RevealedPlayer,
} from '../../src/lib/gameplay-feedback.logic';
import { useDisplay } from '../../src/state/display';
import { ResultAction, ResultActionDeck, ResultActionRow } from '../../src/components/ResultActions';
import { ShareScore } from '../../src/components/ShareScore';
import { StageViewport } from '../../src/components/StageViewport';
import { QuestionCountdown, QuestionView } from '../../src/components/QuestionView';
import { Certificate } from '../../src/components/results';
import { SurvivalStage } from '../../src/components/survival';
import { DuelStage, DuelTopicPicker } from '../../src/components/duel';
import {
  duelCue,
  duelEventLine,
  duelResultText,
  parseDuelLegs,
  parseDuelTopics,
  parseDuelUpdate,
  type DuelLegTopic,
  type DuelTopicPick,
  type DuelView,
} from '../../src/lib/duel.logic';
import { Banner, Body, Button, Screen } from '../../src/components/ui';
import { climaxTenthsAt, type MatchRulesView } from '../../src/lib/campus.logic';
import { shouldShowEmote } from '../../src/lib/emote.logic';
import { api, errorText, newKey, serverClock } from '../../src/lib/api';
import { useCosmeticEquipment, useOpponentOutfits } from '../../src/lib/cosmetics';
import type { PlayerLooks } from '../../src/lib/cosmetics.logic';
import { cue, resultMusic } from '../../src/lib/feedback';
import { rankTierLabel } from '../../src/lib/leaderboard.logic';
import { RankBadge } from '../../src/components/rank-badge';
import { rankProgressText, settlementHighlights } from '../../src/lib/experience';
import { useExperience } from '../../src/lib/experience-query';
import type { RankedSeasonView } from '../../src/lib/history.logic';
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
import type { AnswerMode, Me, PublicQuestion, Reveal, ServerEnvelope } from '../../src/lib/types';
import { MatchSocket } from '../../src/lib/ws';
import { useSocketWake } from '../../src/lib/ws-wake';
import { lockedUserIds, roomErrorText } from '../../src/lib/ws.logic';
import { shouldLeaveFriendRoom } from '../../src/lib/navigation-shell.logic';
import { useMatchTicket } from '../../src/state/match';
import { useMuted } from '../../src/state/muted';
import { useSession } from '../../src/state/session';
import {
  stageHeaderOptions,
  DISPLAY_FONT,
  font,
  lip,
  makeThemedStyles,
  radius,
  space,
  usePalette,
} from '../../src/theme';
import { SceneBackdrop } from '../../src/components/cosmetic-scenes';
import { ClimaxRibbon, MatchIntro, ResultBanner } from '../../src/components/battle-stage';
import { MotionSprite } from '../../src/components/MotionSprite';
import { LoadingScene } from '../../src/components/loading-scene';
import { STAGE_DEFAULT } from '../../src/lib/battle-art';
import { lockBeat, revealBeat } from '../../src/lib/arena-motion.logic';
import { resultOutcome } from '../../src/lib/battle-stage.logic';
import { sceneUri } from '../../src/lib/cosmetic-scenes.logic';
import { shareInvite } from '../room';

type Receipt = {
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
  const palette = usePalette();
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
  const [rules, setRules] = useState<MatchRulesView | null>(null);
  const [question, setQuestion] = useState<PublicQuestion | null>(null);
  const seen = useReportQuestions(roomId, question);
  const chestShown = useRef(false);
  const [locked, setLocked] = useState(false);
  const [rankedLock, setRankedLock] = useState<ReturnType<typeof lockBeat>>(null);
  const [lockedIds, setLockedIds] = useState<ReadonlySet<string>>(new Set());
  const [myOption, setMyOption] = useState<string | null>(null);
  const [reveal, setReveal] = useState<RevealMsg | null>(null);
  const [end, setEnd] = useState<{
    matchId?: string;
    status: string;
    standings: { userId: string; nickname: string; total: number; rank: number }[];
  } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // Category Survival (逛三園): the server's public view, my last judge refusal, a short event ticker, the result
  const [cs, setCs] = useState<CsView | null>(null);
  const [csNotice, setCsNotice] = useState<string | null>(null);
  const [csTicker, setCsTicker] = useState<string[]>([]);
  const [csEnd, setCsEnd] = useState<{ status: string; standings: CsStanding[] } | null>(null);
  // 極限攻防 (Quiz Duel): the server's public duel view, both players' questions, a short ticker, the final view
  const [duel, setDuel] = useState<DuelView | null>(null);
  const [duelQuestions, setDuelQuestions] = useState<Record<string, PublicQuestion>>({});
  const [duelTicker, setDuelTicker] = useState<string[]>([]);
  const [duelEnd, setDuelEnd] = useState<DuelView | null>(null);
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
  const [totals, setTotals] = useState<ReadonlyMap<string, number>>(new Map());
  const [streak, setStreak] = useState(0);
  const [turn, setTurn] = useState<{ question: number; overtook: boolean; brokeStreak: boolean } | null>(null);
  const [survivalRecord, setSurvivalRecord] = useState(false);
  const [rematching, setRematching] = useState(false);
  const [rankPromoted, setRankPromoted] = useState<string | null>(null);
  const [settle, setSettle] = useState<{ delta: number; lines: string[]; progress: string } | null>(null);
  const rankedProgressOn = useExperience().rankedProgress;
  const endPlayed = useRef(false);
  const initialRatings = useRef(me?.ratings);
  const rulesRef = useRef<MatchRulesView | null>(null);
  const played = useRef({
    index: -1,
    revealed: -1,
    locked: new Set<string>(),
    streaks: new Map<string, number>(),
    lastThree: false,
    ownBeat: -1,
  });
  const feverThreshold = useDisplay((s) => s.display.presentation.feverTiers[0]);
  const modeLabels = useDisplay((s) => s.display.ui.answerModeLabels);

  const sock = useRef<MatchSocket | null>(null);
  useSocketWake(sock);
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
      duelRev = u.view.rev;
      setDuel(u.view);
      setDuelQuestions((q) => (fresh ? u.questions : { ...q, ...u.questions }));
      const l = live.current;
      const meId = l.me?.userId;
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
      if (result.mode === 'QUIZ_DUEL') {
        const final = parseDuelUpdate(result);
        if (final) {
          setDuel(final.view);
          setDuelEnd(final.view);
        }
      }
      if (result.mode === 'CATEGORY_SURVIVAL') {
        resultMusic(true);
        setCsEnd({ status, standings: parseStandings(result.standings) });
      } else if (Array.isArray(result.standings)) {
        setEnd({
          status,
          matchId: typeof result.matchId === 'string' ? result.matchId : undefined,
          standings: result.standings,
        });
      }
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
              myAnswer: { locked: boolean } | null;
              reveal: RevealMsg | null;
              lockedUserIds?: string[];
              survival?: unknown;
              duel?: unknown;
              duelTopics?: unknown;
              duelLegs?: unknown;
              result?: Record<string, unknown>;
              questionCount?: number;
              rules?: MatchRulesView;
            };
            setLobby(snap);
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
            setTotals(new Map(snap.players.map((player) => [player.userId, player.total])));
            if (snap.reveal) {
              prev.revealed = snap.reveal.questionIndex;
              prev.streaks = new Map(snap.reveal.results.map((player) => [player.userId, player.streak]));
              setStreak(prev.streaks.get(live.current.me?.userId ?? '') ?? 0);
            }
            setMyOption(snap.reveal?.results.find((x) => x.userId === live.current.me?.userId)?.optionId ?? null);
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
            cue('start');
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
            const r = rulesRef.current;
            const climax = r && climaxTenthsAt(r.climax, r.questionCount, next.questionIndex) > 10;
            if (previous.index !== next.questionIndex) cue(climax ? 'final_question' : 'question');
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
            if (theirLock && ticket.kind === 'RANKED' && typeof p.questionIndex === 'number') {
              const effect = lockBeat(p.questionIndex, state.index, false, !!live.current.settings.hideOthersEffects);
              if (effect) setRankedLock(effect);
            }
            break;
          }
          case 'ANSWER_ACK': {
            setLocked(true);
            const state = played.current;
            if (
              ticket.kind === 'RANKED' &&
              p.locked === true &&
              typeof p.questionIndex === 'number' &&
              p.questionIndex !== state.ownBeat
            ) {
              const effect = lockBeat(p.questionIndex, state.index, true, false);
              if (effect) {
                state.ownBeat = p.questionIndex;
                setRankedLock(effect);
              }
            }
            break;
          }
          case 'DEADLINE_REVISION':
            setQuestion((q) => (q ? { ...q, deadlineAt: p.deadlineAt as number } : q));
            break;
          case 'REVEAL': {
            const r = p as unknown as RevealMsg;
            const state = played.current;
            if (r.questionIndex !== state.index || state.revealed >= r.questionIndex) break;
            state.revealed = r.questionIndex;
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
            cue(mine.correct ? (topSpeedBonus(mine, rulesRef.current) ? 'fast_correct' : 'correct') : 'wrong');
            if (beat.overtook) cue('opponent_overtaken');
            if (beat.brokeStreak && !prefs.hideOthersEffects) cue('streak_breaker');
            if (!mine.correct && prior >= feverThreshold) cue('fever_end');
            else if (mine.streak >= feverThreshold && prior < feverThreshold) cue('fever');
            if (mine.streak === 2) cue('combo_start');
            break;
          }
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

  // Release the reservation on hardware back as well as the explicit leave action; the socket may already be gone.
  const closeMatch = useCallback(() => {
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
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        backFromMatch();
        return true;
      });
      return () => sub.remove();
    }, [backFromMatch]),
  );
  const backOptions: NativeStackNavigationOptions = {
    headerBackVisible: false,
    headerLeft: ({ tintColor }) => (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="返回"
        onPress={backFromMatch}
        style={{ minWidth: 44, minHeight: 44, justifyContent: 'center' }}
      >
        <View style={{ alignSelf: 'flex-start', transform: [{ rotate: '180deg' }] }}>
          <Icon name="chevron" size={24} color={typeof tintColor === 'string' ? tintColor : palette.navy} />
        </View>
      </Pressable>
    ),
  };

  const isHost = lobby?.hostId === me?.userId;
  const board = useMemo(
    () => (lobby?.players ?? []).map((p) => ({ ...p, total: totals.get(p.userId) ?? p.total })),
    [lobby, totals],
  );
  const voters = useMemo(() => {
    const groups = new Map<string, { userId: string; nickname: string; color: string }[]>();
    for (const result of reveal?.results ?? []) {
      if (!result.optionId) continue;
      const player = board.find((p) => p.userId === result.userId);
      if (!player) continue;
      const group = groups.get(result.optionId) ?? [];
      group.push({
        userId: player.userId,
        nickname: player.nickname,
        color: player.userId === me?.userId ? '#285486' : '#923644',
      });
      groups.set(result.optionId, group);
    }
    return groups;
  }, [board, me?.userId, reveal]);
  const myRank = end?.standings.find((s) => s.userId === me?.userId)?.rank;
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  useEffect(() => {
    const uid = me?.userId;
    if (!uid || end?.status !== 'COMPLETED' || chestShown.current) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function read(attempt: number) {
      let paid: Receipt | null = null;
      try {
        if (end?.matchId)
          paid = (
            await api<{ receipt: typeof receipt }>(`/v1/me/matches/${end.matchId}/rewards`, { signal: abort.signal })
          ).receipt;
      } catch {
        /* Settlement may still be processing. Never infer a payout from rank. */
      }
      if (abort.signal.aborted || useSession.getState().me?.userId !== uid || chestShown.current) return;
      if (!paid && end?.matchId && attempt < 4) {
        timer = setTimeout(() => void read(attempt + 1), 350 * 2 ** attempt);
        return;
      }
      chestShown.current = true;
      const bonus = paid?.bonus;
      if (paid && bonus) paid = { ...paid, coins: paid.coins + bonus.coins };
      setReceipt(paid);
      if (paid) void qc.invalidateQueries({ queryKey: ['me'] });
      const lines = paid
        ? [
            paid.coins ? `柯基幣 ×${paid.coins}` : '',
            paid.xp ? `經驗值 +${paid.xp}` : '',
            bonus?.gems ? '汪鑽 ×' + bonus.gems : '',
            bonus?.first ? '每日首勝' : '',
            bonus?.both ? '同時開啟循環寶箱' : '',
            bonus ? '\n勳章 +' + bonus.medals + ' · 距下個寶箱還差 ' + bonus.remaining + ' 枚' : '',
          ]
            .filter(Boolean)
            .join('　') || '本場沒有新增獎勵'
        : '尚未取得結算，請稍後查看戰績。';
      showPrize(
        (myRank ? `本場第 ${myRank} 名\n` : '') + lines,
        { coins: paid?.coins, gems: bonus?.gems, tier: bonus?.chest === 'repeat' ? undefined : bonus?.chest },
        bonus?.chest
          ? { bronze: '銅牌', silver: '銀牌', gold: '黃金', repeat: '循環' }[bonus.chest] + '寶箱 · 本場總收益'
          : '對局結算',
      );
    }
    void read(0);
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [end, me?.userId, myRank, qc]);
  const myTotal = end?.standings.find((s) => s.userId === me?.userId)?.total ?? 0;
  const ranked = lobby?.kind === 'RANKED';
  const allTied = !!end && end.standings.length > 1 && end.standings.every((s) => s.rank === 1);
  useEffect(() => {
    if (end?.status === 'COMPLETED' && myRank !== undefined && !endPlayed.current) {
      endPlayed.current = true;
      resultMusic(true);
      cue(allTied ? 'draw' : myRank === 1 ? 'victory' : 'defeat');
    }
  }, [end?.status, myRank, allTied]);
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

  // Settlement may arrive after MATCH_END. Confirm promotion using the server's updated rating, not the score.
  useEffect(() => {
    if (!ranked || end?.status !== 'COMPLETED' || myRank === undefined) return;
    const mode = question?.answerMode ?? lobby?.settings?.answerMode;
    const before = initialRatings.current?.find((x) => x.answerMode === mode);
    if (!before) return;
    let open = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    const read = async () => {
      const profile = await api<Me>('/v1/me', { retries: 0 }).catch(() => null);
      if (!open) return;
      const rating = profile?.ratings.find((x) => x.answerMode === mode);
      if (profile && rating && rating.games > before.games) {
        qc.setQueryData(['me'], profile);
        useSession.getState().setMe(profile);
        if (myRank === 1 && !allTied && rating.tier !== before.tier && rating.rating > before.rating) {
          setRankPromoted(rating.tier);
          cue('rank_up');
        }
        // V7 §15: settlement highlights from the server's own season view; the client computes no rating.
        if (rankedProgressOn) {
          const view = await api<{ seasons: RankedSeasonView[] }>('/v1/me/ranked', { retries: 0 }).catch(() => null);
          const season = view?.seasons.find((x) => x.current && x.answerMode === mode);
          if (open && season)
            setSettle({
              delta: rating.rating - before.rating,
              lines: settlementHighlights(
                { tier: before.tier, nextTier: null, pointsToNext: null, progressPct: 0 },
                season.progress ?? null,
                season.currentWinStreak,
              ),
              progress: rankProgressText(season.progress),
            });
        }
      } else if (++attempt < 4) timer = setTimeout(() => void read(), 900 * attempt);
    };
    timer = setTimeout(() => void read(), 400);
    return () => {
      open = false;
      clearTimeout(timer);
    };
  }, [allTied, end?.status, lobby?.settings?.answerMode, myRank, qc, question?.answerMode, ranked, rankedProgressOn]);

  async function rematch() {
    if (rematching) return;
    const config = lobby?.settings;
    if (!isHost || !config) {
      router.replace('/room');
      return;
    }
    setRematching(true);
    setErr(null);
    try {
      const body =
        config.mode === 'CATEGORY_SURVIVAL' && config.survival
          ? { mode: config.mode, maxPlayers: config.maxPlayers, ...config.survival }
          : config.mode === 'QUIZ_DUEL'
            ? { mode: config.mode, topicIds: config.topicIds }
            : {
                answerMode: config.answerMode,
                topicIds: config.topicIds,
                difficulty: config.difficulty,
                questionCount: config.questionCount,
                timeLimitMs: config.timeLimitMs,
                maxPlayers: config.maxPlayers,
                comboClimax: config.comboClimax,
                speedEnabled: config.speedEnabled,
                pressureTrial: config.pressureTrial,
              };
      const room = await api<{ roomId: string; code: string; inviteUrl: string; ws: { url: string; ticket: string } }>(
        '/v1/rooms',
        { method: 'POST', body },
      );
      sock.current?.close();
      setTicket({
        kind: 'ROOM',
        roomId: room.roomId,
        url: room.ws.url,
        ticket: room.ws.ticket,
        code: room.code,
        inviteUrl: room.inviteUrl,
      });
      router.replace(`/match/${room.roomId}`);
      void shareInvite(room.code, room.inviteUrl).catch(() => undefined);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setRematching(false);
    }
  }
  const friendAgain = (
    <ResultAction
      primary
      label={isHost ? '邀原班人馬再戰' : '加入好友再戰'}
      busy={rematching}
      onPress={() => void rematch()}
    />
  );
  const quickQueue = () =>
    router.replace({
      pathname: '/ranked',
      params: { mode: question?.answerMode ?? lobby?.settings?.answerMode, requeue: '1' },
    });

  // Keep the broadcast header consistent across phases, including the result view.
  const stageHeader = { ...backOptions, ...stageHeaderOptions };
  const stageBackdrop = <SceneBackdrop uri={battleBg ?? STAGE_DEFAULT} scrim={0.42} scrimColor={ink.shell} />;

  if (!ticket)
    return (
      <Screen>
        <Stack.Screen options={stageHeader} />
        <ErrorView text="連線資訊已過期，請從對戰頁重新加入。" onRetry={() => router.dismissTo('/battle')} />
      </Screen>
    );

  const myReady = !!lobby?.players.find((p) => p.userId === me?.userId)?.ready;
  const myReveal = reveal?.results.find((r) => r.userId === me?.userId);

  const connection =
    status === 'closed' && !end && !csEnd ? (
      <Banner kind="error" text="連線已結束，無法回到這一局。" action={{ label: '回首頁', onPress: leave }} />
    ) : status !== 'open' && status !== 'closed' ? (
      <Banner
        kind="warn"
        text={status === 'reconnecting' ? '重新連線中…連線恢復後會同步伺服器上的作答狀態。' : '連線中…'}
      />
    ) : null;

  const nickname = (id: string) => lobby?.players.find((x) => x.userId === id)?.nickname ?? '玩家';
  const csCategories = csCatalog.data?.categories ?? [];
  const csLobbyCategories = csCategories;

  if (csEnd) {
    const mine = csEnd.standings.find((s) => s.userId === me?.userId);
    const done = csEnd.status === 'COMPLETED';
    return (
      <Screen>
        <Stack.Screen options={{ title: '逛三園結果', ...stageHeader }} />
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
          note={
            survivalRecord
              ? '打破這台裝置的個人紀錄！'
              : done
                ? settledText(cs?.settledReason ?? null) || undefined
                : undefined
          }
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
          {err && <Banner kind="error" text={err} />}
          {friendAgain}
          <Button label="回對戰頁" kind="secondary" icon="buzzer" onPress={() => router.dismissTo('/battle')} />
          <Button label="回首頁" kind="secondary" icon="home" onPress={() => router.dismissTo('/')} />
        </Certificate>
      </Screen>
    );
  }

  if (cs && cs.phase !== 'LOBBY')
    return (
      <Screen footer={<Button label="離開房間" kind="quiet" onPress={leave} />}>
        <Stack.Screen options={{ title: '逛三園', ...stageHeader }} />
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
          onVote={(voteId, choice) => sock.current?.send('CS_VOTE', buildCsVotePayload(voteId, choice))}
          onChallenge={(pendingId, action) =>
            sock.current?.send('CS_CHALLENGE', buildCsChallengePayload(pendingId, action))
          }
        />
      </Screen>
    );

  if (duelTopics && !duel && !end)
    return (
      <Screen footer={<Button label="離開對戰" kind="quiet" onPress={leave} />}>
        <Stack.Screen options={{ title: '極限攻防', ...stageHeader }} />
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
        backdrop={stageBackdrop}
        footer={<Button label="離開對戰" kind="secondary" compact onPress={leave} />}
      >
        <Stack.Screen options={{ title: '極限攻防', ...stageHeader }} />
        {connection}
        {err && <Banner kind="error" text={err} />}
        <DuelStage
          view={duel}
          questions={duelQuestions}
          meId={me?.userId}
          nameOf={nickname}
          ticker={duelTicker}
          notice={null}
          legs={duelLegs}
          onAnswer={(rev, answerText) => sock.current?.send('DUEL_ANSWER', { rev, answerText })}
          onSkip={(rev) => sock.current?.send('DUEL_SKIP', { rev })}
        />
      </Screen>
    );

  const duelText = duelEnd ? duelResultText(duelEnd, me?.userId) : null;

  if (end)
    return (
      <Screen>
        <Stack.Screen
          options={{ title: duelText ? '極限攻防結果' : ranked ? '排位回顧' : '對局回顧', ...stageHeader }}
        />
        {end.standings.length === 2 && resultOutcome(end.status === 'COMPLETED', allTied, myRank) ? (
          <ResultBanner outcome={resultOutcome(end.status === 'COMPLETED', allTied, myRank)!} />
        ) : null}
        <Certificate
          heading={
            end.status === 'COMPLETED'
              ? duelText
                ? `極限攻防　${duelText.score}`
                : ranked
                  ? '排位對局回顧'
                  : '好友對局回顧'
              : end.status === 'NO_CONTEST'
                ? '本場不計'
                : '比賽中止'
          }
          stamp={
            end.status !== 'COMPLETED' ? '不計' : allTied ? '和局' : myRank !== undefined ? `第 ${myRank} 名` : '完賽'
          }
          big={String(myTotal)}
          unit={duelText ? '局' : '分'}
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
          rewards={[
            ...(receipt?.coins ? [{ label: '柯基幣', value: '+' + receipt.coins, resource: 'coins' as const }] : []),
            ...(receipt?.bonus?.gems
              ? [{ label: '汪鑽', value: '+' + receipt.bonus.gems, resource: 'gems' as const }]
              : []),
            ...(receipt?.xp ? [{ label: '經驗值', value: '+' + receipt.xp + ' XP' }] : []),
          ]}
          emptyRewards={ranked ? '排位積分由伺服器結算，回到對戰頁可看最新積分。' : '好友房不計排位積分，純比實力。'}
          note={duelText ? (duelText.reason ?? undefined) : allTied ? '同分為和局，不以毫秒分勝負。' : undefined}
        >
          <Standings rows={end.standings} meId={me?.userId} {...(duelText ? { unit: '局' } : {})} />
          {err && <Banner kind="error" text={err} />}
          {rankPromoted && <RankBadge tier={rankPromoted} size={112} style={{ alignSelf: 'center' }} />}
          {rankPromoted && <Banner kind="success" text={`升段了！${rankTierLabel(rankPromoted) ?? ''}`} />}
          {settle && (
            <View style={{ gap: 2 }} accessible accessibilityLabel="排位結算">
              <Text style={{ textAlign: 'center', fontWeight: '800', color: palette.ink }}>
                {`積分 ${settle.delta >= 0 ? '+' : ''}${settle.delta}`}
              </Text>
              {settle.lines.map((l) => (
                <Text key={l} style={{ textAlign: 'center', color: palette.ink }}>
                  {l}
                </Text>
              ))}
              {settle.progress ? (
                <Text style={{ textAlign: 'center', color: palette.ink }}>{settle.progress}</Text>
              ) : null}
            </View>
          )}
          <ResultActionDeck>
            {ranked ? <ResultAction primary label="再排一場" onPress={quickQueue} /> : friendAgain}
            <ResultActionRow>
              {end.status === 'COMPLETED' && myRank !== undefined && (
                <ShareScore
                  extra={
                    duelText
                      ? `極限攻防 · ${duelText.score}`
                      : settle
                        ? `排位積分 ${settle.delta >= 0 ? '+' : ''}${settle.delta}`
                        : `本場最高 ${Math.max(...end.standings.map((s) => s.total), 0)} 分`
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
              <ResultAction label="回對戰" onPress={() => router.dismissTo('/battle')} />
              <ResultAction label="回首頁" onPress={() => router.dismissTo('/')} />
            </ResultActionRow>
            <QuestionReport context={end.matchId ?? roomId} seen={seen} />
          </ResultActionDeck>
        </Certificate>
      </Screen>
    );

  if (question) {
    const questionCount = rules?.questionCount ?? lobby?.settings?.questionCount ?? 10;
    const climaxTenths = rules ? climaxTenthsAt(rules.climax, questionCount, question.questionIndex) : 10;
    return (
      <Screen scroll={false} compactStage backdrop={stageBackdrop}>
        <Stack.Screen options={{ title: ranked ? '排位對戰' : '好友房', ...stageHeader }} />
        <StageViewport
          pageKey={question?.questionId}
          hud={
            !reveal ? (
              <QuestionCountdown
                question={question}
                total={questionCount}
                zones={speedZones(rules, question.limitMs)}
              />
            ) : undefined
          }
        >
          {connection}
          {err && <Banner kind="error" text={err} />}
          <View style={{ gap: 6 }}>
            <ScoreStrip
              players={board}
              outfit={outfit.data}
              outfits={outfits}
              meId={me?.userId}
              answered={
                settings.hideOthersEffects ? new Set(lockedIds.has(me?.userId ?? '') ? [me!.userId] : []) : lockedIds
              }
              revealed={!!reveal}
              points={myReveal?.points}
              burst={turn}
              rankedMotion={ranked}
              impact={
                ranked
                  ? reveal
                    ? revealBeat(question.questionIndex, turn, myReveal?.correct)
                    : rankedLock && 'side' in rankedLock && rankedLock.side === 'rival' && settings.hideOthersEffects
                      ? null
                      : rankedLock
                  : null
              }
              sticker={visibleSticker}
            />
            <View style={styles.progressRow}>
              <MatchProgress count={questionCount} index={question.questionIndex} climax={rules?.climax ?? []} />
              <MatchEmotes
                reveal={!!reveal}
                questionIndex={question.questionIndex}
                sendable={!!reveal && status === 'open'}
                onSend={(emoteId) => sock.current?.send('EMOTE', { emoteId })}
              />
            </View>
            <ClimaxRibbon tenths={climaxTenths} />
          </View>
          <QuestionView
            key={question.questionIndex}
            timerPinned
            streak={streak}
            total={rules?.questionCount ?? lobby?.settings?.questionCount}
            stageHeight={216}
            speedZones={speedZones(rules, question.limitMs)}
            fastBonus={awardedSpeedBonus(myReveal, rules)}
            voters={voters}
            answerCorrect={myReveal?.correct}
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
        </StageViewport>
      </Screen>
    );
  }

  // VS intro over the server's pre-match countdown (1v1 quiz and 極限攻防; not Category Survival)
  const introPlayers = lobby?.phase === 'COUNTDOWN' && lobby.players.length === 2 ? lobby.players : null;
  if (introPlayers && lobby?.settings?.mode !== 'CATEGORY_SURVIVAL') {
    const mine = introPlayers.find((p) => p.userId === me?.userId) ?? introPlayers[0]!;
    const rival = introPlayers.find((p) => p !== mine)!;
    return (
      <Screen scroll={false} backdrop={stageBackdrop}>
        <Stack.Screen options={{ title: ranked ? '排位對戰' : '好友房', ...stageHeader }} />
        {connection}
        <MatchIntro
          arrivalAt={ranked ? ticket.matchedAt : undefined}
          me={{ nickname: mine.nickname, outfit: outfit.data }}
          rival={{ nickname: rival.nickname, outfit: outfits.get(rival.userId) }}
          caption={
            lobby?.settings?.mode === 'QUIZ_DUEL'
              ? '極限攻防'
              : `${ranked ? '排位賽' : '好友房'}・${modeLabels[lobby?.settings?.answerMode ?? 'MULTIPLE_CHOICE']}`
          }
        />
      </Screen>
    );
  }

  // before the room's first state arrives: the loading scene instead of an empty page
  if (!lobby && !entry && !err && status !== 'closed')
    return (
      <View style={{ flex: 1 }}>
        <Stack.Screen options={{ title: ranked ? '排位對戰' : '好友房', ...stageHeader }} />
        <LoadingScene
          title={ranked ? '對手找到了，正在進場…' : '正在進入房間…'}
          onCancel={leave}
          cancelLabel="離開"
          art={
            ranked && ticket.matchedAt !== undefined ? (
              <MotionSprite kind="queue" size={88} play startAt={ticket.matchedAt} />
            ) : undefined
          }
        />
      </View>
    );

  const startBlock = lobby ? roomStartBlock(lobby.phase, lobby.players, lobby.hostId, entry?.status) : null;
  const footer = lobby ? (
    <>
      {lobby.kind === 'ROOM' && isHost && (
        <Button
          label={status !== 'open' ? '連線中…' : (startBlock ?? '開始比賽')}
          disabled={status !== 'open' || !!startBlock}
          icon="buzzer"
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
          icon={myReady ? 'close' : 'check'}
          disabled={status !== 'open' || lobby.phase !== 'LOBBY'}
          onPress={() => {
            setErr(null);
            sock.current?.send('READY', { ready: !myReady });
          }}
        />
      )}
      <Button label={ranked ? '離開配對' : '離開房間'} kind="quiet" onPress={leave} />
    </>
  ) : undefined;

  return (
    <Screen footer={footer} backdrop={<SceneBackdrop uri={battleBg} scrim={0.8} scrimColor={ink.shell} />}>
      <Stack.Screen options={{ title: ranked ? '排位對戰' : '好友房', ...stageHeader }} />
      {connection}
      {err && <Banner kind="error" text={err} />}

      {entry && (
        <View accessibilityLiveRegion="polite">
          <SectionTitle>全房入場費</SectionTitle>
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
              <Button label={`查看並支付 ${entry.cost} 點靈感`} busy={quoting} onPress={() => void getQuote()} />
            ))}
        </View>
      )}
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
      {lobby && (
        <>
          <View style={{ paddingRight: 44, minHeight: 37, zIndex: 4 }}>
            <SectionTitle right={<Text style={styles.count}>{lobby.players.length} 人</Text>}>座位表</SectionTitle>
            {['LOBBY', 'WAITING'].includes(lobby.phase) && (
              <MatchEmotes
                sendable={status === 'open'}
                onSend={(emoteId) => sock.current?.send('EMOTE', { emoteId })}
              />
            )}
          </View>
          <SeatChart
            players={lobby.players}
            hostId={lobby.hostId}
            meId={me?.userId}
            muted={muted}
            onToggleMute={toggleMute}
            showReady={lobby.kind === 'ROOM'}
            outfits={outfits}
            sticker={visibleSticker}
          />
          {lobby.kind === 'ROOM' && (
            <Body muted small>
              {isHost ? '確認全員準備好後，由你開始比賽。' : '按下準備，等房主開始。'}
              右邊的按鈕可以靜音某位玩家的表情，只影響你的畫面。
            </Body>
          )}
        </>
      )}
    </Screen>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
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
    progressRow: { paddingRight: 44, minHeight: 36, justifyContent: 'center', zIndex: 9 },
  }),
);
