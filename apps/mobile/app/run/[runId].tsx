import { TodayChest } from '../../src/components/today-chest';
import { CutPanel } from '../../src/components/block';
import { RunRecap } from '../../src/components/match-recap';
import { showPrize } from '../../src/components/RewardChest';
import { GOLD_LIP, stageChrome as ink } from '../../src/lib/stage-chrome';
import { rewardUnit } from '../../src/lib/rewarded';
/**
 * Solo run: NEXT_READY → open → answer (server judges) → reveal → … → revive offer / report card.
 * Revision numbers guard every transition; answers carry a requestId so a retry never double-submits.
 * Campus presentation (§19.5): 開考 stamp, red-pen marks, report card with an objective stamp, sticker rewards and a
 * "play again" button that shows the real cost and remaining balance and charges only on that explicit tap.
 */
import { Celebration } from '../../src/components/celebration';
import { useQueryClient } from '@tanstack/react-query';
import { STAGE_DEFAULT } from '../../src/lib/battle-art';
import { Dialog } from '../../src/components/game';
import { AnimatedNumber, GOLD, Pop } from '../../src/components/play-feedback';
import { usePreventRemove, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Image } from 'expo-image';
import { Keyboard, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ErrorView, ChargeProgress, LivesBar, CorgiArt } from '../../src/components/campus';
import { ExamStartOverlay } from '../../src/components/exam-start';
import { ResourceIcon } from '../../src/components/icons';
import { FullScreenLoading } from '../../src/components/loading';
import { AdRewardButton } from '../../src/components/liveops';
import { soloReason } from '../../src/lib/one-more.logic';
import { OneMore, ResultAction, ResultActionDeck, ResultActionRow } from '../../src/components/ResultActions';
import { SCORE_ARRIVES_MS, ScoreBurst } from '../../src/components/score-burst';
import { ShareScore } from '../../src/components/ShareScore';
import { FinaleCall, FinaleFinish, FinaleLights } from '../../src/components/finale';
import { soloFinish } from '../../src/lib/finale.logic';
import { soloFacts } from '../../src/lib/stage.logic';
import { MatchProgress } from '../../src/components/match';
import { QuestionView, useRemainingBeat } from '../../src/components/QuestionView';
import { CLOCK_HEIGHT, QuestionCountdown, StageBand } from '../../src/components/stage-hud';
import { Certificate, type ResultReward } from '../../src/components/results';
import { Banner, TransientNotice, Button, Screen } from '../../src/components/ui';
import { ApiError, api, errorText, newKey, serverClock } from '../../src/lib/api';
import { rematchLabel, resultStamp } from '../../src/lib/campus.logic';
import { battleMusic, cue, resultMusic, warmCues } from '../../src/lib/feedback';
import { eventText } from '../../src/lib/remote-config.logic';
import { clearPendingRevive, startVerifiedAd, useLiveOps, usePendingAd } from '../../src/lib/liveops';
import { adButton, canPlayAd, nextPlaysTier, placement } from '../../src/lib/liveops.logic';
import { rematchActions, type Preview } from '../../src/lib/rematch.logic';
import { createRun, entryQuote } from '../../src/lib/solo';
import type { Me, PublicQuestion, Reveal, RunDto } from '../../src/lib/types';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import { StageViewport } from '../../src/components/StageViewport';
import {
  canRefundUnopenedTopic,
  finishAfterReconcile,
  keepFinalReveal,
  shouldConfirmTopicExit,
} from '../../src/lib/play-stage.logic';
import { harderTier, starTargets } from '../../src/lib/gameplay-feedback.logic';
import { DIFF_LABEL } from '../../src/lib/topics.logic';
import { DISPLAY_FONT, font, makeThemedStyles, radius, space, usePalette } from '../../src/theme';
import { SceneBackdrop, useEquippedScene } from '../../src/components/cosmetic-scenes';

interface AnswerResult {
  correct: boolean;
  reveal: Reveal;
  run: RunDto;
  events: { type: string; [k: string]: unknown }[];
  settlement: Settlement | null;
}

const chestArt = [
  {
    closed: require('../../assets/stage/chest-bronze-closed.webp'),
    open: require('../../assets/stage/chest-bronze-open.webp'),
  },
  {
    closed: require('../../assets/stage/chest-silver-closed.webp'),
    open: require('../../assets/stage/chest-silver-open.webp'),
  },
  {
    closed: require('../../assets/stage/chest-gold-closed.webp'),
    open: require('../../assets/stage/chest-gold-open.webp'),
  },
] as const;

interface Settlement {
  items?: string[];
  chestTier?: number;
  classicCoins?: number;
  /** 經典十題: what the coins are for */
  tenPay?: { answers: number; speed: number; accuracy: number };
  duplicateCoins?: number;
  repeatCoins?: number;
  secondCoins?: number;
  firstClearCoins?: number;
  firstThreeStarCoins?: number;
  xp?: number;
  /** award ids this run unlocked (server-side stats projection) */
  awardsUnlocked?: string[];
  /** operations-ready §3: daily or weekly missions this run completed */
  missionsCompleted?: number;
  personalBest?: boolean;
  levelUp?: number;
}

/** loaded while the page opens, so that none of them is late the first time */
const RUN_CUES = ['question', 'fast_correct', 'combo_start', 'combo', 'coin', 'fever_end', 'level_up'] as const;

export default function RunRoute() {
  const { runId } = useLocalSearchParams<{ runId: string }>();
  return <RunScreen key={runId} runId={runId} />;
}

