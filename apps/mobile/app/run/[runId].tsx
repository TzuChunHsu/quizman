/**
 * Solo run: NEXT_READY → open → answer (server judges) → reveal → … → revive offer / result.
 * Revision numbers guard every transition; answers carry a requestId so a retry never double-submits.
 */
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Text } from 'react-native';
import { QuestionView } from '../../src/components/QuestionView';
import { Banner, Body, Button, Card, Row, Screen, Stamp, Title } from '../../src/components/ui';
import { api, errorText, newKey } from '../../src/lib/api';
import { cue } from '../../src/lib/feedback';
import type { PublicQuestion, Reveal, RunDto } from '../../src/lib/types';
import { colors } from '../../src/theme';

interface AnswerResult {
  correct: boolean;
  reveal: Reveal;
  run: RunDto;
  events: { type: string; [k: string]: unknown }[];
}

export default function RunScreen() {
  const { runId } = useLocalSearchParams<{ runId: string }>();
  const router = useRouter();
  const [run, setRun] = useState<RunDto | null>(null);
  const [question, setQuestion] = useState<PublicQuestion | null>(null);
  const [result, setResult] = useState<AnswerResult | null>(null);
  const [myOption, setMyOption] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [settlement, setSettlement] = useState<Record<string, unknown> | null>(null);
  const finishKey = useRef(newKey());
  const reviveKey = useRef(newKey());

  const load = useCallback(async () => {
    try {
      const r = await api<{ run: RunDto; question: PublicQuestion | null }>(`/v1/solo/runs/${runId}`);
      setRun(r.run);
      setQuestion(r.question);
    } catch (e) {
      setErr(errorText(e));
    }
  }, [runId]);
  useEffect(() => {
    void load();
  }, [load]);

  const next = async () => {
    if (!run) return;
    setBusy(true);
    setResult(null);
    setMyOption(null);
    try {
      const r = await api<{ run: RunDto; question: PublicQuestion }>(`/v1/solo/runs/${runId}/next`, {
        method: 'POST',
        body: { expectedRevision: run.revision },
      });
      setRun(r.run);
      setQuestion(r.question);
    } catch (e) {
      setErr(errorText(e));
      await load();
    } finally {
      setBusy(false);
    }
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
      });
      setResult(r);
      setRun(r.run);
      cue(r.correct ? 'correct' : 'wrong');
      if (r.run.classic && r.run.classic.streak >= 3 && r.correct) cue('fever');
    } catch (e) {
      setErr(errorText(e)); // INVALID_ANSWER_PAYLOAD (e.g. empty text): question stays open
    }
  };

  const finish = async () => {
    if (!run) return;
    setBusy(true);
    try {
      const r = await api<{ run: RunDto; settlement: Record<string, unknown> | null }>(
        `/v1/solo/runs/${runId}/finish`,
        { method: 'POST', body: { expectedRevision: run.revision }, idempotencyKey: finishKey.current },
      );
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
        body: { expectedRevision: run.revision, price: run.revive.price },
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

  if (!run) return <Screen>{err ? <Banner kind="error" text={err} /> : <Body>載入中…</Body>}</Screen>;

  return (
    <Screen>
      <Row style={{ justifyContent: 'space-between' }}>
        <Text style={{ fontWeight: '800', color: colors.ink }}>
          {run.classic
            ? `第 ${run.classic.level} 關 · ${run.classic.indexInLevel + 1}/${run.classic.questionsPerLevel}`
            : `${(run.topic?.answered ?? 0) + (result ? 0 : 1)}/${run.topic?.questionCount}`}
        </Text>
        {run.classic && (
          <Text accessibilityLabel={`剩餘 ${run.classic.lives} 條命`}>
            {'❤️'.repeat(run.classic.lives)}
            {'🤍'.repeat(Math.max(0, run.classic.lifeCap - run.classic.lives))}
          </Text>
        )}
        <Text style={{ fontWeight: '800', color: colors.red }}>{run.score} 分</Text>
      </Row>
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
          onAnswerText={(text, pass) => void submit(pass ? { action: 'PASS' } : { action: 'SUBMIT', answerText: text })}
        />
      )}
      {result && question && (
        <>
          <Stamp ok={result.correct} />
          <QuestionView
            question={question}
            locked
            reveal={result.reveal}
            myOptionId={myOption}
            onAnswerOption={() => undefined}
            onAnswerText={() => undefined}
          />
          {result.events.map((e, i) => (
            <Banner
              key={i}
              kind="success"
              text={
                e.type === 'CHECKPOINT'
                  ? `寶箱！+${String(e.coins ?? 0)} 金幣`
                  : e.type === 'LEVEL_CLEARED'
                    ? '過關！'
                    : e.type
              }
            />
          ))}
        </>
      )}
      {run.state === 'NEXT_READY' && (
        <Button label={run.questionIndex === 0 && !result ? '開始作答' : '下一題'} onPress={next} busy={busy} />
      )}

      {run.state === 'REVIVE_OFFER' && run.revive && (
        <Card>
          <Title>要再戰一次嗎？</Title>
          <Body>
            花費 💎 {run.revive.price} 恢復 {run.revive.restoresLives} 條命（剩餘 {run.revive.remaining} 次）
          </Body>
          {run.revive.price ? <Button label={`💎 ${run.revive.price} 復活`} onPress={revive} busy={busy} /> : null}
          <Button label="交卷結算" kind="secondary" onPress={finish} busy={busy} />
        </Card>
      )}

      {run.state === 'FINISHED' && (
        <Card>
          <Title>成績單</Title>
          <Body>
            總分 {run.score}　答對 {run.correct}
          </Body>
          {run.topic && <Body>{'⭐'.repeat(run.topic.stars ?? 0)}</Body>}
          {settlement && <Body muted>{JSON.stringify(settlement)}</Body>}
          <Button label="回首頁" onPress={() => router.replace('/')} />
        </Card>
      )}
    </Screen>
  );
}
