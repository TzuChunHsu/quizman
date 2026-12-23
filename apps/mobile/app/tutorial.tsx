/**
 * 新手教學 (KI-UX-01, T03-10): a free practice for guests and anyone who wants a refresher. It runs entirely on the
 * phone with the practice questions in lib/tutorial.logic.ts: no server calls, no play credits, no score, no
 * rewards, nothing recorded. It uses the real answer sheet (QuestionView), so what is learned here is what the
 * formal game looks like.
 */
import { Stack, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useHideAppTabs } from '../src/components/app-navigation-shell';
import { CorgiArt } from '../src/components/campus';
import { QuestionCountdown, QuestionView } from '../src/components/QuestionView';
import { StageViewport } from '../src/components/StageViewport';
import { Certificate } from '../src/components/results';
import { Button, Screen } from '../src/components/ui';
import { judgeStep, TUTORIAL_LIMIT_MS, TUTORIAL_STEPS, type TutorialStep } from '../src/lib/tutorial.logic';
import type { PublicQuestion, Reveal } from '../src/lib/types';
import { useDisplay } from '../src/state/display';
import { useSession } from '../src/state/session';
import { DISPLAY_FONT, font, lip, makeThemedStyles, radius, space } from '../src/theme';

interface Result {
  correct: boolean;
  timeUp: boolean;
  optionId: string | null;
}

function toQuestion(step: TutorialStep, index: number, opensAt: number): PublicQuestion {
  return {
    questionId: step.id,
    variantId: step.id,
    questionIndex: index,
    answerMode: step.kind === 'choice' ? 'MULTIPLE_CHOICE' : 'TEXT_ENTRY',
    promptType: 'TEXT',
    promptText: step.prompt,
    categoryLabel: '新手練習',
    ...(step.kind === 'choice' ? { options: step.options } : {}),
    ...(step.kind === 'text' ? { lengthHint: { kind: 'exact' as const, min: 3, max: 3 } } : {}),
    opensAt,
    deadlineAt: opensAt + TUTORIAL_LIMIT_MS,
    limitMs: TUTORIAL_LIMIT_MS,
  };
}

function toReveal(step: TutorialStep): Reveal {
  return {
    correctOptionId: step.kind === 'choice' ? step.correctId : null,
    officialAnswer:
      step.kind === 'text'
        ? (step.accepted[0] ?? null)
        : (step.options.find((o) => o.id === step.correctId)?.text ?? null),
    explanation: step.explanation,
    source: { text: '考考你遊戲規則', url: null },
  };
}

