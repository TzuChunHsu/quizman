/**
 * Shared question UI for solo and multiplayer (docs/DESIGN_SYSTEM.md §Gameplay). The prompt is written on the
 * chalkboard; multiple-choice options are rows of a computer answer sheet (電腦閱卷卡) whose oval is filled in pencil
 * when chosen; the text answer is written on the answer line of the exam paper.
 *
 * The component never knows the correct answer before reveal; it only renders what the server sent. Text entry:
 * a return press that confirms an IME candidate does not submit (lib/ime.logic.ts), empty input is not a submission.
 * The countdown is drawn from the server-aligned clock; nothing here changes deadlines or scores.
 */
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { useDisplay } from '../state/display';
import { cue } from '../lib/feedback';
import { countdownCue, sameBeat, stageBeat, stageTime } from '../lib/stage.logic';
import { Image } from 'expo-image';
import { memo, useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { serverClock } from '../lib/api';
import { lengthHintText, returnShouldSubmit } from '../lib/ime.logic';
import type { PublicQuestion, Reveal } from '../lib/types';
import { useFont, useTextScale } from '../state/text-scale';
import { DISPLAY_FONT, font, lip, usePalette, makeThemedStyles, radius, space } from '../theme';
import { GradeMark } from './icons';
import { Button } from './ui';
import { useEquippedSprite } from './cosmetic-scenes';
import { GOLD, PlaySprite, useGameplayReduceMotion } from './play-feedback';
import { questionSizing, type SpeedZone } from '../lib/gameplay-feedback.logic';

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
const LiveTimerBar = memo(function LiveTimerBar({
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
  speedZones,
  fastBonus = 0,
  answerCorrect = graded ?? undefined,
  voters,
}: QuestionViewProps) {
  const palette = usePalette();
  const styles = useStyles();
  const answerEffect = useEquippedSprite('answer_effect');
  const timing = !locked && !reveal;
  const { seconds: beat, expired } = useRemainingBeat(q.deadlineAt, q.limitMs, timing);
  const [text, setText] = useState('');
  const lastChange = useRef(0);
  const disabled = locked || !!reveal || expired;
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
  // the answer moment: a tint across the board and a burst word that pops and fades
  const burst = useRef(new Animated.Value(0)).current;
  const verdict = reveal ? answerCorrect : undefined;
  useEffect(() => {
    if (verdict === undefined || reduce) {
      burst.setValue(0);
      return;
    }
    burst.setValue(0);
    const a = Animated.sequence([
      Animated.spring(burst, { toValue: 1, damping: 9, stiffness: 240, useNativeDriver: true, isInteraction: false }),
      Animated.delay(520),
      Animated.timing(burst, { toValue: 2, duration: 320, useNativeDriver: true, isInteraction: false }),
    ]);
    a.start();
    return () => a.stop();
  }, [verdict, reduce, burst, q.questionId]);
  const burstWord =
    verdict === true
      ? fastBonus > 0
        ? `極速答對 +${fastBonus}`
        : streak >= 2
          ? `連對 ${streak}！`
          : '答對！'
      : verdict === false
        ? '可惜！'
        : '';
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
  const layout = questionSizing(
    viewport.height,
    viewport.width - 54,
    stageHeight,
    q.media,
    !!q.promptText,
    viewport.fontScale * textScale,
    q.options?.length ?? 0,
  );
  // one board size for every question, so the stage doesn't jump between short and long prompts
  const boardHeight = Math.round(
    Math.max(Math.min(stageHeight, 166), Math.min(q.media ? 300 : 230, viewport.height * (q.media ? 0.36 : 0.27))),
  );
  const fPrompt = useFont(layout.tight ? 19 : font.title, layout.line);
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
  const positionText = total ? `第 ${position ?? q.questionIndex + 1} / ${total} 題` : `第 ${q.questionIndex + 1} 題`;

  const fBody = useFont(font.body, 24);
  const hint = q.answerMode === 'TEXT_ENTRY' ? lengthHintText(q.lengthHint) : null;

  return (
    <View testID="quiz-stage" style={{ gap: 8, flexGrow: 1 }}>
      <View
        style={[
          styles.board,
          { minHeight: boardHeight, justifyContent: 'center' },
          layout.tight && styles.tightBoard,
          fever && { borderColor: GOLD },
        ]}
      >
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: glow }]} pointerEvents="none">
          <Svg width="100%" height="100%">
            <Defs>
              <RadialGradient id="spot" cx="50%" cy="0%" rx="65%" ry="108%">
                <Stop offset="0" stopColor={fever ? GOLD : '#90B9FF'} stopOpacity={0.25} />
                <Stop offset="1" stopColor={palette.board} stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Rect width="100%" height="100%" fill="url(#spot)" />
          </Svg>
        </Animated.View>
        {reveal ? (
          <Text style={styles.qnum}>{positionText}</Text>
        ) : (
          <LiveTimerBar
            deadline={q.deadlineAt}
            active={timing}
            limitMs={q.limitMs}
            position={positionText}
            zones={speedZones}
          />
        )}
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
              style={{ width: '100%', height: layout.imageHeight, maxHeight: 164 }}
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
        {verdict !== undefined && !reduce ? (
          <>
            <Animated.View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                {
                  backgroundColor: verdict ? 'rgba(46,200,130,0.28)' : 'rgba(229,72,43,0.28)',
                  opacity: burst.interpolate({ inputRange: [0, 1, 2], outputRange: [0, 1, 0] }),
                },
              ]}
            />
            <Animated.View
              pointerEvents="none"
              style={[
                styles.burstWrap,
                {
                  opacity: burst.interpolate({ inputRange: [0, 0.4, 1, 2], outputRange: [0, 1, 1, 0] }),
                  transform: [
                    { scale: burst.interpolate({ inputRange: [0, 1, 2], outputRange: [0.4, 1, 1.25] }) },
                    { rotate: verdict ? '-6deg' : '4deg' },
                  ],
                },
              ]}
            >
              <Text style={[styles.burstText, { color: verdict ? '#FFE27A' : '#FFB4A2' }]}>{burstWord}</Text>
            </Animated.View>
          </>
        ) : null}
      </View>

      {q.answerMode === 'MULTIPLE_CHOICE' && (
        <View style={[styles.sheet, layout.twoColumns && styles.sheetColumns]} accessibilityLabel="選項">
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
                  layout.twoColumns && styles.optionColumn,
                  wrongOption && isMine && !reduce && { transform: [{ translateX: offset }] },
                ]}
              >
                <Pressable
                  testID={`answer-option-${i}`}
                  accessibilityRole="button"
                  accessibilityState={{ disabled, selected: isMine }}
                  accessibilityLabel={`選項 ${KEYS[i]}：${o.text}${reveal && isCorrect ? '，正確答案' : ''}${reveal && isMine && !isCorrect ? '，你的答案' : ''}`}
                  disabled={disabled}
                  onPress={() => onAnswerOption(o.id)}
                  style={({ pressed }) => [
                    styles.option,
                    layout.tight && styles.tightOption,
                    layout.twoColumns && styles.columnOption,
                    tone,
                    pressed && !disabled && styles.optPressed,
                  ]}
                >
                  <View style={[styles.oval, isMine && styles.ovalFilled]}>
                    <Text style={[styles.ovalKey, isMine && { color: palette.white }]}>{KEYS[i]}</Text>
                  </View>
                  <Text style={[styles.optionText, fOption]}>{o.text}</Text>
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
                  ) : null}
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
                      {fastBonus > 0 && <Text style={styles.fast}>⚡ 極速 +{fastBonus}</Text>}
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
            onSubmitEditing={() => {
              if (returnShouldSubmit(text, lastChange.current, Date.now())) onAnswerText(text, false);
            }}
            style={styles.input}
          />
          <View style={styles.answerActions}>
            <Button
              label="送出"
              icon="check"
              compact
              onPress={() => text.trim() && onAnswerText(text, false)}
              disabled={disabled || !text.trim()}
              style={{ flex: 1 }}
            />
            <Button label="跳過" kind="quiet" onPress={() => onAnswerText('', true)} disabled={disabled} />
          </View>
        </View>
      )}

      {reveal && !!(reveal.officialAnswer || reveal.explanation || reveal.source.text) && (
        <View
          style={[
            styles.reveal,
            answerCorrect === true && { borderTopColor: palette.correct },
            answerCorrect === false && { borderTopColor: palette.wrong },
          ]}
        >
          <View style={styles.revealHead}>
            <View style={styles.revealTag}>
              <Text style={styles.revealTagText}>解析</Text>
            </View>
            {answerCorrect !== undefined && (
              <Text style={[styles.revealVerdict, { color: answerCorrect ? '#7FE3B8' : '#FF9C86' }]}>
                {answerCorrect ? '答對了，記得這個重點' : '差一點，這題這樣想'}
              </Text>
            )}
          </View>
          {reveal.officialAnswer ? (
            <View style={styles.answerChip}>
              <Text style={styles.answerChipLabel}>正解</Text>
              <Text style={[styles.answerChipText, fOption]}>{reveal.officialAnswer}</Text>
            </View>
          ) : null}
          {reveal.explanation ? (
            <View style={styles.explainBox}>
              <Text style={[styles.body, fBody]}>{reveal.explanation}</Text>
            </View>
          ) : null}
          {reveal.source.text ? <Text style={styles.source}>資料來源 · {reveal.source.text}</Text> : null}
        </View>
      )}
    </View>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    board: {
      backgroundColor: palette.board,
      borderRadius: radius.tile,
      overflow: 'hidden',
      borderWidth: 1.5,
      borderColor: '#414D69',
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
    voters: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', maxWidth: '40%' },
    columnVoters: { maxWidth: 52 },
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
      color: palette.ink,
      overflow: 'hidden',
      borderRadius: 7,
      backgroundColor: GOLD,
      paddingHorizontal: 6,
      paddingVertical: 2,
      fontSize: 11,
      fontWeight: '900',
    },
    qnum: { color: palette.chalk, fontFamily: DISPLAY_FONT, fontSize: 13 },
    burstWrap: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      alignItems: 'center',
      justifyContent: 'center',
    },
    burstText: {
      fontFamily: DISPLAY_FONT,
      fontSize: 38,
      textShadowColor: '#0A0F1E',
      textShadowRadius: 10,
      textShadowOffset: { width: 0, height: 3 },
    },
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
    sheet: { gap: 8, flexGrow: 1 },
    sheetColumns: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'stretch' },
    optionColumn: { flexBasis: '48%', flexGrow: 1, minWidth: 0 },
    columnOption: { flex: 1, paddingHorizontal: 5, gap: 4 },
    option: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: palette.plaster,
      borderWidth: 1.5,
      borderColor: palette.line,
      borderBottomWidth: 1.5 + lip.md,
      borderRadius: radius.tile,
      paddingVertical: 6,
      paddingHorizontal: 10,
      minHeight: 52,
      flexGrow: 1,
    },
    tightOption: { flexGrow: 1, minHeight: 52, paddingVertical: 4 },
    optPressed: { backgroundColor: palette.navySoft },
    optMine: { borderColor: palette.navy, backgroundColor: palette.navySoft },
    optCorrect: { borderColor: palette.correct, backgroundColor: palette.correctSoft },
    optWrong: { borderColor: palette.wrong, backgroundColor: palette.wrongSoft },
    optDim: { opacity: 0.6 },
    oval: {
      width: 30,
      height: 24,
      borderRadius: 14,
      borderWidth: 2,
      borderColor: palette.buzzer,
      alignItems: 'center',
      justifyContent: 'center',
    },
    ovalFilled: { backgroundColor: '#3B3F45', borderColor: '#3B3F45' },
    ovalKey: { fontFamily: DISPLAY_FONT, color: palette.buzzer, fontSize: font.body },
    optionText: { flex: 1, color: palette.ink },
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
      backgroundColor: '#101D3A',
      borderRadius: radius.lg,
      padding: space.md,
      gap: space.sm,
      borderTopWidth: 4,
      borderTopColor: GOLD,
      borderBottomWidth: 4,
      borderBottomColor: '#060D20',
      shadowColor: '#000',
      shadowOpacity: 0.4,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 5 },
      elevation: 6,
    },
    revealHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    revealTag: { backgroundColor: GOLD, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 2 },
    revealTagText: { color: '#271D0A', fontFamily: DISPLAY_FONT, fontSize: font.small },
    revealVerdict: { flex: 1, fontWeight: '800', fontSize: font.small },
    answerChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      alignSelf: 'flex-start',
      backgroundColor: 'rgba(46,170,120,0.18)',
      borderWidth: 1.5,
      borderColor: '#2EAA78',
      borderRadius: radius.md,
      paddingHorizontal: space.md,
      paddingVertical: 4,
    },
    answerChipLabel: { color: '#7FE3B8', fontWeight: '900', fontSize: font.small },
    answerChipText: { color: '#FFFFFF', fontFamily: DISPLAY_FONT },
    explainBox: { backgroundColor: 'rgba(255,255,255,0.06)', borderRadius: radius.md, padding: space.md },
    body: { lineHeight: 25, color: '#EEF3FF' },
    source: { fontSize: font.small, color: '#9FB0CC' },
  }),
);
