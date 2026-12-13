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
import { useReducedMotion } from 'react-native-reanimated';
import { useSession } from '../state/session';
import { useDisplay } from '../state/display';
import { cue } from '../lib/feedback';
import { countdownCue, stageTime } from '../lib/stage.logic';
import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { serverClock } from '../lib/api';
import { lengthHintText, returnShouldSubmit } from '../lib/ime.logic';
import type { PublicQuestion, Reveal } from '../lib/types';
import { useFont } from '../state/text-scale';
import { DISPLAY_FONT, font, lip, usePalette, makeThemedStyles, radius, space } from '../theme';
import { GradeMark, Icon } from './icons';
import { Button } from './ui';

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

/** A continuous light strip, with a numeric time and a non-flashing urgency cue. */
export function TimerBar({ remainingMs, limitMs }: { remainingMs: number; limitMs: number }) {
  const palette = usePalette();
  const styles = useStyles();
  const { fraction: pct, seconds: sec, urgent, max } = stageTime(remainingMs, limitMs);
  return (
    <View
      style={styles.timer}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max, now: sec }}
      accessibilityLabel={`剩下 ${sec} 秒`}
    >
      <Icon name="clock" size={18} color={urgent ? palette.chalk : palette.boardText} />
      <View style={styles.timerTrack}>
        <View
          style={[styles.timerFill, { width: `${pct * 100}%`, backgroundColor: urgent ? '#FF8768' : palette.chalk }]}
        >
          {pct > 0 && <View style={styles.tip} />}
        </View>
      </View>
      <Text style={[styles.timerNum, urgent && { color: palette.chalk }]}>{sec}</Text>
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
}: QuestionViewProps) {
  const palette = usePalette();
  const styles = useStyles();
  const remaining = useRemaining(q.deadlineAt, !locked && !reveal);
  const [text, setText] = useState('');
  const lastChange = useRef(0);
  const disabled = locked || !!reveal || remaining <= 0;
  const threshold = useDisplay((s) => s.display.presentation.feverTiers[0]);
  const fever = streak >= threshold;
  const systemReduce = useReducedMotion();
  const appReduce = useSession((s) => !!s.settings.reduceMotion);
  const reduce = systemReduce || appReduce;
  const beat = stageTime(remaining, q.limitMs).seconds;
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
  const fPrompt = useFont(font.title, 32);
  const fOption = useFont(font.lead, 25);
  const fBody = useFont(font.body, 24);
  const hint = q.answerMode === 'TEXT_ENTRY' ? lengthHintText(q.lengthHint) : null;

  return (
    <View style={{ gap: space.md }}>
      <View style={[styles.board, fever && { borderColor: palette.chalk }]}>
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: glow }]} pointerEvents="none">
          <Svg width="100%" height="100%">
            <Defs>
              <RadialGradient id="spot" cx="50%" cy="0%" rx="65%" ry="108%">
                <Stop offset="0" stopColor={fever ? palette.chalk : '#90B9FF'} stopOpacity={0.25} />
                <Stop offset="1" stopColor={palette.board} stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Rect width="100%" height="100%" fill="url(#spot)" />
          </Svg>
        </Animated.View>
        {!reveal ? <TimerBar remainingMs={remaining} limitMs={q.limitMs} /> : null}
        <View style={styles.boardHead}>
          <Text style={styles.qnum}>第 {q.questionIndex + 1} 題</Text>
          {fever && (
            <Text accessibilityLiveRegion="polite" style={styles.qnum}>
              Fever · 連對 {streak} 題
            </Text>
          )}
          {q.categoryLabel ? <Text style={styles.category}>{q.categoryLabel}</Text> : null}
        </View>
        {q.media && (
          <View style={styles.media}>
            <Image
              source={{ uri: q.media.url }}
              cachePolicy="none"
              recyclingKey={q.media.url}
              style={{ width: '100%', aspectRatio: q.media.width / q.media.height }}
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
            <GradeMark ok={graded} size={64} />
          </Animated.View>
        ) : null}
      </View>

      {q.answerMode === 'MULTIPLE_CHOICE' && (
        <View style={styles.sheet} accessibilityLabel="答案卡">
          {(q.options ?? []).map((o, i) => {
            const isCorrect = reveal?.correctOptionId === o.id;
            const isMine = myOptionId === o.id;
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
              <Pressable
                key={o.id}
                accessibilityRole="button"
                accessibilityState={{ disabled, selected: isMine }}
                accessibilityLabel={`選項 ${KEYS[i]}：${o.text}${reveal && isCorrect ? '，正確答案' : ''}${reveal && isMine && !isCorrect ? '，你的答案' : ''}`}
                disabled={disabled}
                onPress={() => onAnswerOption(o.id)}
                style={({ pressed }) => [styles.option, tone, pressed && !disabled && styles.optPressed]}
              >
                <View style={[styles.oval, isMine && styles.ovalFilled]}>
                  <Text style={[styles.ovalKey, isMine && { color: palette.white }]}>{KEYS[i]}</Text>
                </View>
                <Text style={[styles.optionText, fOption]}>{o.text}</Text>
                {reveal && isCorrect ? (
                  <View style={styles.markWrap}>
                    <GradeMark ok size={30} />
                    <Text style={[styles.markText, { color: palette.correct }]}>正解</Text>
                  </View>
                ) : reveal && isMine ? (
                  <View style={styles.markWrap}>
                    <GradeMark ok={false} size={26} />
                    <Text style={[styles.markText, { color: palette.wrong }]}>你選的</Text>
                  </View>
                ) : isMine ? (
                  <Text style={styles.locked}>已劃記</Text>
                ) : null}
              </Pressable>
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

      {reveal && (
        <View style={styles.reveal}>
          <Text style={styles.revealTitle}>解析</Text>
          {reveal.officialAnswer ? (
            <Text style={[styles.official, fOption]}>
              正解 <Text style={{ fontFamily: DISPLAY_FONT, color: palette.buzzer }}>{reveal.officialAnswer}</Text>
            </Text>
          ) : null}
          {reveal.explanation ? <Text style={[styles.body, fBody]}>{reveal.explanation}</Text> : null}
          {reveal.source.text ? <Text style={styles.source}>出處：{reveal.source.text}</Text> : null}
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
      padding: space.lg,
      gap: space.sm,
      minHeight: 160,
    },
    boardHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
    qnum: { color: palette.chalk, fontFamily: DISPLAY_FONT, fontSize: font.body },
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
    grade: { position: 'absolute', right: space.md, bottom: space.sm, transform: [{ rotate: '-8deg' }] },
    timer: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    timerTrack: {
      flex: 1,
      height: 8,
      backgroundColor: 'rgba(243,241,231,0.18)',
      borderRadius: 4,
      overflow: 'hidden',
    },
    tip: { backgroundColor: '#FFF5DF', width: 4, height: 8, borderRadius: 3 },
    timerFill: { height: 8, borderRadius: 4, alignItems: 'flex-end', overflow: 'hidden' },
    timerNum: {
      minWidth: 30,
      textAlign: 'right',
      color: palette.boardText,
      fontFamily: DISPLAY_FONT,
      fontSize: font.title,
      fontVariant: ['tabular-nums'],
    },
    sheet: { gap: space.sm },
    option: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      backgroundColor: palette.plaster,
      borderWidth: 1.5,
      borderColor: palette.line,
      borderBottomWidth: 1.5 + lip.md,
      borderRadius: radius.tile,
      paddingVertical: space.md,
      paddingHorizontal: space.md,
      minHeight: 62,
    },
    optPressed: { borderBottomWidth: 1.5, marginTop: lip.md, backgroundColor: palette.navySoft },
    optMine: { borderColor: palette.navy, backgroundColor: palette.navySoft },
    optCorrect: { borderColor: palette.correct, backgroundColor: palette.correctSoft },
    optWrong: { borderColor: palette.wrong, backgroundColor: palette.wrongSoft },
    optDim: { opacity: 0.6 },
    oval: {
      width: 40,
      height: 28,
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
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      padding: space.md,
      paddingLeft: space.lg,
      gap: space.xs,
      borderLeftWidth: 5,
      borderLeftColor: palette.buzzer,
      borderWidth: 1,
      borderColor: palette.line,
    },
    revealTitle: { color: palette.buzzer, fontFamily: DISPLAY_FONT, fontSize: font.body },
    official: { color: palette.ink, fontWeight: '700' },
    body: { color: palette.ink },
    source: { fontSize: font.small, color: palette.inkSoft },
  }),
);
