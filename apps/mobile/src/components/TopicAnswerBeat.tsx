import { Image } from 'expo-image';
import { useIsFocused } from 'expo-router';
import { memo, useEffect, useRef, useState } from 'react';
import { Animated, AppState, Easing, ScrollView, StyleSheet, Text, View } from 'react-native';
import { stageChrome as ink } from '../lib/stage-chrome';
import type { PublicQuestion, Reveal } from '../lib/types';
import { DISPLAY_FONT } from '../theme';
import { Icon } from './icons';
import { MotionSprite } from './MotionSprite';
import { useGameplayReduceMotion } from './play-feedback';

// The approved 96px runner frames share the same foot baseline.
const RUNNER_SIZE = 24;
const RUNNER_FOOT_OVERHANG = (RUNNER_SIZE * (96 - 82)) / 96;

export const TopicProgressRunner = memo(function TopicProgressRunner({ ratio }: { ratio: number }) {
  const focused = useIsFocused();
  const reduced = useGameplayReduceMotion();
  const [foreground, setForeground] = useState(
    () => !['background', 'inactive'].includes(AppState.currentState ?? 'active'),
  );
  const [width, setWidth] = useState(0);
  const x = useRef(new Animated.Value(0)).current;
  const motion = focused && foreground && !reduced;

  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => setForeground(state === 'active'));
    return () => listener.remove();
  }, []);
  useEffect(() => {
    const target = Math.max(0, Math.min(1, ratio)) * width;
    if (!motion) {
      x.setValue(target);
      return;
    }
    const shift = Animated.timing(x, {
      toValue: target,
      duration: 400,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
      isInteraction: false,
    });
    shift.start();
    return () => shift.stop();
  }, [motion, ratio, width, x]);
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={styles.track}
    >
      <Animated.View style={[styles.runner, { transform: [{ translateX: x }] }]}>
        <MotionSprite kind="run" size={RUNNER_SIZE} play={motion && width > 0} loop />
      </Animated.View>
    </View>
  );
});

export function TopicScoreToast({ gain }: { gain: number }) {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(false), 1050);
    return () => clearTimeout(timer);
  }, []);
  if (!visible || gain <= 0) return null;
  const bonus = Math.max(0, gain - 100);
  return (
    <View pointerEvents="none" style={styles.toast}>
      <Text accessibilityLiveRegion="polite" style={styles.toastText}>
        ＋{gain} 分{bonus ? ` · 快答 ＋${bonus}` : ''}
      </Text>
    </View>
  );
}

export function TopicAnswerBeat({
  correct,
  question,
  selectedOptionId,
  reveal,
}: {
  correct: boolean;
  question: PublicQuestion;
  selectedOptionId: string | null;
  reveal: Reveal;
}) {
  const selected = question.options?.find((option) => option.id === selectedOptionId);
  const accent = correct ? '#90EFCD' : ink.flame;
  return (
    <View style={[styles.board, { borderTopColor: accent }]}>
      <View style={styles.verdictRow}>
        <Icon name={correct ? 'check' : 'flag'} size={24} color={accent} />
        <Text accessibilityRole="header" style={[styles.verdict, { color: accent }]}>
          {correct ? '答對了！' : '這題沒拿下'}
        </Text>
        <Text style={styles.signal}>答案揭曉</Text>
      </View>
      <ScrollView
        style={styles.readout}
        contentContainerStyle={styles.readoutContents}
        keyboardShouldPersistTaps="handled"
      >
        {(question.media || question.promptText) && (
          <View style={styles.questionContext}>
            {question.media && (
              <Image
                source={{ uri: question.media.url }}
                style={styles.contextImage}
                recyclingKey={question.media.url}
                cachePolicy="memory-disk"
                contentFit="contain"
                accessibilityLabel={question.media.alt}
              />
            )}
            {!!question.promptText && (
              <Text style={[styles.prompt, question.media && styles.contextText]}>{question.promptText}</Text>
            )}
          </View>
        )}
        {!!reveal.officialAnswer && (
          <View style={styles.answerPlate}>
            <Text style={styles.caption}>正解</Text>
            <Text selectable style={styles.answer}>
              {reveal.officialAnswer}
            </Text>
            {!correct && selected && <Text style={styles.prompt}>你的選擇 · {selected.text}</Text>}
          </View>
        )}
        {!!reveal.explanation && (
          <View style={styles.explanation}>
            <Text accessibilityRole="header" style={styles.caption}>
              為什麼是這個答案？
            </Text>
            <Text selectable style={styles.copy}>
              {reveal.explanation}
            </Text>
          </View>
        )}
        {!!reveal.source.text && (
          <Text selectable style={styles.source}>
            資料來源 · {reveal.source.text}
          </Text>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  track: { height: RUNNER_SIZE, marginHorizontal: RUNNER_SIZE / 2 },
  runner: { position: 'absolute', left: -RUNNER_SIZE / 2, bottom: -RUNNER_FOOT_OVERHANG },
  toast: {
    position: 'absolute',
    top: 4,
    right: 6,
    zIndex: 10,
    borderRadius: 7,
    paddingVertical: 5,
    paddingHorizontal: 9,
    backgroundColor: '#3E2D15',
    borderColor: ink.gold,
    borderWidth: 1,
  },
  toastText: { color: ink.ink, fontWeight: '900', fontVariant: ['tabular-nums'] },
  board: {
    flex: 1,
    minHeight: 0,
    backgroundColor: ink.panel,
    borderRadius: 15,
    overflow: 'hidden',
    borderWidth: 1,
    borderTopWidth: 4,
    borderBottomWidth: 4,
    borderColor: ink.seam,
  },
  verdictRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: ink.panelInset,
  },
  verdict: { flex: 1, fontFamily: DISPLAY_FONT, fontSize: 23 },
  signal: { color: ink.soft, fontSize: 11, fontWeight: '800' },
  readout: { flex: 1 },
  readoutContents: { padding: 13, gap: 10 },
  questionContext: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  contextImage: { height: 78, width: 92, borderRadius: 6, backgroundColor: ink.panelInset },
  contextText: { flex: 1, minWidth: 120 },
  prompt: { color: ink.soft, fontSize: 14, lineHeight: 20 },
  answerPlate: {
    padding: 11,
    gap: 4,
    borderRadius: 7,
    borderLeftWidth: 4,
    borderLeftColor: ink.gold,
    backgroundColor: ink.panelInset,
  },
  caption: { color: ink.gold, fontWeight: '800', fontSize: 13 },
  answer: { color: ink.ink, fontSize: 23, fontFamily: DISPLAY_FONT },
  explanation: { gap: 5 },
  copy: { color: ink.ink, fontSize: 16, lineHeight: 23 },
  source: { color: ink.soft, fontSize: 12, lineHeight: 18 },
});
