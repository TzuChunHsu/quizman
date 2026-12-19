/**
 * 極限攻防 (Quiz Duel) stage. Draws the server's public duel view only: two chess clocks, whose turn it is, the
 * question on screen and the leg score. The typed answer goes to the server (DUEL_ANSWER); the client never judges
 * and never decides time. The running clock is drawn from turnStartedAt + clock with the server-aligned clock.
 *
 * Image first (Owner, 2026-12-18): the picture takes what is left of the stage after the clocks, one small prompt
 * line and the answer row. The stage measures itself and the keyboard (its top edge on screen), so the picture
 * shrinks above the keyboard instead of disappearing under it; with the keyboard up the clock board turns compact.
 */
import { Image } from 'expo-image';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import Svg, { Circle, Path, Ellipse } from 'react-native-svg';
import { Keyboard, Platform, StyleSheet, Text, TextInput, View, type LayoutChangeEvent } from 'react-native';
import {
  canSendDuelAnswer,
  clockText,
  duelImageHeight,
  keyboardOverlap,
  legTopicText,
  runningDeadline,
  type DuelLegTopic,
  type DuelTopicPick,
  type DuelView,
} from '../lib/duel.logic';
import { VoiceAnswerButton } from './VoiceAnswerButton';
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
  /** ranked topic pick: the topic of every leg */
  legs?: DuelLegTopic[];
  maxScalars?: number;
  onAnswer(rev: number, text: string): void;
  onSkip(rev: number): void;
}

function Clock({ view, userId, label, compact }: { view: DuelView; userId: string; label: string; compact?: boolean }) {
  const styles = useStyles();
  const deadline = runningDeadline(view, userId);
  const running = useRemaining(deadline ?? 0, deadline !== null);
  const ms = deadline !== null ? running : (view.clocks[userId] ?? 0);
  const on = view.phase === 'TURN' && view.active === userId;
  const urgent = on && ms < 10_000;
  return (
    <View
      style={[styles.clockTile, compact && styles.clockTileCompact, on && styles.clockOn, urgent && styles.clockUrgent]}
      accessibilityLabel={`${label}，剩 ${Math.ceil(ms / 1000)} 秒${on ? '，作答中' : ''}`}
    >
      {on && !compact ? (
        <View style={styles.turnTag}>
          <Text style={styles.turnTagText}>作答中</Text>
        </View>
      ) : null}
      <Text style={[styles.clockName, on && styles.clockNameOn]} numberOfLines={1}>
        {label}
        {compact ? `・贏 ${view.legsWon[userId] ?? 0}` : ''}
      </Text>
      <Text style={[styles.clockTime, on && styles.clockTimeOn, compact && styles.clockTimeCompact]}>
        {clockText(ms)}
      </Text>
      {compact ? null : <Text style={[styles.legs, on && styles.clockNameOn]}>贏 {view.legsWon[userId] ?? 0} 局</Text>}
    </View>
  );
}

