/**
 * Shared question UI for solo and multiplayer: prompt (text/image), MC options or text input, server-aligned timer.
 * The component never knows the correct answer before reveal; it only renders what the server sent.
 * Text entry: IME composition is respected (submit only on explicit action), empty input is not a submission.
 */
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { serverClock } from '../lib/api';
import type { PublicQuestion, Reveal } from '../lib/types';
import { useFont } from '../state/text-scale';
import { colors, font, radius, space } from '../theme';
import { Button } from './ui';

export interface QuestionViewProps {
  question: PublicQuestion;
  locked: boolean;
  reveal: Reveal | null;
  myOptionId?: string | null;
  onAnswerOption(optionId: string): void;
  onAnswerText(text: string, pass: boolean): void;
}

export function useRemaining(deadline: string | number, active: boolean) {
  const [ms, setMs] = useState(() => serverClock.remainingMs(deadline));
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setMs(serverClock.remainingMs(deadline)), 100);
    return () => clearInterval(t);
  }, [deadline, active]);
  return ms;
}

export function TimerBar({ remainingMs, limitMs }: { remainingMs: number; limitMs: number }) {
  const pct = Math.max(0, Math.min(1, remainingMs / limitMs));
  const urgent = remainingMs < 5000;
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: Math.round(limitMs / 1000), now: Math.ceil(remainingMs / 1000) }}
      accessibilityLabel={`剩餘 ${Math.ceil(remainingMs / 1000)} 秒`}
    >
      <View style={styles.timerTrack}>
        <View
          style={[styles.timerFill, { width: `${pct * 100}%`, backgroundColor: urgent ? colors.red : colors.chalk }]}
        />
      </View>
      <Text style={[styles.timerText, urgent && { color: colors.red }]}>{Math.ceil(remainingMs / 1000)} 秒</Text>
    </View>
  );
}

