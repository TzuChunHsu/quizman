/**
 * Shared stage for solo and multiplayer: right or wrong while playing, the reasons afterwards in 復盤.
 * The component never knows the correct answer before reveal; it only renders what the server sent. Typed
 * answers go through AnswerBar (keyboard, voice, skip).
 * The countdown is drawn from the server-aligned clock; nothing here changes deadlines or scores.
 */
import { useDisplay } from '../state/display';
import { cue, lightHaptic } from '../lib/feedback';
import { countdownCue, sameBeat, stageBeat } from '../lib/stage.logic';
import { useEffect, useRef, useState } from 'react';
import { Animated, Keyboard, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { serverClock } from '../lib/api';
import { lengthHintText } from '../lib/ime.logic';
import type { PublicQuestion, Reveal } from '../lib/types';
import { useTextScale } from '../state/text-scale';
import { DISPLAY_FONT } from '../theme';
import { useGameplayReduceMotion } from './play-feedback';
import { questionPosition, stageTimerPolicy } from '../lib/play-stage.logic';
import { CORNER, fitPrompt, fitText, PROMPT_SIDE, TEXT_ONLY_MAX } from '../lib/stage-fit.logic';
import { AnswerBar } from './answer-bar';
import { CorrectBurst } from './correct-burst';
import { BattleQuestion, QuestionBoard, TypedQuestion, type Voter } from './battle-question';
import { CutPanel, LeanTag } from './block';
import { useStageViewport } from './StageViewport';

export interface QuestionViewProps {
  streak?: number;
  question: PublicQuestion;
  locked: boolean;
  missed?: 'PASS' | 'TIMEOUT';
  multiplier?: number;
  reveal: Reveal | null;
  myOptionId?: string | null;
  onAnswerOption(optionId: string): void;
  onAnswerText(text: string, pass: boolean): void;
  /** answer-mark shown over the board after judging (solo) */
  graded?: boolean | null;
  /** Explicitly true only for a fresh competitive reveal; absent preserves the solo animation. */
  answerBurst?: boolean;
  total?: number;
  position?: number;
  voters?: ReadonlyMap<string, readonly Voter[]>;
  /** the last question: its closing seconds are a heartbeat instead of a tick */
  finale?: boolean;
}

export function useRemaining(deadline: string | number, active: boolean) {
  const [ms, setMs] = useState(() => serverClock.remainingMs(deadline));
  useEffect(() => {
    setMs(serverClock.remainingMs(deadline));
    if (!active) return;
    if (serverClock.remainingMs(deadline) <= 0) return;
    const t = setInterval(() => {
      const left = serverClock.remainingMs(deadline);
      setMs(left);
      if (left <= 0) clearInterval(t);
    }, 100);
    return () => clearInterval(t);
  }, [deadline, active]);
  return ms;
}

/**
 * The whole second left and whether time is up, re-rendering only when either changes (about once a second), so
 * the question, options and answer input are not redrawn by the 100 ms countdown.
 */
export function useRemainingBeat(deadline: string | number, limitMs: number, active: boolean) {
  const [beat, setBeat] = useState(() => stageBeat(serverClock.remainingMs(deadline), limitMs));
  useEffect(() => {
    const update = () => {
      const next = stageBeat(serverClock.remainingMs(deadline), limitMs);
      setBeat((prev) => (sameBeat(prev, next) ? prev : next));
      return next;
    };
    if (update().expired || !active) return;
    const t = setInterval(() => {
      if (update().expired) clearInterval(t);
    }, 100);
    return () => clearInterval(t);
  }, [deadline, limitMs, active]);
  return beat;
}

/** One question on the stage. It fills the height its StageViewport leaves and never scrolls. */
export function QuestionView({
  question: q,
  streak = 0,
  locked,
  missed,
  multiplier,
  reveal,
  myOptionId,
  onAnswerOption,
  onAnswerText,
  graded,
  answerBurst,
  total,
  position,
  voters,
  finale = false,
}: QuestionViewProps) {
  const { running: timing, acceptsAnswer } = stageTimerPolicy({ open: true, locked, revealed: !!reveal });
  const { seconds: beat, expired } = useRemainingBeat(q.deadlineAt, q.limitMs, timing);
  const disabled = !acceptsAnswer || expired;
  const fever = streak >= useDisplay((s) => s.display.presentation.feverTiers[0]);
  const reduce = useGameplayReduceMotion();
  const lastBeat = useRef(beat);
  useEffect(() => {
    const sound = countdownCue(lastBeat.current, beat, locked || !!reveal, finale);
    lastBeat.current = Math.min(lastBeat.current, beat);
    if (sound) cue(sound);
    if (sound === 'countdown_tick' && !reduce) lightHaptic();
  }, [beat, finale, locked, reveal, reduce]);
  const textScale = useTextScale();
  const stage = useStageViewport();
  const [stageWidth, setStageWidth] = useState(0);
  const measureWidth = (e: LayoutChangeEvent) => setStageWidth(Math.round(e.nativeEvent.layout.width));
  const offset = useRef(new Animated.Value(0)).current;
  const wrongOption = !!reveal && !!myOptionId && myOptionId !== reveal.correctOptionId;
  useEffect(() => {
    offset.setValue(0);
    if (reduce || !wrongOption) return;
    const shake = Animated.sequence(
      [-4, 4, -3, 3, 0].map((toValue) =>
        Animated.timing(offset, { toValue, duration: 40, useNativeDriver: true, isInteraction: false }),
      ),
    );
    shake.start();
    return () => shake.stop();
  }, [offset, reduce, wrongOption]);
  const positionText = questionPosition(q.questionIndex, position, total);
  const pass = () => {
    if (disabled || serverClock.remainingMs(q.deadlineAt) <= 0) return;
    Keyboard.dismiss();
    onAnswerText('', true);
  };
  const hint = q.answerMode === 'TEXT_ENTRY' ? lengthHintText(q.lengthHint) : null;

  // the page never scrolls (battle-question.tsx); what an answer means is told afterwards, in 復盤
  if (!stage?.height || !stageWidth) return <View style={{ flex: 1 }} onLayout={measureWidth} />;
  const shared = {
    question: q,
    position: positionText,
    missed,
    multiplier,
    streak: fever ? streak : undefined,
    graded,
  };
  if (q.answerMode === 'MULTIPLE_CHOICE')
    return (
      <View style={{ flex: 1 }} onLayout={measureWidth}>
        <BattleQuestion
          {...shared}
          height={stage.height}
          width={stageWidth}
          scale={textScale}
          disabled={disabled}
          answerBurst={answerBurst}
          correctOptionId={reveal ? reveal.correctOptionId : undefined}
          myOptionId={myOptionId}
          voters={voters}
          shake={offset}
          onPick={(id) => {
            if (serverClock.remainingMs(q.deadlineAt) > 0) onAnswerOption(id);
          }}
        />
      </View>
    );
  // the board takes everything above the answer row, above the keyboard too
  const boardHeight = Math.max(90, stage.height - 66);
  const typedBox = {
    width: stageWidth - 2 * PROMPT_SIDE,
    // one line under a picture that the keyboard has made small
    height: q.media ? (boardHeight < 260 ? 26 : 52) : boardHeight - CORNER - 8,
    max: q.media ? 21 : TEXT_ONLY_MAX,
    min: 13,
    scale: textScale,
  };
  const words = q.promptText ?? '';
  const typed = q.media ? { ...fitText(words, typedBox), text: words } : fitPrompt(words, typedBox);
  return (
    <View style={{ flex: 1 }} onLayout={measureWidth}>
      <TypedQuestion
        board={
          <QuestionBoard
            {...shared}
            height={boardHeight}
            width={stageWidth}
            picture={boardHeight - (q.promptText ? typed.lines * typed.line + 16 : 0)}
            prompt={typed}
            live={!reveal}
            showBurst={answerBurst === undefined}
            onSkip={reveal || disabled ? undefined : pass}
          />
        }
      >
        {reveal ? (
          <CutPanel tone="green" gold cut={12} lip={5} style={styles.typedAnswer}>
            <LeanTag text="正解" tone="gold" size={15} />
            <Text style={styles.typedOfficial} numberOfLines={2} adjustsFontSizeToFit>
              {reveal.officialAnswer}
            </Text>
            {answerBurst === true && graded === true ? <CorrectBurst placement="left" size={76} /> : null}
          </CutPanel>
        ) : (
          <>
            <AnswerBar
              turn={q.questionId}
              disabled={disabled}
              placeholder={locked ? '已送出' : hint ? `答案 ${hint}` : '寫下你的答案'}
              maxLength={64}
              canSend={(value) => !!value.trim() && serverClock.remainingMs(q.deadlineAt) > 0}
              onSend={(value) => {
                Keyboard.dismiss();
                onAnswerText(value, false);
              }}
              onSkip={pass}
            />
          </>
        )}
      </TypedQuestion>
    </View>
  );
}

const styles = StyleSheet.create({
  typedAnswer: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 62, paddingVertical: 4 },
  typedOfficial: { flex: 1, color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 21 },
});