export default function Tutorial() {
  const styles = useStyles();
  const router = useRouter();
  const guest = useSession((x) => !!x.me?.isGuest);
  const credit = useDisplay((x) => x.display.resources.displayNames.play_credit);
  const [index, setIndex] = useState(-1); // -1 intro, 0..n-1 questions, n done
  const [opensAt, setOpensAt] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [score, setScore] = useState(0);
  const n = TUTORIAL_STEPS.length;
  const step = index >= 0 && index < n ? TUTORIAL_STEPS[index] : null;
  useHideAppTabs(step !== null);
  const question = useMemo(() => (step ? toQuestion(step, index, opensAt) : null), [step, index, opensAt]);

  // running out of time only shows the answer; nothing is lost in practice
  useEffect(() => {
    if (!step || result) return;
    const t = setTimeout(
      () => setResult({ correct: false, timeUp: true, optionId: null }),
      Math.max(0, opensAt + TUTORIAL_LIMIT_MS - Date.now()),
    );
    return () => clearTimeout(t);
  }, [step, result, opensAt]);

  const open = (i: number) => {
    setIndex(i);
    setResult(null);
    setOpensAt(Date.now());
  };
  const answer = (a: { optionId?: string; text?: string }) => {
    if (!step || result) return;
    const correct = judgeStep(step, a);
    if (correct) setScore((s) => s + 1);
    setResult({ correct, timeUp: false, optionId: a.optionId ?? null });
  };

  const footer =
    index < 0 ? (
      <View style={styles.introButtons}>
        <Button label="開始練習" onPress={() => open(0)} />
        <Button
          label="略過教學"
          kind="quiet"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        />
      </View>
    ) : step && result ? (
      <Button
        label={index + 1 < n ? '下一題' : '看練習回顧'}
        onPress={() => (index + 1 < n ? open(index + 1) : setIndex(n))}
      />
    ) : undefined;

  if (step && question)
    return (
      <Screen scroll={false} edges={['bottom']}>
        <Stack.Screen options={{ title: '新手教學' }} />
        <StageViewport
          fixed
          pageKey={step.id}
          keyboardHud={<QuestionCountdown question={question} />}
          hud={
            <>
              <View style={styles.tip} accessibilityRole="text">
                <CorgiArt pose="tutorialPointing" size={56} />
                <Text style={styles.tipText} accessibilityLiveRegion="polite">
                  {result
                    ? result.timeUp
                      ? '時間到！練習不會扣分，正式挑戰會算答錯。'
                      : step.explanation
                    : step.lesson}
                </Text>
              </View>
              <View style={result ? { opacity: 0 } : null}>
                <QuestionCountdown question={question} />
              </View>
            </>
          }
          footer={<View style={styles.foot}>{result ? footer : null}</View>}
        >
          <QuestionView
            key={step.id}
            total={n}
            question={question}
            locked={!!result}
            reveal={result ? toReveal(step) : null}
            myOptionId={result?.optionId ?? null}
            graded={result ? result.correct : null}
            onAnswerOption={(id) => answer({ optionId: id })}
            onAnswerText={(text, pass) => answer(pass ? { text: '' } : { text })}
          />
        </StageViewport>
      </Screen>
    );

  return (
    <Screen footer={footer}>
      <Stack.Screen options={{ title: '新手教學' }} />
      {index < 0 && (
        <>
          <View style={styles.intro}>
            <CorgiArt pose="tutorialWelcome" size={140} />
            <Text style={styles.introTitle}>先練習五題</Text>
            <Text style={styles.introBody}>
              先試試選擇題和打字快答。練習不花{credit}
              、不計戰績、不發獎勵，隨時可以略過或再看一次。
            </Text>
          </View>
          <View style={styles.steps}>
            {['點選項就送出', '答完馬上看到正解', '打字題也可以用說的'].map((t, i) => (
              <View key={t} style={styles.stepRow}>
                <Text style={styles.stepNo}>{i + 1}</Text>
                <Text style={styles.stepText}>{t}</Text>
              </View>
            ))}
          </View>
        </>
      )}

      {index >= n && (
        <Certificate
          heading="練習結束"
          stamp="完成"
          big={`${score}`}
          unit={`/ ${n} 題`}
          stats={[
            { label: '答對', value: `${score}` },
            { label: '練習題', value: `${n}` },
          ]}
          rewards={[]}
          emptyRewards="練習不發獎勵，也不計戰績。"
        >
          <Button label="去玩經典闖關" onPress={() => router.replace('/classic')} />
          {guest ? <Button label="找朋友開房" kind="secondary" onPress={() => router.replace('/room')} /> : null}
          <Button label="再練一次" kind="quiet" onPress={() => (setScore(0), open(0))} />
        </Certificate>
      )}
    </Screen>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    intro: { alignItems: 'center', gap: space.sm, paddingTop: space.lg },
    introButtons: { gap: space.sm },
    introTitle: { fontFamily: DISPLAY_FONT, fontSize: font.display - 4, color: palette.navy },
    introBody: { color: palette.ink, fontSize: font.body, lineHeight: font.body * 1.6, textAlign: 'center' },
    steps: {
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.sm,
      padding: space.md,
      gap: space.sm,
    },
    stepRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    stepNo: {
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: palette.navyFill,
      color: palette.white,
      textAlign: 'center',
      lineHeight: 28,
      fontFamily: DISPLAY_FONT,
      fontSize: font.body,
      overflow: 'hidden',
    },
    stepText: { color: palette.ink, fontSize: font.body, fontWeight: '700', flex: 1 },
    foot: { minHeight: 58, justifyContent: 'center' },
    tip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      backgroundColor: palette.corgiSoft,
      borderRadius: radius.md,
      padding: space.sm,
      borderLeftWidth: 4,
      borderLeftColor: palette.corgi,
    },
    tipText: { color: palette.ink, fontSize: font.small, lineHeight: font.small * 1.5, flex: 1, fontWeight: '700' },
  }),
);
