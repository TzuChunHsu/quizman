/**
 * Shared stage for solo and multiplayer: right or wrong while playing, the reasons afterwards in 復盤.
 * The component never knows the correct answer before reveal; it only renders what the server sent. Typed
 * answers go through AnswerBar (keyboard, voice, skip).
 * The countdown is drawn from the server-aligned clock; nothing here changes deadlines or scores.
 */
import { stageChrome as ink } from '../lib/stage-chrome';
import { useDisplay } from '../state/display';
import { cue } from '../lib/feedback';
import { countdownCue, sameBeat, stageBeat, stageTime } from '../lib/stage.logic';
import { memo, useEffect, useRef, useState } from 'react';
import { Animated, Keyboard, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { serverClock } from '../lib/api';
import { lengthHintText } from '../lib/ime.logic';
import type { PublicQuestion, Reveal } from '../lib/types';
import { useTextScale } from '../state/text-scale';
import { DISPLAY_FONT, font, usePalette, makeThemedStyles } from '../theme';
import { GOLD, useGameplayReduceMotion } from './play-feedback';
import type { SpeedZone } from '../lib/gameplay-feedback.logic';
import { questionPosition, stageTimerPolicy } from '../lib/play-stage.logic';
import { fitPrompt, fitText, TEXT_ONLY_MAX } from '../lib/stage-fit.logic';
import { AnswerBar } from './answer-bar';
import { BattleQuestion, QuestionCard, TypedQuestion } from './battle-question';
import { useStageViewport } from './StageViewport';

export interface QuestionViewProps {
  streak?: number;
  question: PublicQuestion;
  locked: boolean;
  reveal: Reveal | null;
  myOptionId?: string | null;
  onAnswerOption(optionId: string): void;
  onAnswerText(text: string, pass: boolean): void;
  /** answer-mark shown over the board after judging (solo) */
  graded?: boolean | null;
  total?: number;
  position?: number;
  answerCorrect?: boolean;
  voters?: ReadonlyMap<string, readonly { userId: string; nickname: string; color: string }[]>;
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

/** The timer bar with its own 100 ms clock, isolated from the rest of the question screen. */
export const LiveTimerBar = memo(function LiveTimerBar({
  deadline,
  active,
  limitMs,
  zones,
}: {
  deadline: string | number;
  active: boolean;
  limitMs: number;
  zones?: readonly SpeedZone[];
}) {
  const remaining = useRemaining(deadline, active);
  return <TimerBar remainingMs={remaining} limitMs={limitMs} zones={zones} />;
});

/** The only clock on the stage while a question is open, pinned above the scroll viewport. */
export function QuestionCountdown({ question, zones }: { question: PublicQuestion; zones?: readonly SpeedZone[] }) {
  const styles = useStyles();
  return (
    <View style={styles.timerHud} testID="gameplay-pinned-timer">
      <LiveTimerBar
        key={question.questionId}
        deadline={question.deadlineAt}
        limitMs={question.limitMs}
        zones={zones}
        active
      />
    </View>
  );
}

/** Speed markers represent elapsed time on the remaining-time track. */
export function TimerBar({
  remainingMs,
  limitMs,
  zones = [],
}: {
  remainingMs: number;
  limitMs: number;
  zones?: readonly SpeedZone[];
}) {
  const palette = usePalette();
  const styles = useStyles();
  const { fraction: pct, seconds: sec, urgent, max } = stageTime(remainingMs, limitMs);
  return (
    <View style={styles.timer}>
      <View
        style={styles.timerReadout}
        accessibilityRole="progressbar"
        accessibilityValue={{ min: 0, max, now: sec }}
        accessibilityLabel={`剩下 ${sec} 秒${zones.map((z) => `，${z.elapsedMs / 1000} 秒內加 ${z.bonus} 分`).join('')}`}
      >
        <View style={[styles.trackStack, zones.length > 0 && { paddingTop: 15 }]}>
          <View style={styles.timerTrack}>
            <View
              style={[
                styles.timerFill,
                { width: `${pct * 100}%`, backgroundColor: urgent ? '#FF8768' : palette.chalk },
              ]}
            />
          </View>
          {zones.slice(0, 3).map((zone, index) => {
            const at = (1 - zone.elapsedMs / limitMs) * 100;
            return (
              <View
                key={zone.elapsedMs}
                pointerEvents="none"
                style={[styles.speedMark, index === 0 && styles.speedBest, { right: `${100 - at}%` }]}
              >
                <Text style={styles.speedText}>+{zone.bonus}</Text>
                <View style={styles.speedLine} />
              </View>
            );
          })}
        </View>
        <Text style={[styles.timerNum, urgent && { color: '#FFAA92' }]}>{sec} 秒</Text>
      </View>
    </View>
  );
}

/** One question on the stage. It fills the height its StageViewport leaves and never scrolls. */
export function QuestionView({
  question: q,
  streak = 0,
  locked,
  reveal,
  myOptionId,
  onAnswerOption,
  onAnswerText,
  graded,
  total,
  position,
  answerCorrect = graded ?? undefined,
  voters,
}: QuestionViewProps) {
  const palette = usePalette();
  const styles = useStyles();
  const { running: timing, acceptsAnswer } = stageTimerPolicy({ open: true, locked, revealed: !!reveal });
  const { seconds: beat, expired } = useRemainingBeat(q.deadlineAt, q.limitMs, timing);
  const disabled = !acceptsAnswer || expired;
  const fever = streak >= useDisplay((s) => s.display.presentation.feverTiers[0]);
  const reduce = useGameplayReduceMotion();
  const lastBeat = useRef(beat);
  useEffect(() => {
    const sound = countdownCue(lastBeat.current, beat, locked || !!reveal);
    lastBeat.current = Math.min(lastBeat.current, beat);
    if (sound) cue(sound);
  }, [beat, locked, reveal]);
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
  const boardAccent =
    reveal && answerCorrect !== undefined
      ? answerCorrect
        ? palette.correct
        : palette.wrong
      : fever
        ? ink.gold
        : undefined;
  const hint = q.answerMode === 'TEXT_ENTRY' ? lengthHintText(q.lengthHint) : null;

  // the page never scrolls (battle-question.tsx); what an answer means is told afterwards, in 復盤
  if (!stage?.height || !stageWidth) return <View style={{ flex: 1 }} onLayout={measureWidth} />;
  const shared = {
    question: q,
    position: positionText,
    streak: fever ? streak : undefined,
    accent: boardAccent,
    graded,
  };
  if (q.answerMode === 'MULTIPLE_CHOICE')
    return (
      <View style={{ flex: 1 }} onLayout={measureWidth}>
        <BattleQuestion
          {...shared}
          height={stage.height - 8}
          width={stageWidth}
          scale={textScale}
          disabled={disabled}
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
  // the card takes everything above the answer row, above the keyboard too
  const cardHeight = Math.max(90, stage.height - 52 - 9 - 6);
  const typedBox = {
    width: stageWidth - 28,
    // one line under a picture that the keyboard has made small
    height: q.media ? (cardHeight < 260 ? 26 : 52) : cardHeight - 50,
    max: q.media ? 19 : TEXT_ONLY_MAX,
    min: 13,
    scale: textScale,
  };
  const words = q.promptText ?? '';
  const typed = q.media ? { ...fitText(words, typedBox), text: words } : fitPrompt(words, typedBox);
  return (
    <View style={{ flex: 1 }} onLayout={measureWidth}>
      <TypedQuestion
        card={
          <QuestionCard
            {...shared}
            height={cardHeight}
            width={stageWidth}
            picture={cardHeight - (q.promptText ? typed.lines * typed.line + 16 : 0)}
            prompt={typed}
            live={!reveal}
            onSkip={reveal || disabled ? undefined : pass}
          />
        }
      >
        {reveal ? (
          <View style={styles.typedAnswer}>
            <Text style={styles.answerTag}>正解</Text>
            <Text style={styles.typedOfficial} numberOfLines={2} adjustsFontSizeToFit>
              {reveal.officialAnswer}
            </Text>
          </View>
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

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    trackStack: { flex: 1 },
    timerReadout: { flex: 1, flexDirection: 'row', alignItems: 'flex-end', gap: 5 },
    speedMark: { position: 'absolute', top: 0, alignItems: 'flex-end' },
    speedBest: { transform: [{ scale: 1.15 }] },
    speedLine: { width: 2, height: 16, backgroundColor: palette.boardText },
    speedText: { color: GOLD, fontWeight: '800', fontSize: 10, lineHeight: 12 },
    timerHud: { paddingHorizontal: 2, paddingVertical: 2 },
    timer: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    timerTrack: {
      height: 14,
      backgroundColor: '#0A1322',
      borderRadius: 7,
      overflow: 'hidden',
    },
    timerFill: { height: 14, borderRadius: 7, alignItems: 'flex-end', overflow: 'hidden' },
    timerNum: {
      minWidth: 46,
      textAlign: 'right',
      color: palette.boardText,
      fontFamily: DISPLAY_FONT,
      fontSize: font.lead,
      lineHeight: 21,
      fontVariant: ['tabular-nums'],
    },
    answerTag: {
      color: '#FFFFFF',
      backgroundColor: '#2C8A55',
      fontFamily: DISPLAY_FONT,
      fontSize: 13,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 7,
      overflow: 'hidden',
    },
    typedAnswer: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      height: 52,
      paddingHorizontal: 14,
      borderRadius: 18,
      borderWidth: 2,
      borderColor: '#7BE6A8',
      backgroundColor: '#1C5A3A',
    },
    typedOfficial: { flex: 1, color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 21 },
  }),
);
