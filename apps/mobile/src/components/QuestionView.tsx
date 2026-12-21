/**
 * Shared stage for solo and multiplayer. Options use equal side space for the letter and result mark.
 * The component never knows the correct answer before reveal; it only renders what the server sent. Text entry:
 * a return press that confirms an IME candidate does not submit (lib/ime.logic.ts), empty input is not a submission.
 * The countdown is drawn from the server-aligned clock; nothing here changes deadlines or scores.
 */
import { stageChrome as ink } from '../lib/stage-chrome';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { useDisplay } from '../state/display';
import { cue } from '../lib/feedback';
import { countdownCue, sameBeat, stageBeat, stageTime } from '../lib/stage.logic';
import { Image } from 'expo-image';
import { memo, useEffect, useRef, useState } from 'react';
import { Animated, Keyboard, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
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
  position,
  zones,
}: {
  deadline: string | number;
  active: boolean;
  limitMs: number;
  position: string;
  zones?: readonly SpeedZone[];
}) {
  const remaining = useRemaining(deadline, active);
  return <TimerBar remainingMs={remaining} limitMs={limitMs} position={position} zones={zones} />;
});

/** The only clock on the stage while a question is open, pinned above the scroll viewport. */
export function QuestionCountdown({
  question,
  position,
  total,
  zones,
}: {
  question: PublicQuestion;
  position?: number;
  total?: number;
  zones?: readonly SpeedZone[];
}) {
  const styles = useStyles();
  return (
    <View style={styles.timerHud} testID="gameplay-pinned-timer">
      <LiveTimerBar
        key={question.questionId}
        deadline={question.deadlineAt}
        limitMs={question.limitMs}
        position={questionPosition(question.questionIndex, position, total)}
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
  position,
  zones = [],
}: {
  remainingMs: number;
  limitMs: number;
  position: string;
  zones?: readonly SpeedZone[];
}) {
  const palette = usePalette();
  const styles = useStyles();
  const { fraction: pct, seconds: sec, urgent, max } = stageTime(remainingMs, limitMs);
  return (
    <View style={styles.timer}>
      <Text style={styles.qnum}>{position}</Text>
      <View
        style={styles.timerReadout}
        accessibilityRole="progressbar"
        accessibilityValue={{ min: 0, max, now: sec }}
        accessibilityLabel={`剩下 ${sec} 秒${zones.map((z) => `，${z.elapsedMs / 1000} 秒內加 ${z.bonus} 分`).join('')}`}
      >
        <View style={[styles.trackStack, zones.length > 0 && { paddingTop: 12 }]}>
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
              <View key={zone.elapsedMs} pointerEvents="none" style={[styles.speedMark, { right: `${100 - at}%` }]}>
                <Text style={styles.speedText}>
                  {index === 0 ? '⚡' : ''}+{zone.bonus}
                </Text>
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
  const layout = playableQuestionLayout({
    height: stage?.height || viewport.height - stageHeight,
    width: Math.min(664, viewport.width - 44),
    media: q.media,
    withPrompt: !!q.promptText,
    fontScale: viewport.fontScale * textScale,
    answerLengths: (q.options ?? []).map((option) => Array.from(option.text).length),
  });
  const fPrompt = useFont(layout.tight ? 19 : font.title, layout.line);
  const columnFont = useFont(14, 19);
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
  const hint = q.answerMode === 'TEXT_ENTRY' ? lengthHintText(q.lengthHint) : null;

  return (
    <View testID="quiz-stage" style={{ gap: 8, flexGrow: 1 }}>
      <View
        style={[
          styles.board,
          { minHeight: layout.boardMinimum, justifyContent: 'center' },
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
        {reveal ? (
          <Text style={styles.qnum}>{positionText}</Text>
        ) : !timerPinned ? (
          <LiveTimerBar
            deadline={q.deadlineAt}
            active={timing}
            limitMs={q.limitMs}
            position={positionText}
            zones={speedZones}
          />
        ) : null}
        {!!(fever || q.categoryLabel) && (
          <View style={styles.boardMeta}>
            {fever ? <Text style={styles.fever}>Fever · 連對 {streak} 題</Text> : null}
            {q.categoryLabel ? <Text style={styles.category}>{q.categoryLabel}</Text> : null}
          </View>
        )}
        {q.media && (
          <View style={styles.media} testID="question-media">
            <Image
              source={{ uri: q.media.url }}
              cachePolicy="none"
              recyclingKey={q.media.url}
              style={{ width: '100%', height: layout.imageHeight, maxHeight: 180 }}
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
          style={[styles.sheet, { minHeight: layout.sheetMinimum }, layout.twoColumns && styles.sheetColumns]}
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
                    reveal && styles.revealedRow,
                    tone,
                    pressed && !disabled && styles.optPressed,
                  ]}
                >
                  <View style={[styles.answerLine, layout.twoColumns && styles.compactLine]}>
                    <View style={[styles.oval, layout.twoColumns && styles.columnOval, isMine && styles.ovalFilled]}>
                      <Text style={[styles.ovalKey, isMine && { color: ink.shell }]}>{KEYS[i]}</Text>
                    </View>
                    <Text
                      numberOfLines={2}
                      ellipsizeMode="tail"
                      style={[styles.optionText, fOption, layout.twoColumns && columnFont]}
                    >
                      {o.text}
                    </Text>
                    {reveal && isCorrect ? (
                      <View style={styles.markWrap}>
                        <GradeMark ok size={21} />
                        {!layout.twoColumns && <Text style={[styles.markText, { color: palette.correct }]}>正解</Text>}
                      </View>
                    ) : reveal && isMine ? (
                      <View style={styles.markWrap}>
                        <GradeMark ok={false} size={20} />
                        {!layout.twoColumns && <Text style={[styles.markText, { color: palette.wrong }]}>你選的</Text>}
                      </View>
                    ) : isMine && !layout.twoColumns ? (
                      <Text style={styles.locked}>已鎖定</Text>
                    ) : (
                      <View style={layout.twoColumns ? styles.columnSpacer : styles.spacer} />
                    )}
                  </View>
                  {people.length ? (
                    <View
                      style={[styles.voters, layout.twoColumns && styles.columnVoters]}
                      accessible
                      accessibilityLabel={people.map((p) => p.nickname).join('、')}
                    >
                      {people.map((p) => (
                        <View
                          key={p.userId}
                          style={[styles.voter, layout.twoColumns && styles.columnVoter, { backgroundColor: p.color }]}
                        >
                          <Text style={styles.voterLabel}>{Array.from(p.nickname)[0]}</Text>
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
              icon="check"
              compact
              onPress={() => sendText()}
              disabled={disabled || !text.trim()}
              style={{ flex: 1 }}
            />
            <Button label="跳過" kind="quiet" onPress={() => sendText(true)} disabled={disabled} />
          </View>
        </View>
      )}

      {reveal &&
        !!(reveal.officialAnswer || reveal.explanation || reveal.source.text || answerCorrect !== undefined) && (
          <View style={[styles.reveal, answerCorrect === true && styles.revealWin]}>
            <View style={styles.revealHeader}>
              <Text style={styles.revealTitle} accessibilityRole="header">
                解題關鍵
              </Text>
              {fastBonus > 0 ? <Text style={styles.fast}>速度加成 +{fastBonus}</Text> : null}
              {answerCorrect !== undefined && (
                <Pop event={answerCorrect ? q.questionId : undefined}>
                  <Text style={[styles.verdict, answerCorrect ? styles.verdictWin : styles.verdictMiss]}>
                    {answerCorrect ? '答對了' : '未答對'}
                  </Text>
                </Pop>
              )}
            </View>
            {reveal.officialAnswer ? (
              <View style={styles.answerHighlight}>
                <Text style={styles.answerEyebrow}>正確答案</Text>
                <Text style={[styles.official, fOption]}>{reveal.officialAnswer}</Text>
              </View>
            ) : null}
            {reveal.explanation ? <Text style={[styles.body, fBody]}>{reveal.explanation}</Text> : null}
            {reveal.source.text ? <Text style={styles.source}>資料來源 · {reveal.source.text}</Text> : null}
          </View>
        )}
    </View>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    board: {
      backgroundColor: ink.panelInset,
      borderRadius: radius.tile,
      overflow: 'hidden',
      borderWidth: 1.5,
      borderColor: ink.seam,
      padding: 10,
      gap: 6,
    },
    tightBoard: { padding: 8, gap: 4 },
    boardMeta: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 5 },
    fever: { color: GOLD, fontSize: 11, fontWeight: '800' },
    trackStack: { flex: 1 },
    timerReadout: { flex: 1, flexDirection: 'row', alignItems: 'flex-end', gap: 5 },
    speedMark: { position: 'absolute', bottom: 0, alignItems: 'flex-end' },
    speedLine: { width: 1, height: 6, backgroundColor: palette.boardText },
    speedText: { color: GOLD, fontWeight: '800', fontSize: 9, lineHeight: 11 },
    voters: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', maxWidth: '100%' },
    columnVoters: { maxWidth: 96 },
    voter: {
      width: 21,
      height: 21,
      borderRadius: 11,
      borderWidth: 1,
      borderColor: palette.white,
      alignItems: 'center',
      justifyContent: 'center',
      marginLeft: -3,
    },
    columnVoter: { width: 16, height: 16, borderRadius: 8 },
    voterLabel: { color: palette.white, fontSize: 11, fontWeight: '800' },
    spark: { position: 'absolute', right: 8, top: -14, flexDirection: 'row', alignItems: 'center' },
    fast: {
      color: ink.shell,
      overflow: 'hidden',
      borderRadius: 7,
      backgroundColor: GOLD,
      paddingHorizontal: 6,
      paddingVertical: 2,
      fontSize: 11,
      fontWeight: '900',
    },
    qnum: { color: palette.chalk, fontFamily: DISPLAY_FONT, fontSize: 13 },
    category: {
      color: palette.boardText,
      fontSize: font.caption,
      borderWidth: 1,
      borderColor: 'rgba(243,241,231,0.5)',
      borderRadius: radius.sm,
      paddingHorizontal: 6,
      paddingVertical: 1,
    },
    media: { borderRadius: radius.md, overflow: 'hidden', backgroundColor: palette.plaster },
    prompt: { fontFamily: DISPLAY_FONT, color: palette.boardText },
    hint: { color: palette.chalk, fontSize: font.small },
    grade: { position: 'absolute', right: 8, top: 3, transform: [{ rotate: '-8deg' }] },
    timerHud: {
      backgroundColor: ink.panelInset,
      borderColor: ink.seam,
      borderWidth: 1,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: radius.md,
    },
    timer: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    timerTrack: {
      height: 6,
      backgroundColor: 'rgba(243,241,231,0.18)',
      borderRadius: 4,
      overflow: 'hidden',
    },
    timerFill: { height: 6, borderRadius: 4, alignItems: 'flex-end', overflow: 'hidden' },
    timerNum: {
      minWidth: 46,
      textAlign: 'right',
      color: palette.boardText,
      fontFamily: DISPLAY_FONT,
      fontSize: font.body,
      lineHeight: 19,
      fontVariant: ['tabular-nums'],
    },
    sheet: { flex: 1, flexBasis: 'auto', gap: 10, paddingBottom: 8 },
    sheetColumns: { flexDirection: 'row', flexWrap: 'wrap', alignContent: 'stretch' },
    optionColumn: { flexBasis: '47%', flexGrow: 1, minWidth: 0, minHeight: 52 },
    optionRow: { flex: 1, minHeight: 72 },
    // Let vote markers expand the scrollable result instead of clipping two-line answers.
    revealedRow: { flexBasis: 'auto' },
    columnOption: { paddingHorizontal: 4, paddingVertical: 4, minHeight: 52 },
    option: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
      backgroundColor: ink.panel,
      borderWidth: 1.5,
      borderColor: ink.seam,
      borderBottomWidth: 3.5,
      borderBottomColor: '#0A111D',
      borderRadius: radius.tile,
      paddingVertical: 12,
      paddingHorizontal: 14,
      minHeight: 72,
    },
    answerLine: { width: '100%', flexDirection: 'row', alignItems: 'center', gap: 8 },
    compactLine: { gap: 2 },
    spacer: { width: 30 },
    columnSpacer: { width: 20 },
    optPressed: { backgroundColor: ink.selected, borderColor: ink.gold },
    optMine: { backgroundColor: ink.selected, borderColor: ink.gold },
    optCorrect: { borderColor: palette.correct, backgroundColor: palette.correctSoft },
    optWrong: { borderColor: palette.wrong, backgroundColor: palette.wrongSoft },
    optDim: { opacity: 0.6 },
    oval: {
      width: 30,
      height: 24,
      borderRadius: 14,
      borderWidth: 2,
      borderColor: ink.gold,
      backgroundColor: ink.panelInset,
      alignItems: 'center',
      justifyContent: 'center',
    },
    columnOval: { width: 20, height: 22 },
    ovalFilled: { backgroundColor: ink.gold, borderColor: ink.gold },
    ovalKey: { fontFamily: DISPLAY_FONT, color: ink.gold, fontSize: font.body },
    optionText: { flex: 1, color: ink.ink, textAlign: 'center', textAlignVertical: 'center' },
    markWrap: { alignItems: 'center' },
    markText: { fontSize: font.caption, fontWeight: '800' },
    locked: { color: palette.navy, fontWeight: '800', fontSize: font.small },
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
      backgroundColor: ink.panel,
      borderRadius: radius.tile,
      padding: space.md,
      paddingLeft: space.lg,
      gap: space.xs,
      borderTopWidth: 3,
      borderTopColor: ink.gold,
      borderWidth: 1,
      borderColor: ink.seam,
    },
    revealWin: { borderTopColor: palette.correct },
    revealHeader: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 6,
    },
    verdict: { fontWeight: '800', paddingVertical: 3, paddingHorizontal: 8, borderRadius: 6, overflow: 'hidden' },
    verdictWin: { color: palette.correct, backgroundColor: palette.correctSoft },
    verdictMiss: { color: palette.wrong, backgroundColor: palette.wrongSoft },
    answerHighlight: {
      alignSelf: 'stretch',
      paddingVertical: 8,
      paddingHorizontal: 10,
      gap: 3,
      borderRadius: 8,
      backgroundColor: ink.panelInset,
    },
    answerEyebrow: { color: ink.gold, fontSize: font.caption, fontWeight: '700' },
    revealTitle: { color: ink.gold, fontFamily: DISPLAY_FONT, fontSize: font.body },
    official: { color: ink.ink, fontWeight: '700' },
    body: { lineHeight: 25, color: ink.ink },
    source: { fontSize: font.small, color: ink.soft },
  }),
);
