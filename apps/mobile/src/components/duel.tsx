/**
 * 極限攻防 (Quiz Duel) stage. Draws the server's public duel view only: two chess clocks, whose turn it is, the
 * question on screen and the leg score. The typed answer goes to the server (DUEL_ANSWER); the client never judges
 * and never decides time. The running clock is drawn from turnStartedAt + clock with the server-aligned clock.
 */
import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { canSendDuelAnswer, clockText, runningDeadline, type DuelView } from '../lib/duel.logic';
import { lengthHintText, returnShouldSubmit } from '../lib/ime.logic';
import type { PublicQuestion } from '../lib/types';
import { DISPLAY_FONT, font, lip, makeThemedStyles, radius, space, usePalette } from '../theme';
import { useRemaining } from './QuestionView';
import { Button } from './ui';

export interface DuelStageProps {
  view: DuelView;
  questions: Record<string, PublicQuestion>;
  meId: string | undefined;
  nameOf: (userId: string) => string;
  ticker: string[];
  notice: string | null;
  maxScalars?: number;
  onAnswer(rev: number, text: string): void;
  onSkip(rev: number): void;
}

function Clock({ view, userId, label }: { view: DuelView; userId: string; label: string }) {
  const styles = useStyles();
  const deadline = runningDeadline(view, userId);
  const running = useRemaining(deadline ?? 0, deadline !== null);
  const ms = deadline !== null ? running : (view.clocks[userId] ?? 0);
  const on = view.phase === 'TURN' && view.active === userId;
  const urgent = on && ms < 10_000;
  return (
    <View
      style={[styles.clockTile, on && styles.clockOn, urgent && styles.clockUrgent]}
      accessibilityLabel={`${label}，剩 ${Math.ceil(ms / 1000)} 秒${on ? '，作答中' : ''}`}
    >
      <Text style={[styles.clockName, on && styles.clockNameOn]} numberOfLines={1}>
        {label}
      </Text>
      <Text style={[styles.clockTime, on && styles.clockTimeOn]}>{clockText(ms)}</Text>
      <Text style={[styles.legs, on && styles.clockNameOn]}>贏 {view.legsWon[userId] ?? 0} 局</Text>
    </View>
  );
}

