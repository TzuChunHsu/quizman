/**
 * Solo run: NEXT_READY → open → answer (server judges) → reveal → … → revive offer / report card.
 * Revision numbers guard every transition; answers carry a requestId so a retry never double-submits.
 * Campus presentation (§19.5): 開考 stamp, red-pen marks, report card with an objective stamp, sticker rewards and a
 * "play again" button that shows the real cost and remaining balance and charges only on that explicit tap.
 */
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  ErrorView,
  ExamStartOverlay,
  FeverBadge,
  LivesBar,
  LoadingView,
  Mascot,
  ProgressDots,
  ReactionLine,
} from '../../src/components/campus';
import { ResourceIcon } from '../../src/components/icons';
import { QuestionView } from '../../src/components/QuestionView';
import { Certificate, type ResultReward } from '../../src/components/results';
import { Banner, Button, Screen } from '../../src/components/ui';
import { api, errorText, newKey, serverClock } from '../../src/lib/api';
import { feverLevel, rematchLabel, resultStamp } from '../../src/lib/campus.logic';
import { cue } from '../../src/lib/feedback';
import { answerCategory } from '../../src/lib/feedback-copy.logic';
import { eventText, isFever } from '../../src/lib/remote-config.logic';
import { useReaction } from '../../src/lib/use-reaction';
import { createRun, entryQuote, type EntryQuote } from '../../src/lib/solo';
import type { PublicQuestion, Reveal, RunDto } from '../../src/lib/types';
import { useDisplay } from '../../src/state/display';
import { DISPLAY_FONT, font, palette, radius, space } from '../../src/theme';

interface AnswerResult {
  correct: boolean;
  reveal: Reveal;
  run: RunDto;
  events: { type: string; [k: string]: unknown }[];
  settlement: Settlement | null;
}

interface Settlement {
  firstClearCoins?: number;
  firstThreeStarCoins?: number;
  xp?: number;
  /** award ids this run unlocked (server-side stats projection) */
  awardsUnlocked?: string[];
}

