/**
 * Shared stage for solo and multiplayer. Options use equal side space for the letter and result mark.
 * The component never knows the correct answer before reveal; it only renders what the server sent. Text entry:
 * a return press that confirms an IME candidate does not submit (lib/ime.logic.ts), empty input is not a submission.
 * The countdown is drawn from the server-aligned clock; nothing here changes deadlines or scores.
 */
import { STATE_ART } from '../lib/battle-art';
import { stageChrome as ink } from '../lib/stage-chrome';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { useDisplay } from '../state/display';
import { cue } from '../lib/feedback';
import { countdownCue, sameBeat, stageBeat, stageTime } from '../lib/stage.logic';
import { Image } from 'expo-image';
import { memo, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { serverClock } from '../lib/api';
import { lengthHintText, returnShouldSubmit } from '../lib/ime.logic';
import type { PublicQuestion, Reveal } from '../lib/types';
import { useFont, useTextScale } from '../state/text-scale';
import { DISPLAY_FONT, font, lip, usePalette, makeThemedStyles, radius, space } from '../theme';
import { GradeMark } from './icons';
import { Button } from './ui';
import { useEquippedSprite } from './cosmetic-scenes';
import { GOLD, PlaySprite, Pop, useGameplayReduceMotion } from './play-feedback';
import type { SpeedZone } from '../lib/gameplay-feedback.logic';
import { playableQuestionLayout, questionPosition, stageTimerPolicy } from '../lib/play-stage.logic';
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
  timerPinned?: boolean;
  stageHeight?: number;
  speedZones?: readonly SpeedZone[];
  fastBonus?: number;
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

const KEYS = 'ABCD';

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
  stageHeight = 110,
  timerPinned = false,
  speedZones,
  fastBonus = 0,
  answerCorrect = graded ?? undefined,
  voters,
}: QuestionViewProps) {
  const palette = usePalette();
  const styles = useStyles();
  const answerEffect = useEquippedSprite('answer_effect');
  const { running: timing, acceptsAnswer } = stageTimerPolicy({ open: true, locked, revealed: !!reveal });
  const { seconds: beat, expired } = useRemainingBeat(q.deadlineAt, q.limitMs, timing);
  const [text, setText] = useState('');
  const lastChange = useRef(0);
  const disabled = !acceptsAnswer || expired;
  const threshold = useDisplay((s) => s.display.presentation.feverTiers[0]);
  const fever = streak >= threshold;
  const reduce = useGameplayReduceMotion();
  const lastBeat = useRef(beat);
  useEffect(() => {
    const sound = countdownCue(lastBeat.current, beat, locked || !!reveal);
    lastBeat.current = Math.min(lastBeat.current, beat);
    if (sound) cue(sound);
  }, [beat, locked, reveal]);
  const glow = useRef(new Animated.Value(1)).current;
  const stamp = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduce) {
      glow.setValue(1);
      return;
    }
    glow.setValue(0.25);
    const entrance = Animated.timing(glow, { toValue: 1, duration: 340, useNativeDriver: true, isInteraction: false });
    entrance.start();
    return () => entrance.stop();
  }, [glow, reduce, q.questionId, fever]);
  useEffect(() => {
    if (reduce || graded == null) {
      stamp.setValue(1);
      return;
    }
    stamp.setValue(1.26);
    const mark = Animated.spring(stamp, {
      toValue: 1,
      damping: 15,
      stiffness: 260,
      useNativeDriver: true,
      isInteraction: false,
    });
    mark.start();
    return () => mark.stop();
  }, [graded, stamp, reduce, q.questionId]);
  const viewport = useWindowDimensions();
  const textScale = useTextScale();
  const stage = useStageViewport();
  const [stageWidth, setStageWidth] = useState(0);
  const measureWidth = (e: LayoutChangeEvent) => setStageWidth(Math.round(e.nativeEvent.layout.width));
  const layout = playableQuestionLayout({
    height: stage?.height || viewport.height - stageHeight,
    width: Math.min(664, viewport.width - 44),
    media: q.media,
    withPrompt: !!q.promptText,
    fontScale: viewport.fontScale * textScale,
    answerLengths: (q.options ?? []).map((option) => Array.from(option.text).length),
  });
  const fPrompt = useFont(layout.tight ? 19 : font.title, layout.line);
  const columnFont = useFont(layout.columnSize, layout.columnSize === 14 ? 19 : 22);
  const fOption = useFont(layout.tight ? font.body : font.lead, layout.tight ? 21 : 23);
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

  const fBody = useFont(font.body, 24);
  const sendText = (pass = false) => {
    if (disabled || (!pass && !text.trim()) || serverClock.remainingMs(q.deadlineAt) <= 0) return;
    Keyboard.dismiss();
    onAnswerText(pass ? '' : text, pass);
  };
  const boardAccent =
    reveal && answerCorrect !== undefined
      ? answerCorrect
        ? palette.correct
        : palette.wrong
      : fever
        ? ink.gold
        : undefined;
  // after the reveal the picture steps back so the explanation fits on the same screen
  const pictureHeight = Math.round(layout.imageHeight * (reveal ? 0.62 : 1));
  const pictureRatio = q.media && q.media.height > 0 ? q.media.width / q.media.height : 1;
  const answerText = reveal
    ? reveal.officialAnswer || q.options?.find((o) => o.id === reveal.correctOptionId)?.text
    : undefined;
  const hint = q.answerMode === 'TEXT_ENTRY' ? lengthHintText(q.lengthHint) : null;

  // while a question is played the page never scrolls (battle-question.tsx); the scrolling page below is for reading
  if (stage?.fixed) {
    if (!stage.height || !stageWidth) return <View style={{ flex: 1 }} onLayout={measureWidth} />;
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
      height: q.media ? (cardHeight < 260 ? 26 : 52) : cardHeight - 46,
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
              onSkip={reveal || disabled ? undefined : () => sendText(true)}
            />
          }
        >
          {reveal ? (
            <View style={styles.typedAnswer}>
              <Text style={styles.answerTag}>正解</Text>
              <Text style={styles.typedOfficial} numberOfLines={2} adjustsFontSizeToFit>
                {answerText}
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
                onSkip={() => sendText(true)}
              />
            </>
          )}
        </TypedQuestion>
      </View>
    );
  }

  return (
    <View testID="quiz-stage" style={{ gap: 8, flexGrow: 1 }}>
      <View
        style={[
          styles.board,
          // after the reveal the board gives its spare room to the explanation below
          {
            minHeight: reveal && !q.media ? Math.min(96, layout.boardMinimum) : layout.boardMinimum,
            justifyContent: 'center',
          },
          layout.tight && styles.tightBoard,
          boardAccent && { borderColor: boardAccent },
        ]}
      >
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: glow }]} pointerEvents="none">
          <Svg width="100%" height="100%">
            <Defs>
              <RadialGradient id="spot" cx="50%" cy="0%" rx="65%" ry="108%">
                <Stop offset="0" stopColor={boardAccent ?? ink.gold} stopOpacity={0.25} />
                <Stop offset="1" stopColor={ink.panelInset} stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Rect width="100%" height="100%" fill="url(#spot)" />
          </Svg>
        </Animated.View>
        <View style={styles.corner} pointerEvents="none">
          <Text style={styles.qnum}>{positionText}</Text>
        </View>
        <View style={styles.boardMeta}>
          {fever ? (
            <Text style={styles.fever}>{q.categoryLabel ? `連對 ${streak} 題` : `連對 ${streak} 題，手感正燙`}</Text>
          ) : null}
          {q.categoryLabel ? (
            <Text style={styles.category} numberOfLines={1}>
              {q.categoryLabel}
            </Text>
          ) : null}
        </View>
        {!reveal && !timerPinned ? (
          <LiveTimerBar deadline={q.deadlineAt} active={timing} limitMs={q.limitMs} zones={speedZones} />
        ) : null}
        {q.media && (
          <View
            // the frame takes the picture's own shape, so there are no bands beside it
            style={[styles.media, { height: pictureHeight, width: pictureHeight * pictureRatio, maxWidth: '100%' }]}
            testID="question-media"
          >
            <Image
              source={{ uri: q.media.url }}
              cachePolicy="none"
              recyclingKey={q.media.url}
              style={{ width: '100%', height: '100%' }}
              accessibilityLabel={q.media.alt}
              contentFit="contain"
              transition={0}
            />
          </View>
        )}
        {q.promptText ? (
          <Text style={[styles.prompt, fPrompt]} accessibilityRole="header">
            {q.promptText}
          </Text>
        ) : null}
        {hint ? <Text style={styles.hint}>答案 {hint}</Text> : null}
        {graded !== undefined && graded !== null ? (
          <Animated.View
            style={[styles.grade, { transform: [{ scale: stamp }] }]}
            pointerEvents="none"
            accessible
            accessibilityLabel={graded ? '答對了' : '答錯了'}
          >
            <GradeMark ok={graded} size={30} />
          </Animated.View>
        ) : null}
      </View>

      {q.answerMode === 'MULTIPLE_CHOICE' && (
        <View
          style={[
            styles.sheet,
            { minHeight: layout.sheetMinimum },
            layout.twoColumns && styles.sheetColumns,
            reveal && styles.sheetDone,
          ]}
          accessibilityLabel="答案選項"
        >
          {(q.options ?? []).map((o, i) => {
            const isCorrect = reveal?.correctOptionId === o.id;
            const isMine = myOptionId === o.id;
            const people = reveal ? (voters?.get(o.id) ?? []) : [];
            const celebrate = !!reveal && !!answerCorrect && isCorrect && (fastBonus > 0 || fever);
            const tone = reveal
              ? isCorrect
                ? styles.optCorrect
                : isMine
                  ? styles.optWrong
                  : people.length
                    ? styles.optPicked
                    : styles.optDim
              : isMine
                ? styles.optMine
                : null;
            return (
              <Animated.View
                key={o.id}
                style={[
                  layout.twoColumns ? styles.optionColumn : styles.optionRow,
                  reveal && !layout.twoColumns && styles.revealedRow,
                  wrongOption && isMine && !reduce && { transform: [{ translateX: offset }] },
                ]}
              >
                <Pressable
                  testID={`answer-option-${i}`}
                  accessibilityRole="button"
                  accessibilityState={{ disabled, selected: isMine }}
                  accessibilityLabel={`選項 ${KEYS[i]}：${o.text}${reveal && isCorrect ? '，正確答案' : ''}${reveal && isMine && !isCorrect ? '，你的答案' : ''}`}
                  disabled={disabled}
                  onPress={() => {
                    if (serverClock.remainingMs(q.deadlineAt) > 0) onAnswerOption(o.id);
                  }}
                  style={({ pressed }) => [
                    styles.option,
                    layout.twoColumns && styles.columnOption,
                    reveal && !layout.twoColumns && styles.revealedRow,
                    reveal && !layout.twoColumns && !isCorrect && !isMine && !people.length && styles.optionQuiet,
                    tone,
                    pressed && !disabled && styles.optPressed,
                  ]}
                >
                  <View style={[styles.answerLine, layout.twoColumns && styles.compactLine]}>
                    <View style={[styles.oval, layout.twoColumns && styles.columnOval, isMine && styles.ovalFilled]}>
                      <Text style={[styles.ovalKey, isMine && { color: ink.shell }]}>{KEYS[i]}</Text>
                    </View>
                    <Text style={[styles.optionText, fOption, layout.twoColumns && columnFont]}>{o.text}</Text>
                    {reveal && isCorrect ? (
                      <View style={styles.markWrap}>
                        <GradeMark ok size={21} />
                        {!layout.twoColumns && <Text style={styles.markText}>正解</Text>}
                      </View>
                    ) : reveal && isMine ? (
                      <View style={styles.markWrap}>
                        <GradeMark ok={false} size={20} />
                        {!layout.twoColumns && <Text style={styles.markText}>你選的</Text>}
                      </View>
                    ) : isMine && !layout.twoColumns ? (
                      <Text style={styles.locked}>已鎖定</Text>
                    ) : (
                      <View style={layout.twoColumns ? styles.columnSpacer : styles.spacer} />
                    )}
                  </View>
                  {people.length ? (
                    <View
                      style={styles.voters}
                      accessible
                      accessibilityLabel={people.map((p) => p.nickname).join('、')}
                    >
                      {people.map((p) => (
                        <View key={p.userId} style={[styles.voter, { backgroundColor: p.color }]}>
                          <Text
                            style={[styles.voterLabel, layout.twoColumns && { fontSize: 11 }]}
                            numberOfLines={1}
                            allowFontScaling={false}
                          >
                            {p.nickname}
                          </Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                  {celebrate ? (
                    <View style={styles.spark} pointerEvents="none">
                      <PlaySprite kind="spark" size={50} custom={answerEffect} />
                    </View>
                  ) : null}
                </Pressable>
              </Animated.View>
            );
          })}
        </View>
      )}

      {q.answerMode === 'TEXT_ENTRY' && !reveal && (
        <View style={styles.answerPaper}>
          <Text style={styles.answerLabel}>答：</Text>
          <TextInput
            value={text}
            onChangeText={(v) => {
              lastChange.current = Date.now();
              setText(v);
            }}
            editable={!disabled}
            placeholder="寫下你的答案"
            placeholderTextColor={palette.inkSoft}
            maxLength={64}
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="done"
            submitBehavior="submit"
            accessibilityLabel="答案"
            onFocus={() => stage?.setAnswerFocused(true)}
            onBlur={() => stage?.setAnswerFocused(false)}
            onSubmitEditing={() => {
              if (returnShouldSubmit(text, lastChange.current, Date.now())) sendText();
            }}
            style={styles.input}
          />
          <View style={styles.answerActions}>
            <Button
              label="送出"
              compact
              onPress={() => sendText()}
              disabled={disabled || !text.trim()}
              style={{ flex: 1 }}
            />
            <Button label="跳過" kind="quiet" onPress={() => sendText(true)} disabled={disabled} />
          </View>
        </View>
      )}

      {reveal && !!(answerText || reveal.explanation || reveal.source.text || answerCorrect !== undefined) && (
        <View style={styles.reveal}>
          <View
            style={[
              styles.revealHead,
              answerCorrect === true ? styles.headWin : answerCorrect === false && styles.headMiss,
            ]}
          >
            <Image source={STATE_ART.corgiPeek} style={styles.peek} contentFit="contain" accessible={false} />
            <Text style={styles.revealTitle} accessibilityRole="header">
              解題關鍵
            </Text>
            {answerCorrect !== undefined && (
              <Pop event={answerCorrect ? q.questionId : undefined}>
                <Text style={styles.verdict}>
                  {answerCorrect ? (fastBonus > 0 ? `答對！快答 +${fastBonus}` : '答對！') : '這題沒拿到'}
                </Text>
              </Pop>
            )}
          </View>
          <View style={styles.note}>
            {answerText ? (
              <View style={styles.answerLineUp}>
                <Text style={styles.answerTag}>正解</Text>
                <Text style={styles.official}>{answerText}</Text>
              </View>
            ) : null}
            {reveal.explanation ? <Text style={[styles.body, fBody]}>{reveal.explanation}</Text> : null}
            {reveal.source.text ? <Text style={styles.source}>資料來源：{reveal.source.text}</Text> : null}
          </View>
        </View>
      )}
    </View>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    board: {
      backgroundColor: '#14294F',
      borderRadius: 20,
      overflow: 'hidden',
      borderWidth: 2.5,
      borderColor: '#4A6EB0',
      padding: 12,
      gap: 6,
    },
    tightBoard: { padding: 8, gap: 4 },
    boardMeta: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      alignItems: 'center',
      gap: 9,
      minHeight: 18,
      paddingLeft: 92,
      paddingRight: 34,
    },
    fever: {
      color: '#4A2300',
      backgroundColor: '#FFC02E',
      fontFamily: DISPLAY_FONT,
      fontSize: 13,
      paddingHorizontal: 9,
      paddingVertical: 2,
      borderRadius: 9,
      overflow: 'hidden',
    },
    trackStack: { flex: 1 },
    timerReadout: { flex: 1, flexDirection: 'row', alignItems: 'flex-end', gap: 5 },
    speedMark: { position: 'absolute', top: 0, alignItems: 'flex-end' },
    speedBest: { transform: [{ scale: 1.15 }] },
    speedLine: { width: 2, height: 16, backgroundColor: palette.boardText },
    speedText: { color: GOLD, fontWeight: '800', fontSize: 10, lineHeight: 12 },
    voters: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 4, maxWidth: '100%' },
    voter: {
      maxWidth: '100%',
      borderRadius: 9,
      borderWidth: 1.5,
      borderColor: '#FFFFFFCC',
      paddingHorizontal: 8,
      paddingVertical: 1,
    },
    voterLabel: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
    spark: { position: 'absolute', right: 8, top: -14, flexDirection: 'row', alignItems: 'center' },
    corner: {
      position: 'absolute',
      left: 0,
      top: 0,
      paddingHorizontal: 12,
      paddingVertical: 4,
      borderBottomRightRadius: 14,
      backgroundColor: '#3D5C96',
    },
    qnum: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 14, lineHeight: 18 },
    category: {
      flexShrink: 1,
      color: palette.boardText,
      fontSize: font.caption,
      borderWidth: 1,
      borderColor: 'rgba(243,241,231,0.5)',
      borderRadius: radius.sm,
      paddingHorizontal: 6,
      paddingVertical: 1,
    },
    media: { alignSelf: 'center', borderRadius: 14, overflow: 'hidden', backgroundColor: '#FFFFFF' },
    prompt: { fontFamily: DISPLAY_FONT, color: '#FFFFFF', textAlign: 'center' },
    hint: { color: palette.chalk, fontSize: font.small },
    grade: { position: 'absolute', right: 8, top: 3, transform: [{ rotate: '-8deg' }] },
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
    sheet: { flex: 1, flexBasis: 'auto', gap: 10, paddingBottom: 8 },
    sheetDone: { flex: 0, minHeight: 0 },
    sheetColumns: { flexDirection: 'row', flexWrap: 'wrap', alignContent: 'stretch' },
    optionColumn: { flexBasis: '47%', flexGrow: 1, minWidth: 0, minHeight: 52 },
    optionRow: { flex: 1, minHeight: 58 },
    // Let vote markers expand the scrollable result instead of clipping two-line answers.
    revealedRow: { flexBasis: 'auto', flexGrow: 0, minHeight: 0 },
    optionQuiet: { paddingVertical: 4 },
    columnOption: { paddingHorizontal: 6, paddingVertical: 4, minHeight: 56 },
    option: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
      backgroundColor: '#28477F',
      borderWidth: 2,
      borderColor: '#5B86D6',
      borderRadius: 18,
      paddingVertical: 10,
      paddingHorizontal: 12,
      minHeight: 56,
    },
    answerLine: { width: '100%', flexDirection: 'row', alignItems: 'center', gap: 8 },
    compactLine: { gap: 6 },
    spacer: { width: 30 },
    columnSpacer: { width: 20 },
    optPressed: { transform: [{ scale: 0.98 }], backgroundColor: '#35589A' },
    optMine: { backgroundColor: '#C98200', borderColor: '#FFE08A' },
    optCorrect: { backgroundColor: '#1E8A4C', borderColor: '#7BE6A8' },
    optWrong: { backgroundColor: '#B7331F', borderColor: '#FF9A86' },
    optPicked: { backgroundColor: '#22365A', borderColor: '#5F7DAE' },
    optDim: { opacity: 0.45 },
    oval: {
      width: 32,
      height: 32,
      borderRadius: 11,
      backgroundColor: '#122549',
      alignItems: 'center',
      justifyContent: 'center',
    },
    columnOval: { width: 24, height: 26, borderRadius: 8 },
    ovalFilled: { backgroundColor: '#FFFFFF' },
    ovalKey: { fontFamily: DISPLAY_FONT, color: '#FFD04F', fontSize: font.body },
    optionText: {
      flex: 1,
      color: '#FFFFFF',
      fontFamily: DISPLAY_FONT,
      textAlign: 'center',
      textAlignVertical: 'center',
    },
    markWrap: { alignItems: 'center' },
    markText: { color: '#FFFFFF', fontSize: font.caption, fontWeight: '800' },
    locked: { color: '#FFFFFF', fontWeight: '800', fontSize: font.small },
    answerPaper: {
      backgroundColor: palette.plaster,
      borderRadius: radius.plate,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.sm,
      padding: space.md,
      gap: space.sm,
    },
    answerLabel: { fontFamily: DISPLAY_FONT, color: palette.buzzer, fontSize: font.body },
    input: {
      borderBottomWidth: 2,
      borderBottomColor: palette.navy,
      paddingVertical: space.sm,
      paddingHorizontal: space.xs,
      fontSize: font.title,
      color: palette.ink,
      minHeight: 52,
    },
    answerActions: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
    reveal: {
      borderRadius: 18,
      overflow: 'hidden',
      borderWidth: 2,
      borderColor: '#E7D3A4',
      backgroundColor: '#FFF8E6',
    },
    revealHead: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      minHeight: 44,
      paddingHorizontal: 12,
      backgroundColor: '#4A6EB0',
    },
    headWin: { backgroundColor: '#2C8A55' },
    headMiss: { backgroundColor: '#B8573F' },
    peek: { width: 46, height: 40, alignSelf: 'flex-end' },
    revealTitle: { flex: 1, color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: font.lead },
    verdict: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: font.body },
    note: { paddingHorizontal: 14, paddingVertical: 12, gap: 8 },
    answerLineUp: { flexDirection: 'row', alignItems: 'center', gap: 8 },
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
      height: 72,
      paddingHorizontal: 14,
      borderRadius: 18,
      borderWidth: 2,
      borderColor: '#7BE6A8',
      backgroundColor: '#1C5A3A',
    },
    typedOfficial: { flex: 1, color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 24 },
    official: { flex: 1, color: '#2A2118', fontFamily: DISPLAY_FONT, fontSize: 23, lineHeight: 30 },
    body: { color: '#3D3226' },
    source: { fontSize: font.caption, color: '#7A6A52' },
  }),
);