export function DuelStage(p: DuelStageProps) {
  const styles = useStyles();
  const palette = usePalette();
  const { view, meId } = p;
  const opp = Object.keys(view.clocks).find((u) => u !== meId) ?? view.active;
  const mine = view.phase === 'TURN' && view.active === meId;
  const onScreen = view.current[view.active];
  const q = onScreen !== null && onScreen !== undefined ? p.questions[String(onScreen)] : undefined;
  const [text, setText] = useState('');
  const lastChange = useRef(0);
  const pauseLeft = useRemaining(view.phaseEndsAt ?? 0, view.phaseEndsAt !== null && view.phase !== 'TURN');
  // a new question or a new turn clears the box; a wrong answer keeps the question and clears the text too
  useEffect(() => setText(''), [view.rev]);
  const send = () => {
    if (!mine || !canSendDuelAnswer(text, p.maxScalars)) return;
    p.onAnswer(view.rev, text.trim());
  };
  const status =
    view.phase === 'HANDOFF'
      ? `${view.active === meId ? '輪到你' : `輪到${p.nameOf(view.active)}`}，${Math.ceil(pauseLeft / 1000)} 秒後開始`
      : view.phase === 'LEG_BREAK'
        ? `第 ${view.leg + 1} 局，${view.active === meId ? '你' : p.nameOf(view.active)}先答，${Math.ceil(
            pauseLeft / 1000,
          )} 秒後開始`
        : view.phase === 'TURN'
          ? mine
            ? '你的回合，時間正在跑'
            : `${p.nameOf(view.active)}作答中`
          : '比賽結束';
  return (
    <View style={styles.wrap}>
      <View style={styles.board}>
        <Text style={styles.kicker}>
          極限攻防・第 {Math.min(view.leg + 1, view.legs)} / {view.legs} 局
        </Text>
        <View style={styles.clocks}>
          {meId ? <Clock view={view} userId={meId} label="你" /> : null}
          <Clock view={view} userId={opp} label={p.nameOf(opp)} />
        </View>
        <Text style={styles.status} accessibilityLiveRegion="polite">
          {status}
        </Text>
      </View>

      {q ? (
        <View style={styles.card}>
          {q.categoryLabel ? <Text style={styles.category}>{q.categoryLabel}</Text> : null}
          {q.media ? (
            <Image
              source={{ uri: q.media.url }}
              recyclingKey={q.media.url}
              style={styles.media}
              accessibilityLabel={q.media.alt}
              contentFit="contain"
              transition={0}
            />
          ) : null}
          {q.promptText ? (
            <Text style={styles.prompt} accessibilityRole="header">
              {q.promptText}
            </Text>
          ) : null}
          {lengthHintText(q.lengthHint) ? <Text style={styles.hint}>答案 {lengthHintText(q.lengthHint)}</Text> : null}
          {view.phase === 'TURN' && view.wrongOnCurrent > 0 ? (
            <Text style={styles.hint}>
              這題已錯 {view.wrongOnCurrent} / {view.rules.maxWrongPerQuestion} 次
            </Text>
          ) : null}
        </View>
      ) : null}

      {mine ? (
        <View style={styles.answer}>
          <TextInput
            value={text}
            onChangeText={(v) => {
              lastChange.current = Date.now();
              setText(v);
            }}
            placeholder="輸入答案"
            placeholderTextColor={palette.inkSoft}
            maxLength={p.maxScalars ?? 64}
            autoFocus
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="send"
            submitBehavior="submit"
            accessibilityLabel="你的答案"
            onSubmitEditing={() => {
              if (returnShouldSubmit(text, lastChange.current, Date.now())) send();
            }}
            style={styles.input}
          />
          {p.notice ? (
            <Text style={styles.notice} accessibilityLiveRegion="assertive">
              {p.notice}
            </Text>
          ) : null}
          <View style={styles.actions}>
            <Button
              label="送出"
              icon="check"
              compact
              onPress={send}
              disabled={!canSendDuelAnswer(text, p.maxScalars)}
            />
            <Button
              label={`跳過（扣 ${view.rules.skipPenaltyMs / 1000} 秒）`}
              kind="quiet"
              compact
              onPress={() => p.onSkip(view.rev)}
              accessibilityHint="換一題，仍然是你的回合"
            />
          </View>
          <Text style={styles.rule}>答錯扣 {view.rules.wrongPenaltyMs / 1000} 秒並繼續作答；答對換對手。</Text>
        </View>
      ) : null}

      {p.ticker.length ? (
        <View style={styles.ticker} accessibilityLabel="最新動態">
          {p.ticker.map((l, i) => (
            <Text key={`${i}-${l}`} style={[styles.tickerLine, i > 0 && styles.tickerOld]} numberOfLines={1}>
              {l}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    wrap: { gap: space.md },
    board: {
      backgroundColor: palette.board,
      borderRadius: radius.lg,
      borderBottomWidth: lip.lg,
      borderBottomColor: palette.boardDeep,
      padding: space.lg,
      gap: space.sm,
      alignItems: 'center',
    },
    kicker: { color: palette.chalkDeep, fontSize: font.small, fontWeight: '800', letterSpacing: 2 },
    clocks: { flexDirection: 'row', gap: space.md, alignSelf: 'stretch' },
    clockTile: {
      flex: 1,
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.md,
      paddingVertical: space.md,
      alignItems: 'center',
      gap: space.xxs,
    },
    clockOn: { backgroundColor: palette.navyFill, borderColor: palette.navyDeep },
    clockUrgent: { borderColor: palette.wrong },
    clockName: { color: palette.ink, fontWeight: '800', fontSize: font.small },
    clockNameOn: { color: palette.white },
    clockTime: { color: palette.navy, fontFamily: DISPLAY_FONT, fontSize: font.hero },
    clockTimeOn: { color: palette.white },
    legs: { color: palette.inkSoft, fontSize: font.small },
    status: { color: palette.white, fontWeight: '700', fontSize: font.body, textAlign: 'center' },
    card: {
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      padding: space.lg,
      gap: space.sm,
    },
    category: { color: palette.inkSoft, fontSize: font.small, fontWeight: '700' },
    media: { width: '100%', height: 164, borderRadius: radius.md },
    prompt: { color: palette.ink, fontFamily: DISPLAY_FONT, fontSize: font.title },
    hint: { color: palette.inkSoft, fontSize: font.small },
    answer: { gap: space.sm },
    input: {
      backgroundColor: palette.plaster,
      borderRadius: radius.md,
      borderWidth: 2,
      borderColor: palette.navy,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      fontSize: font.lead,
      color: palette.ink,
    },
    notice: { color: palette.wrong, fontWeight: '700' },
    actions: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' },
    rule: { color: palette.inkSoft, fontSize: font.small },
    ticker: { gap: space.xxs },
    tickerLine: { color: palette.ink, fontSize: font.small, fontWeight: '700' },
    tickerOld: { color: palette.inkSoft, fontWeight: '400' },
  }),
);