export default function RunScreen() {
  const disp = useDisplay((x) => x.display);
  const reaction = useReaction();
  const { runId } = useLocalSearchParams<{ runId: string }>();
  const router = useRouter();
  const [run, setRun] = useState<RunDto | null>(null);
  const [question, setQuestion] = useState<PublicQuestion | null>(null);
  const [result, setResult] = useState<AnswerResult | null>(null);
  const [myOption, setMyOption] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [settlement, setSettlement] = useState<Settlement | null>(null);
  const [checkpointCoins, setCheckpointCoins] = useState(0);
  const [stamp, setStamp] = useState(false);
  const [timeUp, setTimeUp] = useState(false);
  const [again, setAgain] = useState<{ quote: EntryQuote | null; err: string | null; key: string } | null>(null);
  const finishKey = useRef(newKey());
  const reviveKey = useRef(newKey());
  const names = disp.resources.displayNames;

  const load = useCallback(async () => {
    try {
      const r = await api<{ run: RunDto; question: PublicQuestion | null; settlement?: Settlement | null }>(
        `/v1/solo/runs/${runId}`,
      );
      setRun(r.run);
      setQuestion(r.question);
      // a reload of a finished run shows the same reward breakdown as the last answer did (KI-REV-06)
      if (r.settlement) setSettlement(r.settlement);
      setLoadErr(null);
    } catch (e) {
      setLoadErr(errorText(e));
    }
  }, [runId]);
  useEffect(() => {
    void load();
  }, [load]);

  // Prepare "play again": a quote never charges; it shows the exact cost and the balance left.
  useEffect(() => {
    if (run?.state !== 'FINISHED' || again) return;
    const key = newKey();
    setAgain({ quote: null, err: null, key });
    entryQuote({
      mode: run.mode,
      answerMode: run.answerMode,
      ...(run.mode === 'TOPIC' && run.topicId && run.difficulty
        ? { topicId: run.topicId, difficulty: run.difficulty }
        : {}),
    })
      .then((quote) => setAgain({ quote, err: null, key }))
      .catch((e: unknown) => setAgain({ quote: null, err: errorText(e), key }));
  }, [run, again]);

  // Time ran out with no answer: the options are disabled locally, so ask the server, which records the timeout
  // itself (GET reconciles: TIMEOUT answer, life lost, state REVEAL). Retries every second until the server agrees.
  useEffect(() => {
    if (run?.state !== 'QUESTION_OPEN' || !question || result) return;
    const wait = Math.max(1000, serverClock.remainingMs(question.deadlineAt) + 300);
    const t = setTimeout(() => {
      setTimeUp(true);
      void load();
    }, wait);
    return () => clearTimeout(t);
  }, [run?.state, question, result, load]);

  const next = async () => {
    if (!run) return;
    setBusy(true);
    setResult(null);
    setMyOption(null);
    setTimeUp(false);
    try {
      const r = await api<{ run: RunDto; question: PublicQuestion | null; settlement?: Settlement | null }>(
        `/v1/solo/runs/${runId}/next`,
        { method: 'POST', body: { expectedRevision: run.revision }, replaySafe: true },
      );
      setRun(r.run);
      setQuestion(r.question);
      if (r.settlement) setSettlement(r.settlement);
    } catch (e) {
      setErr(errorText(e));
      await load();
    } finally {
      setBusy(false);
    }
  };

  // 開考 stamp plays BEFORE /next: the server starts the deadline when the question opens, so the animation never
  // eats answer time (§19.5: presentation must not affect the deadline).
  const start = () => {
    if (run?.state === 'NEXT_READY' && run.questionIndex === 0 && !result && disp.ui.examStamp) setStamp(true);
    else void next();
  };

  const submit = async (payload: Record<string, unknown>) => {
    if (!run || !question) return;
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
      setResult(r);
      setRun(r.run);
      setErr(null);
      if (r.settlement) setSettlement(r.settlement);
      const cp = r.events
        .filter((e) => e.type === 'CHECKPOINT')
        .reduce((n, e) => n + (typeof e.awarded === 'number' ? e.awarded : 0), 0);
      if (cp) setCheckpointCoins((n) => n + cp);
      cue(r.correct ? 'correct' : 'wrong');
      if (r.run.classic && r.correct && isFever(disp, r.run.classic.streak)) cue('fever');
    } catch (e) {
      setErr(errorText(e)); // INVALID_ANSWER_PAYLOAD (e.g. empty text): question stays open
    }
  };

  const finish = async () => {
    if (!run) return;
    setBusy(true);
    try {
      const r = await api<{ run: RunDto; settlement: Settlement | null }>(`/v1/solo/runs/${runId}/finish`, {
        method: 'POST',
        body: { expectedRevision: run.revision },
        idempotencyKey: finishKey.current,
      });
      setRun(r.run);
      setSettlement(r.settlement);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const revive = async () => {
    if (!run?.revive?.price) return;
    setBusy(true);
    try {
      const r = await api<{ run: RunDto }>(`/v1/solo/runs/${runId}/revive`, {
        method: 'POST',
        body: { expectedRevision: run.revision },
        idempotencyKey: reviveKey.current,
      });
      setRun(r.run);
      reviveKey.current = newKey();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const playAgain = async () => {
    if (!again?.quote) return;
    setBusy(true);
    try {
      const r = await createRun(again.quote.quoteId, again.key);
      router.replace(`/run/${r.run.runId}`);
    } catch (e) {
      setAgain({ quote: null, err: errorText(e), key: newKey() });
    } finally {
      setBusy(false);
    }
  };

  if (!run)
    return (
      <Screen>
        {loadErr ? <ErrorView text={loadErr} onRetry={() => void load()} /> : <LoadingView text="題目準備中…" />}
      </Screen>
    );

  const earnedCoins =
    (settlement?.firstClearCoins ?? 0) +
    (settlement?.firstThreeStarCoins ?? 0) +
    (run.mode === 'CLASSIC' ? checkpointCoins : 0);
  const total = run.classic ? run.classic.questionsPerLevel : (run.topic?.questionCount ?? 10);
  const current = run.classic ? run.classic.indexInLevel : (run.topic?.answered ?? 0) - (result ? 1 : 0);
  const fever = run.classic ? feverLevel(run.classic.streak, disp.presentation.feverTiers) : 0;
  const finished = run.state === 'FINISHED' || run.state === 'CANCELLED';
  const canAdvance = run.state === 'NEXT_READY' || run.state === 'REVEAL';

  const rewards: ResultReward[] = [];
  if (checkpointCoins > 0 && run.mode === 'CLASSIC')
    rewards.push({ label: '關卡里程碑', value: `+${checkpointCoins} ${names.coins}`, resource: 'coins' });
  if (settlement?.firstClearCoins)
    rewards.push({ label: '首次通關', value: `+${settlement.firstClearCoins} ${names.coins}`, resource: 'coins' });
  if (settlement?.firstThreeStarCoins)
    rewards.push({
      label: '首次三星',
      value: `+${settlement.firstThreeStarCoins} ${names.coins}`,
      resource: 'coins',
    });
  if (settlement?.xp) rewards.push({ label: '經驗值', value: `+${settlement.xp} XP` });

  const footer = canAdvance ? (
    <Button
      label={run.questionIndex === 0 && !result ? '開始作答' : '下一題'}
      icon={run.questionIndex === 0 && !result ? 'play' : 'chevron'}
      onPress={start}
      busy={busy || stamp}
    />
  ) : undefined;

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen
        options={{
          title: finished ? '成績單' : run.mode === 'TOPIC' ? '主題挑戰' : '經典闖關',
        }}
      />
      <Screen footer={finished ? undefined : footer}>
        {!finished && (
          <View style={styles.strip}>
            <View style={{ gap: 6, flex: 1 }}>
              <Text style={styles.where}>
                {run.classic
                  ? `第 ${run.classic.level} 關　${Math.min(run.classic.indexInLevel + 1, total)} / ${total}`
                  : `第 ${Math.min(current + 1, total)} / ${total} 題`}
              </Text>
              <ProgressDots total={total} current={Math.max(0, current)} />
            </View>
            <View style={{ alignItems: 'flex-end', gap: 4 }}>
              {run.classic && <LivesBar lives={run.classic.lives} cap={run.classic.lifeCap} />}
              <Text
                style={styles.score}
                accessibilityLabel={run.topic ? `答對 ${run.topic.correct} 題` : `${run.score} 分`}
              >
                {run.topic ? `答對 ${run.topic.correct}` : run.score}
                {run.topic ? null : <Text style={styles.scoreUnit}> 分</Text>}
              </Text>
            </View>
          </View>
        )}
        {run.classic && !finished && <FeverBadge level={fever} streak={run.classic.streak} />}
        {err && <Banner kind="error" text={err} />}

        {run.state === 'NEXT_READY' && run.questionIndex === 0 && !result && (
          <View style={styles.ready}>
            <Mascot size={72} />
            <Text style={styles.readyTitle}>準備好就開始</Text>
            <Text style={styles.readyBody}>
              {run.classic
                ? `每 ${run.classic.questionsPerLevel} 題一關，${run.classic.lifeCap} 條命，答錯扣一條。連續答對進入 Fever。`
                : `共 ${total} 題，答對越多星星越多。`}
              按下開始後才會開始計時。
            </Text>
          </View>
        )}

        {run.state === 'QUESTION_OPEN' && question && (
          <QuestionView
            question={question}
            locked={!!result}
            reveal={result?.reveal ?? null}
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
        {run.state === 'REVIVE_OFFER' && run.revive && (
          <View style={styles.revive}>
            <Mascot size={64} mood="sad" />
            <Text style={styles.reviveTitle}>命用完了，要再拚一次嗎？</Text>
            <Text style={styles.reviveBody}>
              用 {run.revive.price ?? 0} 張{names.gems}換回 {run.revive.restoresLives} 條命，這局還能復活{' '}
              {run.revive.remaining} 次。已經入帳的貼紙不會被收回。
            </Text>
            {run.revive.price ? (
              <Button
                label="復活繼續"
                icon="heart"
                onPress={revive}
                busy={busy}
                detail={
                  <View style={styles.costChip}>
                    <ResourceIcon kind="gems" size={18} />
                    <Text style={styles.costChipText}>{run.revive.price}</Text>
                  </View>
                }
              />
            ) : null}
            <Button label="結束看成績" kind="secondary" onPress={finish} busy={busy} />
          </View>
        )}

        {result && question && !finished && (
          <>
            <QuestionView
              question={question}
              locked
              reveal={result.reveal}
              myOptionId={myOption}
              graded={disp.ui.examStamp ? result.correct : null}
              onAnswerOption={() => undefined}
              onAnswerText={() => undefined}
            />
            <ReactionLine
              text={reaction(
                answerCategory(result.correct, run.classic?.streak ?? 0, disp.presentation.feverTiers[0]),
                `${runId}:${run.questionIndex}`,
              )}
              tone={result.correct ? 'good' : 'bad'}
            />
            {result.events.map((e, i) => {
              const text = eventText(disp, e);
              return text ? <Banner key={i} kind="success" text={text} /> : null;
            })}
          </>
        )}
        {run.state === 'REVEAL' && !result && timeUp && <Banner kind="error" text="時間到，這題算答錯" />}

        {run.state === 'FINISHED' && ((run.classic?.levelsCleared ?? 0) > 0 || (run.topic?.stars ?? 0) > 0) && (
          <ReactionLine text={reaction('clear', runId ?? '')} tone="good" />
        )}
        {run.state === 'FINISHED' && (settlement?.awardsUnlocked?.length ?? 0) > 0 && (
          <Banner
            kind="success"
            text={`${reaction('achievement', `${runId ?? ''}:awards`)}：這局解鎖 ${settlement!.awardsUnlocked!.length} 個成就`}
            action={{ label: '去看看', onPress: () => router.push('/achievements') }}
          />
        )}
        {run.state === 'FINISHED' && (
          <Certificate
            heading={disp.ui.reportCard ? '成績單' : '結算'}
            stamp={resultStamp({
              isTopic: run.mode === 'TOPIC',
              stars: run.topic?.stars ?? null,
              levelsCleared: run.classic?.levelsCleared ?? null,
            })}
            big={run.topic ? String(run.topic.correct) : String(run.score)}
            unit={run.topic ? `/ ${run.topic.questionCount} 題` : '分'}
            stars={run.topic ? (run.topic.stars ?? 0) : undefined}
            stats={
              run.classic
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
            emptyRewards={earnedCoins === 0 && !settlement?.xp ? '這局沒有新的獎勵入帳' : undefined}
            note={
              run.classic?.levelProgressCorrect ? (
                <Text style={styles.note}>
                  沒打完的那一關答對 {run.classic.levelProgressCorrect} 題（不算進正式分數）
                </Text>
              ) : null
            }
          >
            {again?.quote ? (
              <Button
                label="再來一局"
                icon="refresh"
                accessibilityHint={`${rematchLabel(names.play_credit, again.quote.cost, again.quote.balance.free + again.quote.balance.reserve)}；點一下立即開始`}
                onPress={playAgain}
                busy={busy}
                detail={
                  <View style={styles.costChip}>
                    <ResourceIcon kind="play_credit" size={18} />
                    <Text style={styles.costChipText}>×{again.quote.cost}</Text>
                  </View>
                }
              />
            ) : again?.err ? (
              <>
                <Banner kind="warn" text={`沒辦法再來一局：${again.err}`} />
                <Button label={`補充${names.play_credit}`} kind="secondary" onPress={() => router.push('/credits')} />
              </>
            ) : null}
            {again?.quote ? (
              <Text style={styles.note}>
                現在有 {again.quote.balance.free + again.quote.balance.reserve} 個{names.play_credit}
              </Text>
            ) : null}
            <Button label="回首頁" kind="secondary" icon="home" onPress={() => router.replace('/')} />
          </Certificate>
        )}
      </Screen>
      <ExamStartOverlay
        visible={stamp}
        onDone={() => {
          setStamp(false);
          void next();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  strip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: palette.navy,
    borderRadius: radius.tile,
    padding: space.md,
  },
  where: { fontFamily: DISPLAY_FONT, color: palette.white, fontSize: font.body },
  score: { fontFamily: DISPLAY_FONT, color: palette.chalk, fontSize: font.title, fontVariant: ['tabular-nums'] },
  scoreUnit: { fontSize: font.small, color: palette.navySoft },
  ready: { alignItems: 'center', gap: space.md, paddingVertical: space.xl },
  readyTitle: { fontFamily: DISPLAY_FONT, fontSize: font.display, color: palette.ink },
  readyBody: { color: palette.inkSoft, fontSize: font.body, textAlign: 'center', lineHeight: 24 },
  revive: {
    alignItems: 'stretch',
    gap: space.md,
    backgroundColor: palette.plaster,
    borderRadius: radius.lg,
    padding: space.xl,
    borderWidth: 1,
    borderColor: palette.line,
  },
  reviveTitle: { fontFamily: DISPLAY_FONT, fontSize: font.title, color: palette.ink, textAlign: 'center' },
  reviveBody: { color: palette.inkSoft, fontSize: font.body, lineHeight: 24, textAlign: 'center' },
  costChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: palette.buzzerDeep,
    borderRadius: radius.pill,
    paddingHorizontal: space.sm,
    paddingVertical: 2,
  },
  costChipText: { color: palette.white, fontFamily: DISPLAY_FONT, fontSize: font.body },
  note: { color: palette.inkSoft, fontSize: font.small, textAlign: 'center' },
});