function RunScreen({ runId }: { runId: string }) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const disp = useDisplay((x) => x.display);
  const qc = useQueryClient();
  const router = useRouter();
  const navigation = useNavigation();
  const signedIn = useSession((state) => state.signedIn);
  const palette = usePalette();
  const battleBg = useEquippedScene('battle_background');
  const [run, setRun] = useState<RunDto | null>(null);
  const [question, setQuestion] = useState<PublicQuestion | null>(null);
  const chestShown = useRef(false);
  const [readyForBadges, setReadyForBadges] = useState(false);
  const [result, setResult] = useState<AnswerResult | null>(null);
  const [myOption, setMyOption] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const loadRequest = useRef<AbortController | null>(null);
  const [loadStartedAt, setLoadStartedAt] = useState(Date.now);
  const [loadElapsedMs, setLoadElapsedMs] = useState(0);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [settlement, setSettlement] = useState<Settlement | null>(null);
  const [checkpointCoins, setCheckpointCoins] = useState(0);
  const [stamp, setStamp] = useState(false);
  const [calling, setCalling] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [leavingClassic, setLeavingClassic] = useState(false);
  const [gain, setGain] = useState(0);
  // the total as the player has seen it arrive; a chest opens when the count gets there, not before
  const [landed, setLanded] = useState<number | null>(null);
  const allowedExit = useRef(false);
  const activeTopic = shouldConfirmTopicExit(signedIn, run);
  const refundOnExit = canRefundUnopenedTopic(run);
  usePreventRemove(activeTopic, ({ data }) => {
    if (allowedExit.current || !useSession.getState().signedIn) {
      navigation.dispatch(data.action);
      return;
    }
    Keyboard.dismiss();
    setLeaving(true);
  });
  const [timeUp, setTimeUp] = useState(false);
  // the answer that cost the last life is seen for a moment before the revive offer covers it
  const [reviveReady, setReviveReady] = useState(false);
  const [doubled, setDoubled] = useState(false);
  const offered = run?.state === 'REVIVE_OFFER';
  useEffect(() => {
    setReviveReady(false);
    if (!offered) return;
    const t = setTimeout(() => setReviveReady(true), 1900);
    return () => clearTimeout(t);
  }, [offered]);
  const player = useSession((state) => state.me);
  const [revised, setRevised] = useState<Preview | null>(null);
  const [startRematch] = useState(() =>
    rematchActions({ quote: entryQuote, create: createRun, key: newKey, now: () => serverClock.now() }),
  );
  const [marked, setMarked] = useState<ReadonlyMap<number, boolean>>(new Map());
  const [resultProfile, setResultProfile] = useState<Me | null>(null);
  const settlementAnnounced = useRef(false);
  const submitting = useRef(false);
  const launching = useRef(false);
  const previousStreak = useRef<number | undefined>(undefined);
  const finishKey = useRef({ revision: -1, key: newKey() });
  const finishing = useRef(false);
  const cancelKey = useRef(newKey());
  const reviveKey = useRef(newKey());
  const names = disp.resources.displayNames;
  const liveops = useLiveOps();
  const pendingRevive = usePendingAd('reviveClassic', { runId }, offered);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const load = useCallback(async () => {
    loadRequest.current?.abort();
    const request = new AbortController();
    loadRequest.current = request;
    setLoadStartedAt(Date.now());
    setLoadElapsedMs(0);
    setLoadErr(null);
    try {
      const r = await api<{
        run: RunDto;
        question: PublicQuestion | null;
        settlement?: Settlement | null;
        marks?: { index: number; correct: boolean }[];
        last?: { question: PublicQuestion; reveal: Reveal; correct: boolean; optionId: string | null } | null;
      }>(`/v1/solo/runs/${runId}`, { signal: request.signal });
      if (request.signal.aborted) return;
      setRun(r.run);
      setQuestion(r.last?.question ?? r.question);
      if (r.marks) setMarked(new Map(r.marks.map((m) => [m.index, m.correct])));
      // reopened during a reveal, or the clock ran out: the same question with its answer, not an empty page
      if (r.last) {
        setMyOption(r.last.optionId);
        setResult({ correct: r.last.correct, reveal: r.last.reveal, run: r.run, events: [], settlement: null });
      }
      // a reload of a finished run shows the same reward breakdown as the last answer did (KI-REV-06)
      if (r.settlement) {
        setSettlement(r.settlement);
      }
      setLoadErr(null);
    } catch (e) {
      if (!request.signal.aborted) setLoadErr(errorText(e));
    }
  }, [runId]);
  useEffect(() => {
    void load();
    return () => loadRequest.current?.abort();
  }, [load]);
  useEffect(() => {
    if (run || loadErr) return;
    const timers = [1000, 3000, 10000].map((threshold) =>
      setTimeout(() => setLoadElapsedMs(Math.max(threshold, Date.now() - loadStartedAt)), threshold),
    );
    return () => timers.forEach(clearTimeout);
  }, [loadErr, loadStartedAt, run]);
  const complete = run?.state === 'FINISHED';
  const finalReveal = keepFinalReveal(run?.state, !!question && !!result);
  const summaryVisible = complete && !finalReveal;

  const won =
    run?.classic?.format === 'TEN'
      ? run.correct >= 6
      : (run?.classic?.levelsCleared ?? 0) > 0 || (run?.topic?.stars ?? 0) > 0;
  useEffect(() => {
    if (!summaryVisible || !settlement || chestShown.current) return;
    chestShown.current = true;
    const coins =
      (settlement.classicCoins ?? 0) +
      (settlement.duplicateCoins ?? 0) +
      (settlement.repeatCoins ?? 0) +
      (settlement.secondCoins ?? 0) +
      (settlement.firstClearCoins ?? 0) +
      (settlement.firstThreeStarCoins ?? 0);
    // nothing earned: the result page says so, no window for it
    if (!coins && !settlement.xp && !settlement.items?.length) {
      setReadyForBadges(true);
      return;
    }
    showPrize(
      (settlement.items ?? []).join('、'),
      { coins, xp: settlement.xp },
      won ? '挑戰成功！' : '下次再拚',
      () => setReadyForBadges(true),
      // a chest art for a good run, the consoling corgi for a bad one
      // the score on the page counts up first, then the chest opens over it
      { waitMs: 900, ...(won ? {} : { mood: 'lose' as const }) },
    );
  }, [summaryVisible, settlement, won]);
  const chestsOpen =
    run?.topic?.starThresholdsPct && landed !== null
      ? starTargets((run.topic.questionCount ?? 10) * 125, run.topic.starThresholdsPct).filter((at) => landed >= at)
          .length
      : null;
  const chestsHeard = useRef<number | null>(null);
  useEffect(() => {
    if (chestsOpen === null) return;
    if (chestsHeard.current !== null && chestsOpen > chestsHeard.current) cue('gift_open');
    chestsHeard.current = chestsOpen;
  }, [chestsOpen]);
  const comboCount = run?.classic?.streak ?? run?.topic?.streak ?? 0;
  const fever = disp.presentation.feverTiers[0];
  useEffect(() => {
    const old = previousStreak.current;
    previousStreak.current = comboCount;
    if (old === undefined || old === comboCount || complete) return;
    if (old >= fever && comboCount === 0) cue('fever_end');
    else if (old < fever && comboCount >= fever) cue('fever');
    // the streak is heard when its points land on the total, not on top of 「答對」
    const streak = comboCount === 2 ? 'combo_start' : comboCount > 2 && comboCount < fever ? 'combo' : null;
    if (!streak) return;
    const landing = setTimeout(() => cue(streak), SCORE_ARRIVES_MS);
    return () => clearTimeout(landing);
  }, [comboCount, complete, fever]);
  useEffect(() => warmCues(RUN_CUES), []);
  // only a game with a fixed length has a last question; 生存挑戰 goes on until the lives are gone
  const fixedLength = run?.topic ? (run.topic.questionCount ?? 10) : run?.classic?.format === 'TEN' ? 10 : null;
  const lastRound = !summaryVisible && !!question && question.questionIndex + 1 === fixedLength;
  useEffect(() => {
    battleMusic(lastRound || calling ? 'final' : null);
    return () => battleMusic(null);
  }, [calling, lastRound]);

  useEffect(() => {
    if (!summaryVisible) return;
    resultMusic(true);
    return () => resultMusic(false);
  }, [summaryVisible]);

  useEffect(() => {
    if (!complete) return;
    let active = true;
    if (run?.mode === 'TOPIC') void qc.invalidateQueries({ queryKey: ['topics'], exact: true, refetchType: 'none' });
    void qc.invalidateQueries({ queryKey: ['me', 'stats'], refetchType: 'none' });
    void qc.invalidateQueries({ queryKey: ['liveops'] });
    void qc.invalidateQueries({ queryKey: ['missions'] });
    void qc
      .fetchQuery({ queryKey: ['me'], queryFn: () => api<Me>('/v1/me'), staleTime: 0 })
      .then((profile) => {
        if (!active) return;
        setResultProfile(profile);
        useSession.getState().setMe(profile);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [complete, qc, run?.mode]);

  useEffect(() => {
    if (summaryVisible) cue(won ? 'victory' : 'defeat');
  }, [summaryVisible, won]);

  useEffect(() => {
    if (!complete || !settlement || settlementAnnounced.current) return;
    const followup = setTimeout(() => {
      settlementAnnounced.current = true;
      // one fanfare, for the biggest news: three at once are only noise
      if (settlement.levelUp) cue('level_up');
      else if (settlement.awardsUnlocked?.length) cue('achievement');
      else if (settlement.personalBest) cue('personal_best');
      if (settlement.awardsUnlocked?.length) {
        void qc.invalidateQueries({ queryKey: ['me', 'achievements'] });
      }
    }, 540);
    return () => clearTimeout(followup);
  }, [complete, settlement, qc]);

  const harder = harderTier(run?.difficulty ?? null);
  const finishedTopic = complete && (run?.topic?.stars ?? 0) > 0 ? run?.topicId : null;
  const preview = revised ?? {
    cost: disp.entryCost[run?.mode ?? 'CLASSIC'],
    balance: player?.credits ? player.credits.free + player.credits.reserve : null,
  };
  const canChallenge = !!(finishedTopic && harder);
  const short = preview.balance !== null && preview.balance < preview.cost;

  // Time ran out with no answer: the options are disabled locally, so ask the server, which records the timeout
  // itself (GET reconciles: TIMEOUT answer, life lost, state REVEAL). Retries every second until the server agrees.
  useEffect(() => {
    if (run?.state !== 'QUESTION_OPEN' || !question || result || busy) return;
    const wait = Math.max(1000, serverClock.remainingMs(question.deadlineAt) + 300);
    const t = setTimeout(() => {
      setTimeUp(true);
      void load();
    }, wait);
    return () => clearTimeout(t);
  }, [run?.state, question, result, load, busy]);

  const next = async () => {
    if (!run) return;
    setBusy(true);
    // The answered question stays on screen until the next one is here: clearing it first showed an empty page with
    // the score for as long as the request took.
    const clearReveal = () => {
      setGain(0);
      setResult(null);
      setMyOption(null);
      setTimeUp(false);
    };
    try {
      const r = await api<{ run: RunDto; question: PublicQuestion | null; settlement?: Settlement | null }>(
        `/v1/solo/runs/${runId}/next`,
        { method: 'POST', body: { expectedRevision: run.revision }, replaySafe: true },
      );
      clearReveal();
      setRun(r.run);
      setQuestion(r.question);
      if (r.question) cue('question');
      if (r.settlement) {
        setSettlement(r.settlement);
      }
    } catch (e) {
      setErr(errorText(e));
      clearReveal();
      await load();
    } finally {
      setBusy(false);
    }
  };

  // 開考 stamp plays BEFORE /next: the server starts the deadline when the question opens, so the animation never
  // eats answer time (§19.5: presentation must not affect the deadline).
  const start = () => {
    if (run?.state === 'NEXT_READY' && run.questionIndex === 0 && !result && disp.ui.examStamp) {
      setStamp(true);
    } else if (run && lastQuestionNext(run)) {
      // called out before /next for the same reason; the button stays busy meanwhile
      if (!calling) setCalling(true);
    } else void next();
  };

  const submit = async (payload: Record<string, unknown>) => {
    if (!run || !question || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    cue('lock');
    const requestId = newKey();
    try {
      const r = await api<AnswerResult>(`/v1/solo/runs/${runId}/answers`, {
        method: 'POST',
        body: {
          questionId: question.questionId,
          variantId: question.variantId,
          requestId,
          expectedRevision: run.revision,
          answerMode: question.answerMode,
          ...payload,
        },
        retries: 2,
        replaySafe: true, // same requestId on every attempt → the server replays the original lock
      });
      setGain(r.run.score - run.score);
      setResult(r);
      setMarked((all) => new Map(all).set(question.questionIndex, r.correct));
      setRun(r.run);
      setErr(null);
      if (r.settlement) {
        setSettlement(r.settlement);
      }
      const cp = r.events
        .filter((e) => e.type === 'CHECKPOINT' || e.type === 'LEVEL_CLEARED')
        .reduce((n, e) => n + (typeof e.awarded === 'number' ? e.awarded : 0), 0);
      if (cp) {
        setTimeout(() => cue('coin'), SCORE_ARRIVES_MS);
        setCheckpointCoins((n) => n + cp);
      }
      cue(r.correct ? (run.topic && r.run.score - run.score >= 135 ? 'fast_correct' : 'correct') : 'wrong');
      if (r.events.some((e) => typeof e.levelUp === 'number')) cue('level_up');
    } catch (e) {
      setMyOption(null);
      setErr(errorText(e));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  const finish = async () => {
    if (!run || finishing.current || busy) return;
    finishing.current = true;
    loadRequest.current?.abort();
    setBusy(true);
    setErr(null);
    try {
      const response = await finishAfterReconcile(
        run.revision,
        (revision) => {
          if (finishKey.current.revision !== revision) finishKey.current = { revision, key: newKey() };
          return api<{ run: RunDto; settlement: Settlement | null }>(`/v1/solo/runs/${runId}/finish`, {
            method: 'POST',
            body: { expectedRevision: revision },
            idempotencyKey: finishKey.current.key,
          });
        },
        async () => {
          const fresh = await api<{ run: RunDto }>(`/v1/solo/runs/${runId}`);
          return fresh.run;
        },
        (error) =>
          error instanceof ApiError &&
          error.code === 'CONFLICT' &&
          typeof (error.details as { revision?: unknown } | null)?.revision === 'number',
      );
      setRun(response.run);
      setSettlement(response.settlement);
      setLeaving(false);
    } catch (e) {
      setErr(errorText(e));
      setLeaving(false);
      await load();
    } finally {
      finishing.current = false;
      setBusy(false);
    }
  };
  const exitTopic = async () => {
    if (!refundOnExit) return finish();
    if (finishing.current || busy) return;
    finishing.current = true;
    loadRequest.current?.abort();
    setBusy(true);
    setErr(null);
    try {
      const outcome = await api<{ run: RunDto }>(`/v1/solo/runs/${runId}/cancel`, {
        method: 'POST',
        idempotencyKey: cancelKey.current,
      });
      allowedExit.current = true;
      setRun(outcome.run);
      setLeaving(false);
      void qc.invalidateQueries({ queryKey: ['me'], exact: true });
      void qc.invalidateQueries({ queryKey: ['credits'] });
      if (router.canGoBack()) router.back();
      else router.dismissTo('/topics');
    } catch (error) {
      setErr(errorText(error));
      setLeaving(false);
      await load();
    } finally {
      finishing.current = false;
      setBusy(false);
    }
  };

  /** Paid (汪鑽) or ad revive. The server decides price, lives and streak; one key per attempt. */
  const revive = async (method: 'GEMS' | 'AD' = 'GEMS') => {
    if (!run?.revive) return;
    if (method === 'GEMS' && !run.revive.price) return;
    const userId = useSession.getState().me?.userId;
    setBusy(true);
    try {
      const adSessionId =
        method === 'AD'
          ? await startVerifiedAd('reviveClassic', {
              recoverOnly: !!pendingRevive.data,
              context: { runId: run.runId },
            })
          : undefined;
      if (userId !== useSession.getState().me?.userId) throw new Error('帳號已切換');
      const r = await api<{ run: RunDto }>(`/v1/solo/runs/${runId}/revive`, {
        method: 'POST',
        body: { expectedRevision: run.revision, method, adSessionId },
        idempotencyKey: reviveKey.current,
      });
      setRun(r.run);
      if (userId && adSessionId) void clearPendingRevive(userId, run.runId, adSessionId);
      reviveKey.current = newKey();
      void liveops.refetch();
    } catch (e) {
      setErr(errorText(e));
      reviveKey.current = newKey();
      if (method === 'AD') void pendingRevive.refetch();
    } finally {
      setBusy(false);
    }
  };

  const playAgain = async (advance = false) => {
    if (!run || !complete || !player || launching.current || (advance && !canChallenge)) return;
    launching.current = true;
    setBusy(true);
    setMsg(null);
    const active = () => navigation.isFocused() && useSession.getState().me?.userId === player.userId;
    try {
      const result = await startRematch({
        userId: player.userId,
        advance,
        preview,
        active,
        format: run.classic?.format,
        request: {
          mode: run.mode,
          answerMode: run.answerMode,
          ...(run.topicId && run.difficulty
            ? { topicId: run.topicId, difficulty: (advance ? harder : run.difficulty) ?? run.difficulty }
            : {}),
        },
      });
      if (!result || !active()) return;
      if (result.confirm) {
        setRevised(result.confirm);
        setMsg({ kind: 'error', text: '費用已更新，請再按一次確認。' });
      } else if (result.runId) router.replace(`/run/${result.runId}`);
      else
        setMsg({
          kind: 'error',
          text: result.retry
            ? '請再按一次挑戰下一難度，確認上次的開局結果。'
            : '請再按一次「再挑戰」，確認上次的開局結果。',
        });
    } catch (e) {
      if (active()) {
        if (e instanceof ApiError && e.code === 'INSUFFICIENT_PLAY_CREDIT') {
          setRevised(null);
          void qc.invalidateQueries({ queryKey: ['me'], exact: true });
        }
        setMsg({ kind: 'error', text: errorText(e) });
      }
    } finally {
      launching.current = false;
      setBusy(false);
    }
  };

  const leaveLoading = () => {
    loadRequest.current?.abort();
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  if (!run)
    return (
      <Screen>
        {loadErr ? (
          <>
            <ErrorView text={loadErr} onRetry={() => void load()} />
            <Button label="返回" kind="quiet" onPress={leaveLoading} />
          </>
        ) : (
          <FullScreenLoading
            title="題目準備中…"
            elapsedMs={loadElapsedMs}
            triviaSeed={loadStartedAt}
            onRetry={() => void load()}
            onCancel={leaveLoading}
          />
        )}
      </Screen>
    );

  const totalClassic = settlement?.classicCoins ?? checkpointCoins;
  const ten = run.classic?.format === 'TEN';
  const total = ten ? 10 : run.classic ? run.classic.questionsPerLevel : (run.topic?.questionCount ?? 10);
  const current = ten ? run.questionIndex : run.classic ? run.classic.indexInLevel : (run.topic?.answered ?? 0);
  const checkpoint = run.classic?.checkpointEveryLevels ?? 0;
  const cycle = run.classic && checkpoint > 0 ? (run.classic.level - 1) % checkpoint : 0;
  const stars = run.topic?.starThresholdsPct ? starTargets(total, run.topic.starThresholdsPct) : [];
  const chests = run.topic?.starThresholdsPct ? starTargets(total * 125, run.topic.starThresholdsPct) : [];
  const marks = run.topic
    ? stars.map((at, i) => ({ at, label: `${i + 1}★` }))
    : checkpoint
      ? [{ at: total * checkpoint, label: '寶箱' }]
      : [];
  const advancedLevel = result?.events.some((e) => e.type === 'LEVEL_CLEARED');
  const good = result?.events.map((e) => eventText(disp, e)).find(Boolean);
  const finished = summaryVisible || run.state === 'CANCELLED';
  const canAdvance = run.state === 'NEXT_READY' || run.state === 'REVEAL';

  const rewards: ResultReward[] = (settlement?.items ?? []).map((value) => ({ label: '新外觀', value }));
  if (settlement?.chestTier)
    rewards.push({
      label: '速度寶箱',
      art: chestArt[settlement.chestTier - 1]?.open,
      value: ['', '銅級', '銀級', '金級'][settlement.chestTier] ?? '',
    });
  if (settlement?.duplicateCoins)
    rewards.push({ label: '重複外觀補償', value: `+${settlement.duplicateCoins} ${names.coins}`, resource: 'coins' });
  const tenPay = settlement?.tenPay;
  if (tenPay) {
    for (const [label, coins] of [
      ['答對', tenPay.answers],
      ['快答', tenPay.speed],
      ['正確率', tenPay.accuracy],
    ] as const)
      if (coins > 0) rewards.push({ label, value: `+${coins} ${names.coins}`, resource: 'coins' });
  } else if (totalClassic > 0 && run.mode === 'CLASSIC')
    rewards.push({
      // the survival game pays with chests; everything else pays for right answers
      label: ten || checkpointCoins === 0 ? '答對獎勵' : '關卡寶箱',
      value: `+${totalClassic} ${names.coins}`,
      resource: 'coins',
    });
  if (settlement?.repeatCoins)
    rewards.push({ label: '答對獎勵', value: `+${settlement.repeatCoins} ${names.coins}`, resource: 'coins' });
  if (settlement?.secondCoins)
    rewards.push({ label: '首次二星', value: `+${settlement.secondCoins} ${names.coins}`, resource: 'coins' });
  if (settlement?.firstClearCoins)
    rewards.push({ label: '首次通關', value: `+${settlement.firstClearCoins} ${names.coins}`, resource: 'coins' });
  if (settlement?.firstThreeStarCoins)
    rewards.push({
      label: '首次三星',
      value: `+${settlement.firstThreeStarCoins} ${names.coins}`,
      resource: 'coins',
    });
  if (settlement?.xp) rewards.push({ label: '經驗值', value: `+${settlement.xp} XP` });

  const reviveWaits = offered && !!result && !reviveReady;
  const onStage = !finished && !!question && (run.state === 'QUESTION_OPEN' || !!result) && (!offered || reviveWaits);
  // during a reveal the index still belongs to the question on screen
  const shownNumber = Math.min(total, question && result ? (question.questionIndex % total) + 1 : current + 1);
  const bigFinish =
    lastRound && result && finalReveal
      ? soloFinish(result.correct, run.topic?.correct ?? run.correct, total, stars)
      : null;
  // the bar holds one level or the whole game; its first segment is this question
  const firstShown = (question?.questionIndex ?? run.questionIndex) - (shownNumber - 1);
  const barMarks = new Map(
    [...marked].map(([i, ok]) => [i - firstShown, ok] as const).filter(([i]) => i >= 0 && i < total),
  );
  const hud = !finished ? (
    <View style={{ zIndex: 20 }}>
      <StageBand
        sceneBackground={!!battleBg}
        closeLabel="離開挑戰"
        onClose={() => (activeTopic ? setLeaving(true) : setLeavingClassic(true))}
        progress={
          question || canAdvance ? (
            <MatchProgress count={total} index={shownNumber - 1} climax={[]} marks={barMarks} />
          ) : null
        }
      >
        <View style={styles.strip}>
          <Text style={styles.where} numberOfLines={1}>
            {run.classic && !ten ? `第 ${run.classic.level} 關` : ''}
          </Text>
          <Pop event={landed || undefined}>
            <Text style={styles.score} accessibilityLabel={`${run.score} 分`}>
              <AnimatedNumber
                value={run.score}
                skip={false}
                fromCurrent
                delayMs={SCORE_ARRIVES_MS}
                onLand={setLanded}
              />
              <Text style={styles.scoreUnit}> 分</Text>
            </Text>
          </Pop>
          <View style={styles.aside}>
            {run.classic && !ten ? <LivesBar lives={run.classic.lives} cap={run.classic.lifeCap} /> : null}
          </View>
        </View>
        {run.topic && chests.length > 0 ? (
          <View style={styles.chests}>
            {chests.map((threshold, i) => {
              const reached = Math.min(run.score, landed ?? run.score) >= threshold;
              return (
                <Pop key={threshold} event={reached ? threshold : undefined} style={styles.chest}>
                  <Image
                    source={chestArt[i]![reached ? 'open' : 'closed']}
                    style={styles.chestArt}
                    contentFit="contain"
                    accessibilityLabel={['銅', '銀', '金'][i] + '箱' + (reached ? '已達標' : '未達標')}
                  />
                  <Text numberOfLines={1} style={[styles.chestText, reached && { color: '#FFE27A' }]}>
                    {threshold} 分
                  </Text>
                </Pop>
              );
            })}
          </View>
        ) : null}
      </StageBand>
      {onStage && question ? (
        // keeps its place after the answer; the points land on it
        result ? (
          <View style={styles.spentClock}>
            {run.classic?.lastPoints?.total ? (
              <ScoreBurst points={run.classic.lastPoints} event={question.questionId} rise={52} />
            ) : run.topic && gain > 0 ? (
              <ScoreBurst
                points={{ total: gain, base: 100, multiplierTenths: 10, speed: Math.max(0, gain - 100) }}
                event={question.questionId}
                // the row of chests stands between the two
                rise={chests.length ? 84 : 52}
              />
            ) : timeUp ? (
              <Text style={styles.timeUp}>時間到，這題算答錯</Text>
            ) : null}
          </View>
        ) : (
          <QuestionCountdown question={question} />
        )
      ) : null}
      {good ? <RunToast key={`${question?.questionId}`} text={good} /> : null}
    </View>
  ) : null;

  // the foot of the page keeps one height, so the answers stay where they are when the button appears
  const footer = (
    <View style={styles.foot}>
      {finalReveal ? (
        <Button
          label="看結算"
          onPress={() => {
            setGain(0);
            setResult(null);
          }}
        />
      ) : canAdvance ? (
        <Button
          label={run.questionIndex === 0 && !result ? '開始作答' : advancedLevel && !ten ? '前往下一關' : '下一題'}
          onPress={start}
          busy={busy || stamp || calling}
        />
      ) : run.state === 'QUESTION_OPEN' && !ten ? (
        <ChargeProgress
          runner={!!run.topic}
          value={run.topic ? run.topic.correct : cycle * total + current}
          total={run.topic ? total : total * Math.max(1, checkpoint)}
          marks={marks}
          label={run.topic ? '星級進度' : '下一個寶箱'}
        />
      ) : null}
    </View>
  );

  return (
    <View style={{ flex: 1 }}>
      <Dialog
        visible={leaving && activeTopic}
        title="要結束這場挑戰嗎？"
        onClose={() => {
          if (!finishing.current) setLeaving(false);
        }}
      >
        {leaving && question && run.state === 'QUESTION_OPEN' && <ExitCountdown question={question} />}
        <Text style={{ color: palette.ink }}>
          {run.state === 'QUESTION_OPEN'
            ? '作答倒數會繼續。現在結束，這一題會算逾時。'
            : refundOnExit
              ? `第一題還沒開啟，取消會退回本局使用的${names.play_credit}。`
              : '結束後就不能回到這一局。'}
        </Text>
        <Button label="繼續挑戰" disabled={finishing.current} onPress={() => setLeaving(false)} />
        <Button label="直接結束挑戰" kind="secondary" busy={busy} onPress={() => void exitTopic()} />
      </Dialog>
      <Dialog visible={leavingClassic && !finished} title="先離開嗎？" onClose={() => setLeavingClassic(false)}>
        <Text style={{ color: palette.ink, fontSize: 16, lineHeight: 24 }}>
          {run.state === 'QUESTION_OPEN'
            ? '這一題會繼續倒數，超過時間就算答錯。這一局會幫你留著。'
            : '這一局會幫你留著，之後可以回來接著玩。'}
        </Text>
        <Button label="繼續玩" onPress={() => setLeavingClassic(false)} />
        <Button label="先離開" kind="quiet" onPress={leaveLoading} />
      </Dialog>
      <Screen
        scroll={false}
        bleed
        edges={finished ? ['top', 'bottom'] : ['bottom']}
        onClose={finished ? () => router.dismissTo('/') : undefined}
        backdrop={
          finished ? undefined : (
            <>
              <SceneBackdrop uri={battleBg ?? STAGE_DEFAULT} scrim={battleBg ? 0.5 : 0} scrimColor={ink.deep} />
              <FinaleLights on={calling || lastRound} />
            </>
          )
        }
      >
        <StageViewport
          pageKey={question?.questionId}
          footer={finished || (offered && !reviveWaits) ? undefined : footer}
          fixed={onStage}
          keyboardHud={
            question ? (
              <View style={{ paddingTop: insets.top }}>
                <QuestionCountdown question={question} />
              </View>
            ) : null
          }
          hud={hud}
        >
          {err && <Banner kind="error" text={err} />}

          {!onStage && !finished && canAdvance && run.questionIndex > 0 && (
            <View style={styles.ready}>
              <CorgiArt pose="classicReady" size={128} />
              <Text style={styles.readyTitle}>歡迎回來</Text>
            </View>
          )}
          {run.state === 'NEXT_READY' && run.questionIndex === 0 && !result && (
            <View style={styles.ready}>
              <CorgiArt pose="classicReady" size={128} />
              <Text style={styles.readyTitle}>舞台就緒，換你上場</Text>
            </View>
          )}

          {onStage && question && (
            <QuestionView
              key={question.questionId}
              streak={comboCount}
              total={total}
              position={shownNumber}
              question={question}
              locked={busy || !!result}
              reveal={
                result
                  ? {
                      ...result.reveal,
                      officialAnswer:
                        result.reveal.officialAnswer ??
                        question.options?.find((o) => o.id === result.reveal.correctOptionId)?.text ??
                        null,
                    }
                  : null
              }
              graded={result ? result.correct : null}
              finale={lastRound}
              myOptionId={myOption}
              onAnswerOption={(id) => {
                setMyOption(id);
                void submit({ optionId: id });
              }}
              onAnswerText={(text, pass) =>
                void submit(pass ? { action: 'PASS' } : { action: 'SUBMIT', answerText: text })
              }
            />
          )}
          {offered && !reviveWaits && run.revive && (
            <ReviveSheet
              run={run}
              names={names}
              busy={busy}
              adOption={(() => {
                if (!run.revive?.ad) return null;
                if (pendingRevive.data)
                  return { kind: 'recover' as const, caption: '確認上次觀看的廣告，無需再次播放' };
                const b = adButton(
                  placement(liveops.data, 'reviveClassic'),
                  { ...names, credits: names.play_credit },
                  {
                    canPlay: canPlayAd(liveops.data?.ads.provider ?? 'none', __DEV__, rewardUnit('reviveClassic')),
                    now: Date.now(),
                  },
                );
                return b;
              })()}
              onGems={() => void revive('GEMS')}
              onAd={() => void revive('AD')}
              onFinish={() => void finish()}
            />
          )}

          {summaryVisible && readyForBadges && settlement && (
            <Celebration key={runId} ids={settlement.awardsUnlocked ?? []} />
          )}
          {summaryVisible && (
            <Certificate
              heading={run.topic ? '主題挑戰回顧' : run.classic?.format === 'TEN' ? '經典十題' : '生存挑戰'}
              stamp={
                ten
                  ? run.correct === 10
                    ? '完美十題'
                    : won
                      ? '表現亮眼'
                      : '再接再厲'
                  : resultStamp({
                      isTopic: run.mode === 'TOPIC',
                      stars: run.topic?.stars ?? null,
                      levelsCleared: run.classic?.levelsCleared ?? null,
                    })
              }
              big={String(run.score)}
              outcome={won ? 'win' : 'lose'}
              unit="分"
              stars={run.topic ? (run.topic.stars ?? 0) : undefined}
              stats={
                ten
                  ? [
                      { label: '答對', value: run.correct + '/10' },
                      { label: '正確率', value: run.correct * 10 + '%' },
                    ]
                  : run.classic
                    ? [
                        { label: '通過關卡', value: String(run.classic.levelsCleared) },
                        { label: '答對', value: String(run.correct) },
                        { label: '復活', value: String(run.classic.revivesUsed) },
                      ]
                    : [
                        { label: '答對', value: String(run.topic?.correct ?? run.correct) },
                        { label: '題數', value: String(run.topic?.questionCount ?? total) },
                        { label: '星星', value: String(run.topic?.stars ?? 0) },
                      ]
              }
              rewards={rewards}
            >
              {settlement?.personalBest && <Banner kind="success" text="個人新紀錄！" />}
              <TodayChest />
              <ResultActionDeck>
                <OneMore text={ten || run.topic ? soloReason(run.topic?.correct ?? run.correct, total, stars) : null} />
                {canChallenge && harder && (
                  <ResultAction
                    primary
                    label={`挑戰${DIFF_LABEL[harder]}難度`}
                    accessibilityHint={
                      preview.balance === null
                        ? '確認費用後開始'
                        : rematchLabel(names.play_credit, preview.cost, preview.balance)
                    }
                    busy={busy}
                    onPress={() => void playAgain(true)}
                  />
                )}
                <ResultAction
                  primary={!canChallenge}
                  label="再挑戰"
                  accessibilityHint={
                    preview.balance === null
                      ? '確認費用後開始'
                      : rematchLabel(names.play_credit, preview.cost, preview.balance)
                  }
                  onPress={() => void playAgain()}
                  busy={busy}
                />
                {short && (
                  <Button label={`補充${names.play_credit}`} kind="secondary" onPress={() => router.push('/credits')} />
                )}
                <Text style={styles.note}>
                  每場 {preview.cost} 個{names.play_credit}
                  {preview.balance === null ? '' : `，還有 ${preview.balance} 個`}
                </Text>
                <TransientNotice notice={msg} />
                {!doubled &&
                (run.mode === 'CLASSIC' ? totalClassic > 0 : !!settlement?.repeatCoins) &&
                liveops.data?.ads ? (
                  <AdRewardButton
                    liveops={liveops.data}
                    which="resultCoinsDouble"
                    onDone={() => setDoubled(true)}
                    context={{ kind: 'run', id: run.runId }}
                    onMessage={setMsg}
                  />
                ) : null}
                <ResultActionRow>
                  <ResultAction label="回到大廳" onPress={() => router.dismissTo('/')} />
                  <ShareScore
                    facts={soloFacts({
                      tag: run.topic ? '主題挑戰' : ten ? '經典十題' : '生存挑戰',
                      won,
                      record: settlement?.personalBest,
                      right: run.topic?.correct ?? run.correct,
                      total: run.topic?.questionCount ?? (ten ? 10 : run.questionIndex),
                      marks: [...marked].sort(([a], [b]) => a - b).map(([, right]) => right),
                      levels: ten ? undefined : run.classic?.levelsCleared,
                      stars: run.topic ? (run.topic.stars ?? 0) : undefined,
                      coins: totalClassic + (settlement?.repeatCoins ?? 0),
                    })}
                    extra={`答對 ${run.correct} / ${ten ? 10 : run.questionIndex} 題　·　${run.questionIndex ? Math.round((run.correct * 100) / (ten ? 10 : run.questionIndex)) : 0}%`}
                    title={run.classic ? (run.classic.format === 'TEN' ? '經典十題' : '生存挑戰') : undefined}
                    result={
                      run.topic
                        ? {
                            mode: 'topic',
                            score: run.score,
                            correct: run.topic.correct,
                            total: run.topic.questionCount,
                            stars: run.topic.stars ?? 0,
                          }
                        : {
                            mode: 'classic',
                            ten,
                            score: run.score,
                            levels: run.classic?.levelsCleared ?? 0,
                            revives: run.classic?.revivesUsed ?? 0,
                          }
                    }
                  />
                </ResultActionRow>
              </ResultActionDeck>
              <RunRecap runId={runId} />
              <ProgressHook
                liveops={liveops.data}
                profile={resultProfile}
                coinName={names.coins}
                creditName={names.play_credit}
              />
            </Certificate>
          )}
        </StageViewport>
      </Screen>
      <ExamStartOverlay
        visible={stamp}
        // the opening stays up until the question is here
        onDone={() => void next().finally(() => setStamp(false))}
      />
      {calling ? <FinaleCall title="最終題" onDone={() => void next().finally(() => setCalling(false))} /> : null}
      {bigFinish ? <FinaleFinish title={bigFinish} delayMs={600} /> : null}
    </View>
  );
}

/**
 * The revive sheet (2026Q4): paid revive keeps the streak (30 汪鑽 for +2 lives, then 60 汪鑽 for full lives); the
 * ad revive gives +1 life at the first death and resets the streak. Any revive keeps the run off the
 * PURE classic board. Every option says what it costs and what it gives; nothing is pre-selected.
 */
function ReviveSheet({
  run,
  names,
  busy,
  adOption,
  onGems,
  onAd,
  onFinish,
}: {
  run: RunDto;
  names: Record<'play_credit' | 'coins' | 'gems', string>;
  busy: boolean;
  adOption: ReturnType<typeof adButton> | { kind: 'recover'; caption: string } | null;
  onGems: () => void;
  onAd: () => void;
  onFinish: () => void;
}) {
  const styles = useStyles();
  const r = run.revive!;
  const beat = useRemainingBeat(r.deadlineAt ?? 0, 300_000, !!r.deadlineAt);
  const expired = !!r.deadlineAt && beat.expired;
  return (
    <CutPanel gold cut={18} lip={6} style={styles.revive}>
      <CorgiArt pose="classicExhausted" size={150} style={{ alignSelf: 'center' }} />
      <Text style={styles.reviveTitle}>命用完了，要再拚一次嗎？</Text>
      <Text style={styles.reviveBody}>已經拿到的{names.coins}都還在，復活後從下一題接著闖。</Text>
      {r.deadlineAt && (
        <Text style={styles.note}>{expired ? '復活時間已結束' : `剩 ${beat.seconds} 秒，請在時間內完成復活`}</Text>
      )}
      {!expired && r.price ? (
        <View style={{ gap: 4 }}>
          <Button
            label={`復活 +${r.restoresLives} 條命`}
            onPress={onGems}
            busy={busy}
            detail={
              <View style={styles.costChip}>
                <ResourceIcon kind="gems" size={18} />
                <Text style={styles.costChipText}>{r.price}</Text>
              </View>
            }
          />
          <Text style={styles.note}>
            {r.keepsStreak === false ? '連對會重新計算' : '保留連對'}，這局還能付費復活 {r.remaining} 次
          </Text>
        </View>
      ) : null}
      {/* no advert to watch right now: the option is not shown at all */}
      {!expired && r.ad && adOption && adOption.kind !== 'off' && adOption.kind !== 'none' ? (
        <View style={{ gap: 4 }}>
          <Button
            label={adOption.kind === 'recover' ? '確認上次復活獎勵' : `看廣告 +${r.ad.restoresLives} 條命`}
            kind="secondary"
            busy={busy}
            onPress={onAd}
          />
          <Text style={styles.note}>連對會重新計算・{adOption.caption}</Text>
        </View>
      ) : null}
      <Button label="結束並查看戰報" kind="secondary" onPress={onFinish} busy={busy} />
    </CutPanel>
  );
}

/** A level or a chest reached: over the head of the page for a moment, so the question under it does not move. */
function RunToast({ text }: { text: string }) {
  const styles = useStyles();
  const [on, setOn] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setOn(false), 2800);
    return () => clearTimeout(t);
  }, []);
  if (!on) return null;
  return (
    <Pop event={text} style={styles.toast}>
      <Text style={styles.toastText} accessibilityLiveRegion="polite">
        {text}
      </Text>
    </Pop>
  );
}

/** The question /next would open is the last one of a game with a fixed length. */
function lastQuestionNext(run: RunDto): boolean {
  if (run.state !== 'NEXT_READY' && run.state !== 'REVEAL') return false;
  if (run.topic) return run.topic.answered === (run.topic.questionCount ?? 10) - 1;
  return run.classic?.format === 'TEN' && run.questionIndex === 9;
}

function ProgressHook({
  liveops,
  profile,
  coinName,
  creditName,
}: {
  liveops: ReturnType<typeof useLiveOps>['data'];
  profile: Me | null;
  coinName: string;
  creditName: string;
}) {
  const styles = useStyles();
  const daily = liveops?.dailyPlays;
  const tier = nextPlaysTier(daily ?? null);
  const xp = profile?.xp;
  const xpLeft = xp?.toNext != null ? xp.toNext - xp.intoLevel : 0;
  const nearLevel = xpLeft > 0 && xpLeft <= 50;
  const left = tier && daily ? Math.max(0, tier.plays - daily.plays) : 0;
  const rewards = [tier?.coins ? `${tier.coins} ${coinName}` : '', tier?.credits ? `${tier.credits} ${creditName}` : '']
    .filter(Boolean)
    .join('、');
  if (!nearLevel && (!daily || !tier)) return null;
  return (
    <View style={styles.goal}>
      <View style={{ flex: 1, gap: 5 }}>
        <Text style={styles.goalTitle}>
          {nearLevel
            ? `距離升級只差 ${xpLeft} XP`
            : `今日進度 ${Math.min(daily!.plays, tier!.plays)} / ${tier!.plays} 局`}
        </Text>
        {!nearLevel && (
          <Text style={styles.goalBody}>{left ? `再玩 ${left} 局可領 ${rewards}` : `回首頁可領 ${rewards}`}</Text>
        )}
        <ChargeProgress
          runner
          value={nearLevel ? xp!.intoLevel : daily!.plays}
          total={nearLevel ? xp!.toNext! : tier!.plays}
          label={nearLevel ? '升級進度' : '今日場次'}
        />
      </View>
    </View>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    goal: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      padding: 9,
      borderRadius: radius.md,
      backgroundColor: palette.board,
    },
    goalTitle: { color: GOLD, fontFamily: DISPLAY_FONT, fontSize: font.body },
    goalBody: { fontFamily: DISPLAY_FONT, color: palette.white, fontSize: font.small },
    strip: { flexDirection: 'row', alignItems: 'center', minHeight: 50, paddingHorizontal: 18, paddingBottom: 6 },
    where: { flex: 1, fontFamily: DISPLAY_FONT, color: palette.white, fontSize: font.lead },
    aside: { flex: 1, alignItems: 'flex-end' },
    score: { fontFamily: DISPLAY_FONT, color: '#FFE27A', fontSize: 36, lineHeight: 44, fontVariant: ['tabular-nums'] },
    scoreUnit: { fontFamily: DISPLAY_FONT, fontSize: 17, color: '#FFFFFF' },
    chests: { flexDirection: 'row', paddingHorizontal: 14, paddingBottom: 8 },
    chest: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
    chestArt: { width: 36, height: 32 },
    chestText: { color: '#E4ECFF', fontFamily: DISPLAY_FONT, fontSize: 15, fontVariant: ['tabular-nums'] },
    foot: { minHeight: 62, justifyContent: 'center' },
    spentClock: {
      height: CLOCK_HEIGHT,
      // over the picture band under it, which draws later: the points bounce past the edge as they land
      zIndex: 21,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: ink.deep,
      borderBottomWidth: 5,
      borderBottomColor: GOLD_LIP,
    },
    timeUp: { color: '#FFC0B4', fontFamily: DISPLAY_FONT, fontSize: 19, lineHeight: 26 },
    toast: {
      position: 'absolute',
      left: 0,
      right: 52,
      top: 0,
      zIndex: 6,
      minHeight: 44,
      justifyContent: 'center',
      paddingHorizontal: 14,
      paddingVertical: 6,
      borderRadius: 8,
      backgroundColor: '#FFD24A',
    },
    toastText: { color: '#3E2100', fontFamily: DISPLAY_FONT, fontSize: 16, textAlign: 'center' },
    ready: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', gap: space.md, paddingVertical: space.xl },
    readyTitle: { fontFamily: DISPLAY_FONT, fontSize: font.display, color: palette.ink },
    revive: { alignItems: 'stretch', gap: space.md, padding: space.xl, marginVertical: 'auto' },
    reviveTitle: { fontFamily: DISPLAY_FONT, fontSize: font.title, color: palette.ink, textAlign: 'center' },
    reviveBody: {
      fontFamily: DISPLAY_FONT,
      color: palette.inkSoft,
      fontSize: font.body,
      lineHeight: 24,
      textAlign: 'center',
    },
    costChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: palette.buzzerFill,
      borderRadius: radius.md,
      paddingHorizontal: space.sm,
      paddingVertical: 2,
    },
    costChipText: { color: palette.white, fontFamily: DISPLAY_FONT, fontSize: font.body },
    note: { fontFamily: DISPLAY_FONT, color: ink.soft, fontSize: font.small, textAlign: 'center' },
  }),
);

function ExitCountdown({ question }: { question: PublicQuestion }) {
  const { seconds, expired } = useRemainingBeat(question.deadlineAt, question.limitMs, true);
  return (
    <Text
      style={{
        textAlign: 'center',
        fontSize: 26,
        fontFamily: DISPLAY_FONT,
        color: usePalette().buzzerDeep,
        fontVariant: ['tabular-nums'],
      }}
    >
      {expired ? '時間到' : `剩下 ${seconds} 秒`}
    </Text>
  );
}