function CorgiCoin({ heads, progress }: { heads: boolean; progress: number }) {
  const face = Math.cos(progress * Math.PI * 6);
  const front = face >= 0 ? heads : !heads;
  return (
    <View style={{ alignItems: 'center' }}>
      <View style={{ transform: [{ scaleX: Math.max(0.06, Math.abs(face)) }] }}>
        <Svg width={82} height={82} viewBox="0 0 100 100">
          <Circle cx="50" cy="50" r="47" fill="#ffce47" stroke="#a35b12" strokeWidth="5" />
          <Circle cx="50" cy="50" r="40" fill="#ffdf78" stroke="#fff4af" strokeWidth="3" />
          {front ? (
            <>
              <Path
                d="M24 48 Q13 0 42 32 Q50 30 58 32 Q87 0 76 48 Q89 80 50 81 Q11 80 24 48"
                fill="#df802c"
                stroke="#753b19"
                strokeWidth="3"
              />
              <Path d="M50 32 L58 56 Q87 65 50 80 Q13 65 42 56Z" fill="white" />
              <Circle cx="36" cy="50" r="4" />
              <Circle cx="64" cy="50" r="4" />
              <Path d="M43 60 Q50 56 57 60 Q50 73 43 60" />
            </>
          ) : (
            <>
              <Path
                d="M22 54 Q19 19 50 23 Q81 19 78 54 L70 78 H57 L50 65 L43 78 H30Z"
                fill="#e28a35"
                stroke="#753b19"
                strokeWidth="3"
              />
              <Ellipse cx="38" cy="57" rx="15" ry="14" fill="white" />
              <Ellipse cx="62" cy="57" rx="15" ry="14" fill="white" />
              <Circle cx="50" cy="36" r="9" fill="#fff2db" stroke="#ca7628" strokeWidth="2" />
            </>
          )}
        </Svg>
      </View>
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
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const lastChange = useRef(0);
  // image-first layout: the stage's place on screen, the keyboard's top edge and the fixed parts' heights
  const stageRef = useRef<ComponentRef<typeof View>>(null);
  const [stage, setStage] = useState({ top: 0, height: 0 });
  const [keyboardTop, setKeyboardTop] = useState<number | null>(null);
  const [heights, setHeights] = useState({ board: 0, prompt: 0, answer: 0 });
  const measureStage = useCallback(() => {
    stageRef.current?.measureInWindow((_x, top, _w, height) => {
      if (height > 0) setStage((s) => (s.top === top && s.height === height ? s : { top, height }));
    });
  }, []);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', (e) => {
      setKeyboardTop(e.endCoordinates.screenY);
      requestAnimationFrame(measureStage);
    });
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => {
      setKeyboardTop(null);
      requestAnimationFrame(measureStage);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, [measureStage]);
  const overlap = keyboardOverlap(stage.top, stage.height, keyboardTop);
  const keyboardUp = overlap > 0 || keyboardTop !== null;
  const measured = (key: keyof typeof heights) => (e: LayoutChangeEvent) => {
    const h = Math.round(e.nativeEvent.layout.height);
    setHeights((x) => (x[key] === h ? x : { ...x, [key]: h }));
  };
  const pauseLeft = useRemaining(view.phaseEndsAt ?? 0, view.phaseEndsAt !== null && view.phase !== 'TURN');
  // a new question or a new turn clears the box; a wrong answer keeps the question and clears the text too
  useEffect(() => {
    setText('');
    setVoiceNotice(null);
  }, [view.rev]);
  const send = () => {
    if (!mine || !canSendDuelAnswer(text, p.maxScalars)) return;
    p.onAnswer(view.rev, text.trim());
  };
  const flipMs = view.coinFlipMs ?? 0;
  const progress = flipMs > 0 ? Math.min(1, Math.max(0, ((view.rules.legBreakMs ?? flipMs) - pauseLeft) / flipMs)) : 1;
  const toss = view.phase === 'LEG_BREAK' && view.coin;
  const status =
    toss && progress < 1
      ? '決勝局・擲柯基幣中…'
      : view.phase === 'HANDOFF'
        ? `${view.active === meId ? '輪到你' : `輪到${p.nameOf(view.active)}`}，${Math.ceil(pauseLeft / 1000)} 秒後開始`
        : view.phase === 'LEG_BREAK'
          ? `${toss ? (toss === 'HEADS' ? '正面・柯基頭' : '反面・柯基屁股') : `第 ${view.leg + 1} 局`}，${view.active === meId ? '你' : p.nameOf(view.active)}先答，${Math.ceil(
              pauseLeft / 1000,
            )} 秒後開始`
          : view.phase === 'TURN'
            ? mine
              ? '你的回合，時間正在跑'
              : `${p.nameOf(view.active)}作答中`
            : '比賽結束';
  const imageHeight = stage.height
    ? duelImageHeight({
        stageHeight: stage.height,
        keyboardOverlap: overlap,
        boardHeight: heights.board,
        promptHeight: heights.prompt,
        answerHeight: mine ? heights.answer : 0,
        gaps: space.sm * 3,
      })
    : 0;
  const topic = p.legs ? legTopicText(p.legs, Math.min(view.leg, view.legs - 1), meId, p.nameOf) : null;
  const notice = voiceNotice ?? p.notice;
  return (
    <View
      ref={stageRef}
      style={[styles.wrap, { paddingBottom: overlap }]}
      onLayout={() => requestAnimationFrame(measureStage)}
    >
      <View style={[styles.board, keyboardUp && styles.boardCompact]} onLayout={measured('board')}>
        <Text style={styles.kicker} numberOfLines={1}>
          極限攻防・第 {Math.min(view.leg + 1, view.legs)} / {view.legs} 局{topic ? `・${topic}` : ''}
        </Text>
        <View style={styles.clocks}>
          {meId ? <Clock view={view} userId={meId} label="你" compact={keyboardUp} /> : null}
          <Clock view={view} userId={opp} label={p.nameOf(opp)} compact={keyboardUp} />
        </View>
        {toss && flipMs > 0 ? <CorgiCoin heads={toss === 'HEADS'} progress={progress} /> : null}
        {keyboardUp ? null : (
          <Text style={styles.status} accessibilityLiveRegion="polite">
            {status}
          </Text>
        )}
      </View>

      {q ? (
        <View style={styles.card}>
          {q.media ? (
            <Image
              source={{ uri: q.media.url }}
              recyclingKey={q.media.url}
              style={[styles.media, imageHeight ? { height: imageHeight } : styles.mediaFill]}
              accessibilityLabel={q.media.alt}
              contentFit="contain"
              transition={0}
            />
          ) : null}
          <View style={styles.promptRow} onLayout={measured('prompt')}>
            {q.promptText ? (
              <Text
                style={[styles.prompt, q.media && styles.promptSmall]}
                accessibilityRole="header"
                numberOfLines={q.media ? 1 : 3}
              >
                {q.promptText}
              </Text>
            ) : null}
            {lengthHintText(q.lengthHint) ? <Text style={styles.hint}>答案 {lengthHintText(q.lengthHint)}</Text> : null}
            {view.phase === 'TURN' && view.wrongOnCurrent > 0 ? (
              <Text style={styles.hint}>
                已錯 {view.wrongOnCurrent} / {view.rules.maxWrongPerQuestion}
              </Text>
            ) : null}
          </View>
        </View>
      ) : (
        <View style={styles.mediaFill} />
      )}

      {mine ? (
        <View style={styles.answer} onLayout={measured('answer')}>
          <View style={styles.inputRow}>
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
            <VoiceAnswerButton
              disabled={!mine}
              onText={(v) => {
                lastChange.current = Date.now();
                setText(v.slice(0, p.maxScalars ?? 64));
              }}
              onNotice={setVoiceNotice}
            />
          </View>
          {notice ? (
            <Text style={styles.notice} accessibilityLiveRegion="assertive">
              {notice}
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
              kind="secondary"
              compact
              onPress={() => p.onSkip(view.rev)}
              accessibilityHint="換一題，仍然是你的回合"
            />
          </View>
          {keyboardUp ? null : (
            <Text style={styles.rule}>答錯扣 {view.rules.wrongPenaltyMs / 1000} 秒並繼續作答；答對換對手。</Text>
          )}
        </View>
      ) : null}

      {p.ticker.length && !(toss && progress < 1) && !keyboardUp ? (
        <View style={styles.ticker} accessibilityLabel="最新動態">
          {p.ticker.slice(0, 2).map((l, i) => (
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
    wrap: { flex: 1, gap: space.sm },
    board: {
      backgroundColor: 'rgba(11,18,32,0.82)',
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: 'rgba(245,196,81,0.35)',
      padding: space.md,
      gap: space.xs,
      alignItems: 'center',
    },
    boardCompact: { paddingVertical: space.xs },
    kicker: { color: '#F5C451', fontSize: font.small, fontWeight: '800', letterSpacing: 2 },
    clocks: { flexDirection: 'row', gap: space.md, alignSelf: 'stretch' },
    // the waiting clock sits back; the running clock is the white card with the gold rim
    clockTile: {
      flex: 1,
      backgroundColor: 'rgba(255,255,255,0.07)',
      borderRadius: radius.tile,
      borderWidth: 2,
      borderColor: 'rgba(255,255,255,0.12)',
      paddingVertical: space.sm,
      alignItems: 'center',
      gap: space.xxs,
    },
    clockTileCompact: { paddingVertical: space.xxs },
    clockTimeCompact: { fontSize: font.lead },
    clockOn: {
      backgroundColor: palette.plaster,
      borderColor: '#F5C451',
      shadowColor: '#F5C451',
      shadowOpacity: 0.7,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 0 },
      elevation: 6,
    },
    clockUrgent: { borderColor: palette.wrong, shadowColor: palette.wrong },
    clockName: { color: '#AEB8CC', fontWeight: '800', fontSize: font.small },
    clockNameOn: { color: palette.ink },
    clockTime: { color: '#8F9AB0', fontFamily: DISPLAY_FONT, fontSize: font.hero, fontVariant: ['tabular-nums'] },
    clockTimeOn: { color: palette.navy },
    legs: { color: '#8F9AB0', fontSize: font.small },
    turnTag: {
      position: 'absolute',
      top: -10,
      backgroundColor: '#F5C451',
      borderRadius: radius.pill,
      paddingHorizontal: space.sm,
      paddingVertical: 1,
    },
    turnTagText: { color: '#271D0A', fontSize: font.caption, fontWeight: '900' },
    status: { color: palette.white, fontWeight: '700', fontSize: font.body, textAlign: 'center' },
    card: {
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      padding: space.xs,
      gap: space.xs,
    },
    media: { width: '100%', borderRadius: radius.md },
    mediaFill: { flex: 1 },
    promptRow: {
      flexDirection: 'row',
      alignItems: 'baseline',
      gap: space.sm,
      flexWrap: 'wrap',
      paddingHorizontal: space.xs,
    },
    prompt: { color: palette.ink, fontFamily: DISPLAY_FONT, fontSize: font.title },
    promptSmall: { fontSize: font.small, fontFamily: undefined, fontWeight: '700', flexShrink: 1 },
    hint: { color: palette.inkSoft, fontSize: font.small },
    answer: { gap: space.xs },
    inputRow: { flexDirection: 'row', gap: space.xs, alignItems: 'center' },
    input: {
      flex: 1,
      backgroundColor: palette.plaster,
      borderRadius: radius.md,
      borderWidth: 2,
      borderColor: palette.navy,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      fontSize: font.lead,
      color: palette.ink,
    },
    notice: { color: '#FF9C8F', fontWeight: '700' },
    actions: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' },
    rule: { color: '#C9D1E2', fontSize: font.small },
    ticker: { gap: space.xxs },
    picker: { gap: space.md },
    pickerRule: { color: palette.chalkDeep, fontSize: font.small, textAlign: 'center' },
    pickerGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    pickerCell: { flexBasis: '47%', flexGrow: 1 },
    tickerLine: { color: '#FFFFFF', fontSize: font.small, fontWeight: '700' },
    tickerOld: { color: '#AEB8CC', fontWeight: '400' },
  }),
);

/**
 * Ranked 極限攻防 topic pick (ADR 0037): each player picks the topic of one leg. The opponent's pick stays hidden;
 * only whether they picked is shown. A player who does not pick in time gets a topic the server draws.
 */
export function DuelTopicPicker({
  pick,
  meId,
  opponentName,
  onPick,
}: {
  pick: DuelTopicPick;
  meId: string | undefined;
  opponentName: string;
  onPick(topicId: string): void;
}) {
  const styles = useStyles();
  const left = useRemaining(pick.closesAt, !pick.done);
  const opponentPicked = Object.entries(pick.picked).some(([u, v]) => u !== meId && v);
  const mine = pick.options.find((o) => o.topicId === pick.myPick);
  return (
    <View style={styles.picker}>
      <View style={styles.board}>
        <Text style={styles.kicker}>極限攻防・選主題</Text>
        <Text style={styles.status}>
          {pick.done ? '主題選好了，準備開始…' : `選一個你的主題，還有 ${Math.ceil(left / 1000)} 秒`}
        </Text>
        <Text style={styles.pickerRule}>你和對手各選一個：第一、二局各用一方的主題，1 比 1 時第三局隨機抽主題。</Text>
      </View>
      <Text style={styles.hint} accessibilityLiveRegion="polite">
        {mine ? `你選了「${mine.name}」。` : '沒選的話會隨機幫你抽一個。'}
        {opponentPicked ? `${opponentName}已經選好了。` : `${opponentName}還在選。`}
      </Text>
      <View style={styles.pickerGrid}>
        {pick.options.map((o) => (
          <View key={o.topicId} style={styles.pickerCell}>
            <Button
              label={o.name}
              kind={pick.myPick === o.topicId ? 'primary' : 'quiet'}
              compact
              disabled={pick.done || pick.myPick !== null}
              onPress={() => onPick(o.topicId)}
              accessibilityHint="選這個主題當你的那一局"
            />
          </View>
        ))}
      </View>
    </View>
  );
}
