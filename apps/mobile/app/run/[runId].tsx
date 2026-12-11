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
  PaperSheet,
  ProgressDots,
  RedStamp,
} from '../../src/components/campus';
import { QuestionView } from '../../src/components/QuestionView';
import { Banner, Body, Button, Card, Screen, Stamp, Title } from '../../src/components/ui';
import { api, errorText, newKey, serverClock } from '../../src/lib/api';
import { feverLevel, rematchLabel, resultStamp } from '../../src/lib/campus.logic';
import { cue } from '../../src/lib/feedback';
import { amount, eventText, isFever } from '../../src/lib/remote-config.logic';
import { createRun, entryQuote, type EntryQuote } from '../../src/lib/solo';
import type { PublicQuestion, Reveal, RunDto } from '../../src/lib/types';
import { useDisplay } from '../../src/state/display';
import { colors, font, space } from '../../src/theme';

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
}

export default function RunScreen() {
  const disp = useDisplay((x) => x.display);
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
    return <Screen>{loadErr ? <ErrorView text={loadErr} onRetry={() => void load()} /> : <LoadingView />}</Screen>;

  const earnedCoins =
    (settlement?.firstClearCoins ?? 0) +
    (settlement?.firstThreeStarCoins ?? 0) +
    (run.mode === 'CLASSIC' ? checkpointCoins : 0);
  const total = run.classic ? run.classic.questionsPerLevel : (run.topic?.questionCount ?? 10);
  const current = run.classic ? run.classic.indexInLevel : (run.topic?.answered ?? 0) - (result ? 1 : 0);
  const fever = run.classic ? feverLevel(run.classic.streak, disp.presentation.feverTiers) : 0;

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: run.state === 'FINISHED' || run.state === 'CANCELLED' ? '已交卷' : '作答中' }} />
      <Screen>
        {/* status strip: where am I, lives, score — text, not only colour */}
        <View style={styles.strip}>
          <View style={{ gap: 4, flex: 1 }}>
            <Text style={styles.where}>
              {run.classic
                ? `第 ${run.classic.level} 關 · ${Math.min(run.classic.indexInLevel + 1, total)}/${total}`
                : `第 ${Math.min(current + 1, total)}/${total} 題`}
            </Text>
            <ProgressDots total={total} current={Math.max(0, current)} />
          </View>
          <View style={{ alignItems: 'flex-end', gap: 4 }}>
            {run.classic && <LivesBar lives={run.classic.lives} cap={run.classic.lifeCap} />}
            <Text style={styles.score}>{run.topic ? `答對 ${run.topic.correct}` : `${run.score} 分`}</Text>
          </View>
        </View>
        {run.classic && <FeverBadge level={fever} streak={run.classic.streak} />}
        {err && <Banner kind="error" text={err} />}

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
        {result && question && (
          <>
            {disp.ui.examStamp && <Stamp ok={result.correct} />}
            <QuestionView
              question={question}
              locked
              reveal={result.reveal}
              myOptionId={myOption}
              onAnswerOption={() => undefined}
              onAnswerText={() => undefined}
            />
            {result.events.map((e, i) => {
              const text = eventText(disp, e);
              return text ? <Banner key={i} kind="success" text={text} /> : null;
            })}
          </>
        )}
        {run.state === 'REVEAL' && !result && timeUp && <Banner kind="error" text="⏰ 時間到，這題視為答錯" />}
        {(run.state === 'NEXT_READY' || run.state === 'REVEAL') && (
          <Button
            label={run.questionIndex === 0 && !result ? '開始作答' : '下一題'}
            onPress={start}
            busy={busy || stamp}
          />
        )}

        {run.state === 'REVIVE_OFFER' && run.revive && (
          <PaperSheet>
            <Title>要再戰一次嗎？</Title>
            <Body>
              花費 {amount(disp, 'gems', run.revive.price ?? 0)} {names.gems}，恢復 {run.revive.restoresLives} 條命
            </Body>
            <Body muted>
              本局還可復活 {run.revive.remaining} 次。復活不會改變里程碑獎勵規則，也不會追回已入帳的貼紙。
            </Body>
            {run.revive.price ? (
              <Button label={`${amount(disp, 'gems', run.revive.price)} 復活`} onPress={revive} busy={busy} />
            ) : null}
            <Button label="交卷結算" kind="secondary" onPress={finish} busy={busy} />
          </PaperSheet>
        )}

        {run.state === 'FINISHED' && (
          <PaperSheet>
            <View style={styles.reportHead}>
              <Title>{disp.ui.reportCard ? '成績單' : '結算'}</Title>
              <RedStamp
                text={resultStamp({
                  isTopic: run.mode === 'TOPIC',
                  stars: run.topic?.stars ?? null,
                  levelsCleared: run.classic?.levelsCleared ?? null,
                })}
                size={font.body + 2}
              />
            </View>
            {run.topic ? (
              <>
                <Text style={styles.bigScore}>
                  {run.topic.correct}
                  <Text style={styles.outOf}> / {run.topic.questionCount}</Text>
                </Text>
                <Text style={styles.stars} accessibilityLabel={`${run.topic.stars ?? 0} 星`}>
                  {'★'.repeat(run.topic.stars ?? 0)}
                  {'☆'.repeat(3 - (run.topic.stars ?? 0))}
                </Text>
              </>
            ) : (
              <>
                <Text style={styles.bigScore}>
                  {run.score}
                  <Text style={styles.outOf}> 分</Text>
                </Text>
                <Body>
                  通過 {run.classic?.levelsCleared ?? 0} 關・答對 {run.correct} 題
                  {run.classic?.revivesUsed ? `・復活 ${run.classic.revivesUsed} 次` : ''}
                </Body>
                {!!run.classic?.levelProgressCorrect && (
                  <Body muted>未完成的關卡答對 {run.classic.levelProgressCorrect} 題（不計入正式分數）</Body>
                )}
              </>
            )}
            <View style={styles.rewards}>
              <Text style={styles.rewardTitle}>獎勵明細</Text>
              {checkpointCoins > 0 && run.mode === 'CLASSIC' && (
                <Body>
                  ✓ 里程碑 {amount(disp, 'coins', checkpointCoins)} {names.coins}
                </Body>
              )}
              {!!settlement?.firstClearCoins && (
                <Body>
                  ✓ 首次通關 {amount(disp, 'coins', settlement.firstClearCoins)} {names.coins}
                </Body>
              )}
              {!!settlement?.firstThreeStarCoins && (
                <Body>
                  ✓ 首次三星 {amount(disp, 'coins', settlement.firstThreeStarCoins)} {names.coins}
                </Body>
              )}
              {!!settlement?.xp && <Body>✓ 經驗值 {settlement.xp} XP</Body>}
              {earnedCoins === 0 && !settlement?.xp && <Body muted>本局沒有新的獎勵入帳。</Body>}
            </View>
            {again?.quote ? (
              <Button
                label={rematchLabel(
                  names.play_credit,
                  again.quote.cost,
                  again.quote.balance.free + again.quote.balance.reserve,
                )}
                accessibilityHint={`點一下立即使用 ${again.quote.cost} ${names.play_credit} 開始新的一局`}
                onPress={playAgain}
                busy={busy}
              />
            ) : again?.err ? (
              <>
                <Body muted>無法再來一局：{again.err}</Body>
                <Button label={`補充${names.play_credit}`} kind="secondary" onPress={() => router.push('/credits')} />
              </>
            ) : null}
            <Button label="回首頁" kind="secondary" onPress={() => router.replace('/')} />
          </PaperSheet>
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
    backgroundColor: colors.white,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.rule,
    padding: space.md,
  },
  where: { fontWeight: '800', color: colors.ink },
  score: { fontWeight: '900', color: colors.red, fontSize: font.body + 2 },
  reportHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  bigScore: { fontSize: 44, fontWeight: '900', color: colors.red },
  outOf: { fontSize: font.title, color: colors.inkMuted, fontWeight: '700' },
  stars: { fontSize: 28, color: colors.gold, letterSpacing: 4 },
  rewards: { gap: 4, borderTopWidth: 1, borderTopColor: colors.rule, paddingTop: space.sm },
  rewardTitle: { fontWeight: '800', color: colors.ink },
});