export function QuestionView({
  question: q,
  locked,
  reveal,
  myOptionId,
  onAnswerOption,
  onAnswerText,
}: QuestionViewProps) {
  const remaining = useRemaining(q.deadlineAt, !locked && !reveal);
  const [text, setText] = useState('');
  const disabled = locked || !!reveal || remaining <= 0;
  const fPrompt = useFont(font.title - 2, 30);
  const fBody = useFont(font.body, 24);

  return (
    <View style={{ gap: space.md }}>
      {!reveal && <TimerBar remainingMs={remaining} limitMs={q.limitMs} />}
      <View style={styles.paper}>
        <View pointerEvents="none" style={styles.margin} />
        <Text style={styles.qnum}>
          第 {q.questionIndex + 1} 題{q.categoryLabel ? `・${q.categoryLabel}` : ''}
        </Text>
        {q.media && (
          <Image
            source={{ uri: q.media.url }}
            style={{ width: '100%', aspectRatio: q.media.width / q.media.height, borderRadius: radius.md }}
            accessibilityLabel={q.media.alt}
            contentFit="contain"
          />
        )}
        {q.promptText ? <Text style={[styles.prompt, fPrompt]}>{q.promptText}</Text> : null}
        {q.answerMode === 'TEXT_ENTRY' && (q.categoryLabel || q.lengthHint) ? (
          <Text style={styles.hint}>
            {q.lengthHint
              ? `字數：${q.lengthHint.kind === 'exact' ? q.lengthHint.min : `${q.lengthHint.min ?? '?'}–${q.lengthHint.max ?? '?'}`}`
              : ''}
          </Text>
        ) : null}
      </View>

      {q.answerMode === 'MULTIPLE_CHOICE' &&
        (q.options ?? []).map((o, i) => {
          const isCorrect = reveal?.correctOptionId === o.id;
          const isMine = myOptionId === o.id;
          const border = reveal
            ? isCorrect
              ? colors.green
              : isMine
                ? colors.red
                : colors.rule
            : isMine
              ? colors.blue
              : colors.rule;
          return (
            <Pressable
              key={o.id}
              accessibilityRole="button"
              accessibilityState={{ disabled, selected: isMine }}
              accessibilityLabel={`選項 ${'ABCD'[i]}：${o.text}${reveal && isCorrect ? '，正確答案' : ''}`}
              disabled={disabled}
              onPress={() => onAnswerOption(o.id)}
              style={({ pressed }) => [
                styles.option,
                { borderColor: border },
                reveal && isCorrect && { backgroundColor: colors.greenSoft },
                reveal && isMine && !isCorrect && { backgroundColor: colors.redSoft },
                pressed && !disabled && { transform: [{ scale: 0.98 }] },
              ]}
            >
              <View style={[styles.bubble, isMine && styles.bubbleOn]}>
                <Text style={[styles.optionKey, isMine && { color: colors.white }]}>{'ABCD'[i]}</Text>
              </View>
              <Text style={[styles.optionText, fBody]}>{o.text}</Text>
              {reveal && isCorrect ? (
                <Text style={styles.markOk}>◯ 正解</Text>
              ) : reveal && isMine ? (
                <Text style={styles.markNo}>✕ 你的答案</Text>
              ) : isMine ? (
                <Text style={styles.markMine}>已作答</Text>
              ) : null}
            </Pressable>
          );
        })}

      {q.answerMode === 'TEXT_ENTRY' && (
        <View style={{ gap: space.sm }}>
          <TextInput
            value={text}
            onChangeText={setText}
            editable={!disabled}
            placeholder="輸入答案"
            maxLength={64}
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="done"
            accessibilityLabel="答案輸入框"
            // React Native exposes no IME composition events. iOS and Android commit marked (注音/拼音) text on the
            // first return press instead of firing submit; that is checked on devices (DEVICE_TEST_PLAN D-IME-01..04).
            onSubmitEditing={() => {
              if (text.trim()) onAnswerText(text, false);
            }}
            style={styles.input}
          />
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <View style={{ flex: 1 }}>
              <Button
                label="交卷"
                onPress={() => text.trim() && onAnswerText(text, false)}
                disabled={disabled || !text.trim()}
              />
            </View>
            <Button label="跳過" kind="secondary" onPress={() => onAnswerText('', true)} disabled={disabled} />
          </View>
        </View>
      )}

      {reveal && (
        <View style={styles.reveal}>
          <Text style={styles.revealTitle}>📝 解析</Text>
          {reveal.officialAnswer ? <Text style={[styles.prompt, fPrompt]}>正解：{reveal.officialAnswer}</Text> : null}
          {reveal.explanation ? <Text style={[styles.body, fBody]}>{reveal.explanation}</Text> : null}
          {reveal.source.text ? <Text style={styles.hint}>出處：{reveal.source.text}</Text> : null}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  paper: {
    backgroundColor: colors.white,
    borderRadius: radius.lg,
    paddingVertical: space.lg,
    paddingRight: space.lg,
    paddingLeft: space.xl + space.sm,
    gap: space.sm,
    borderWidth: 1,
    borderColor: colors.rule,
    overflow: 'hidden',
  },
  margin: { position: 'absolute', left: space.lg, top: 0, bottom: 0, width: 2, backgroundColor: colors.margin },
  qnum: { color: colors.red, fontWeight: '800', fontSize: font.small },
  prompt: { fontSize: font.title - 2, color: colors.ink, fontWeight: '700', lineHeight: 30 },
  hint: { fontSize: font.small, color: colors.inkMuted },
  body: { fontSize: font.body, color: colors.ink, lineHeight: 24 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.white,
    borderWidth: 2,
    borderRadius: radius.md,
    padding: space.md,
    minHeight: 56,
  },
  bubble: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 2,
    borderColor: colors.inkMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bubbleOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  optionKey: { fontWeight: '800', color: colors.inkMuted },
  markOk: { color: colors.green, fontWeight: '900' },
  markNo: { color: colors.red, fontWeight: '900' },
  markMine: { color: colors.inkMuted, fontWeight: '700', fontSize: font.small },
  optionText: { flex: 1, fontSize: font.body, color: colors.ink },
  input: {
    backgroundColor: colors.white,
    borderWidth: 2,
    borderColor: colors.ink,
    borderRadius: radius.md,
    padding: space.md,
    fontSize: font.title - 2,
    minHeight: 56,
  },
  reveal: {
    backgroundColor: colors.goldSoft,
    borderRadius: radius.md,
    padding: space.md,
    gap: space.xs,
    borderLeftWidth: 4,
    borderLeftColor: colors.red,
  },
  revealTitle: { color: colors.red, fontWeight: '900' },
  timerTrack: { height: 8, backgroundColor: colors.rule, borderRadius: 4, overflow: 'hidden' },
  timerFill: { height: 8 },
  timerText: { alignSelf: 'flex-end', fontSize: font.small, color: colors.inkMuted, marginTop: 2 },
});
