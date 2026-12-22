/**
 * 極限攻防 (Quiz Duel) stage. Draws the server's public duel view only: two chess clocks, whose turn it is, the
 * question on screen and the leg score. The typed answer goes to the server (DUEL_ANSWER); the client never judges
 * and never decides time. The running clock is drawn from turnStartedAt + clock with the server-aligned clock.
 *
 * Image first (Owner, 2026-12-18): the picture takes what is left of the stage after the clocks, one small prompt
 * line and the answer row. The stage measures itself and the keyboard (its top edge on screen), so the picture
 * shrinks above the keyboard instead of disappearing under it; with the keyboard up the clock board turns compact.
 */
import { stageChrome as ink } from '../lib/stage-chrome';
import { Image } from 'expo-image';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  Animated,
  Easing,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import {
  canSendDuelAnswer,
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
import { DISPLAY_FONT, font, makeThemedStyles, radius, space, usePalette } from '../theme';
import { useRemaining, useRemainingBeat } from './QuestionView';
import { duelBeatKind, duelCoinDeadline } from '../lib/duel-motion.logic';
import { CORGI_COIN } from '../lib/brand-art';
import { Pop, useGameplayReduceMotion } from './play-feedback';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { ClockTag } from './clock-tag';
import { Icon } from './icons';
import { MotionSprite } from './MotionSprite';
import { Button } from './ui';

export interface DuelStageProps {
  view: DuelView;
  questions: Record<string, PublicQuestion>;
  meId: string | undefined;
  nameOf: (userId: string) => string;
  /** what each player wears; missing means the plain tag */
  outfitOf?: (userId: string) => EquipmentArt | undefined;
  ticker: string[];
  notice: string | null;
  /** ranked topic pick: the topic of every leg */
  legs?: DuelLegTopic[];
  maxScalars?: number;
  onAnswer(rev: number, text: string): void;
  onSkip(rev: number): void;
}

function Clock({
  view,
  userId,
  name,
  me,
  outfit,
  compact,
}: {
  view: DuelView;
  userId: string;
  name: string;
  me?: boolean;
  outfit?: EquipmentArt;
  compact?: boolean;
}) {
  const deadline = runningDeadline(view, userId);
  const running = useRemaining(deadline ?? 0, deadline !== null);
  const ms = deadline !== null ? running : (view.clocks[userId] ?? 0);
  const on = view.phase === 'TURN' && view.active === userId;
  const won = view.legsWon[userId] ?? 0;
  const need = Math.floor(view.legs / 2) + 1;
  return (
    <ClockTag
      name={name}
      outfit={outfit}
      side={me ? 'red' : 'blue'}
      ms={ms}
      on={on}
      compact={compact}
      status={me ? '換你答' : '作答中'}
      label={`${me ? '你' : name}，剩 ${Math.ceil(ms / 1000)} 秒，贏 ${won} 局${on ? '，作答中' : ''}`}
    >
      <View style={{ flexDirection: 'row', gap: 4 }}>
        {Array.from({ length: need }, (_, i) => (
          <View key={i} style={[pip.dot, i < won && pip.won]} />
        ))}
      </View>
    </ClockTag>
  );
}
const pip = StyleSheet.create({
  dot: {
    width: 15,
    height: 15,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: '#FFFFFFB0',
    backgroundColor: '#0A1428B0',
  },
  won: { backgroundColor: '#FFC93C', borderColor: '#FFF1C2' },
});

// Phase-specific beats run only on transitions, never on the active clocks' 100 ms updates.
function DuelPhaseBeat({
  view,
  mine,
  activeName,
  compact,
}: {
  view: DuelView;
  mine: boolean;
  activeName: string;
  compact: boolean;
}) {
  const styles = useStyles();
  const reduce = useGameplayReduceMotion();
  const toss = view.phase === 'LEG_BREAK' ? view.coin : undefined;
  const phase = duelBeatKind(view.phase, mine, !!toss);
  const flipMs = view.coinFlipMs ?? 0;
  const flipDeadline = toss ? duelCoinDeadline(view.phaseEndsAt, view.rules.legBreakMs ?? flipMs, flipMs) : null;
  const countdown = useRemainingBeat(
    view.phaseEndsAt ?? 0,
    Number.MAX_SAFE_INTEGER, // only the server's deadline bounds this pause; handoff duration is not in the view
    phase !== 'none' && view.phaseEndsAt !== null,
  );
  const flip = useRemainingBeat(flipDeadline ?? 0, flipMs, flipDeadline !== null);
  const spinning = flipDeadline !== null && !flip.expired;
  const travel = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    travel.setValue(reduce || phase === 'none' ? 1 : 0);
    if (reduce || phase === 'none') return;
    const inCue = Animated.timing(travel, {
      toValue: 1,
      duration: phase === 'your-handoff' || phase === 'their-handoff' ? 210 : 320,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
      isInteraction: false,
    });
    inCue.start();
    return () => inCue.stop();
  }, [phase, reduce, travel, view.active, view.leg, view.phaseEndsAt]);

  if (compact) return null;
  // the running name tag already says whose turn it is
  if (phase === 'none') return view.phase === 'TURN' ? null : <Text style={styles.status}>比賽結束</Text>;

  const heading =
    phase === 'tiebreak' ? '決勝局' : phase === 'leg' ? `第 ${view.leg + 1} 局` : mine ? '輪到你' : '換對手作答';
  const detail = spinning
    ? '擲柯基幣中…'
    : `${toss ? (toss === 'HEADS' ? '正面・柯基頭，' : '反面・柯基屁股，') : ''}${
        mine ? '你' : activeName
      }${phase === 'leg' || phase === 'tiebreak' ? '先答' : '接手'} · ${countdown.seconds} 秒後開始`;
  const color = phase === 'your-handoff' ? '#9BE5FE' : phase === 'their-handoff' ? '#FFABA0' : '#FFD47F';
  const offset = phase === 'your-handoff' ? -12 : phase === 'their-handoff' ? 12 : 0;
  return (
    <Animated.View
      style={[
        styles.phaseBeat,
        { borderColor: color },
        !reduce && {
          opacity: travel.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }),
          transform: [{ translateX: travel.interpolate({ inputRange: [0, 1], outputRange: [offset, 0] }) }],
        },
      ]}
    >
      {toss ? (
        spinning ? (
          <MotionSprite kind="coin" size={39} play loop event={flipDeadline ?? undefined} />
        ) : (
          <Pop event={`decider-${view.leg}`}>
            <Image
              source={toss === 'HEADS' ? CORGI_COIN.heads : CORGI_COIN.tails}
              style={styles.coinFace}
              contentFit="contain"
              accessible={false}
            />
          </Pop>
        )
      ) : phase === 'leg' ? (
        <Icon name="flag" color={color} size={22} />
      ) : (
        <MotionSprite
          kind="handoff"
          size={38}
          play={!countdown.expired}
          event={view.phaseEndsAt ?? undefined}
          mirror={phase === 'their-handoff'}
        />
      )}
      <View style={styles.phaseCopy} accessibilityLiveRegion="polite">
        <Text style={[styles.phaseTitle, { color }]}>{heading}</Text>
        <Text style={styles.phaseDetail}>{detail}</Text>
      </View>
    </Animated.View>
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
  const [stage, setStage] = useState({ top: 0, height: 0, width: 0 });
  const [keyboardTop, setKeyboardTop] = useState<number | null>(null);
  const [heights, setHeights] = useState({ board: 0, prompt: 0, answer: 0, ticker: 0 });
  // width / height of the picture on screen, so the mat never has empty bands above and below it
  const [shape, setShape] = useState<{ url: string; ratio: number } | null>(null);
  const measureStage = useCallback(() => {
    stageRef.current?.measureInWindow((_x, top, width, height) => {
      if (height > 0)
        setStage((s) => (s.top === top && s.height === height && s.width === width ? s : { top, height, width }));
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
  // a new question or a new turn clears the box; a wrong answer keeps the question and clears the text too
  useEffect(() => {
    setText('');
    setVoiceNotice(null);
  }, [view.rev]);
  const send = () => {
    if (!mine || !canSendDuelAnswer(text, p.maxScalars)) return;
    p.onAnswer(view.rev, text.trim());
  };
  const showTicker = p.ticker.length > 0 && !keyboardUp;
  const room = stage.height
    ? duelImageHeight({
        stageHeight: stage.height,
        keyboardOverlap: overlap,
        boardHeight: heights.board,
        promptHeight: heights.prompt,
        answerHeight: (mine || !keyboardUp ? heights.answer : 0) + (showTicker ? heights.ticker : 0),
        gaps: space.sm * (showTicker ? 4 : 3),
      })
    : 0;
  const ratio = shape && shape.url === q?.media?.url ? shape.ratio : null;
  const imageHeight = room && ratio && stage.width ? Math.min(room, Math.round(stage.width / ratio)) : room;
  const topic = p.legs ? legTopicText(p.legs, Math.min(view.leg, view.legs - 1), meId, () => '對手') : null;
  const notice = voiceNotice ?? p.notice;
  return (
    <View
      ref={stageRef}
      style={[styles.wrap, { paddingBottom: overlap }]}
      onLayout={() => requestAnimationFrame(measureStage)}
    >
      <View style={{ gap: 8 }} onLayout={measured('board')}>
        {keyboardUp ? null : (
          <Text style={styles.kicker} numberOfLines={1}>
            第 {Math.min(view.leg + 1, view.legs)} / {view.legs} 局{topic ? `　${topic}` : ''}
          </Text>
        )}
        <View style={styles.clocks}>
          {meId ? (
            <Clock
              view={view}
              userId={meId}
              name={p.nameOf(meId)}
              me
              outfit={p.outfitOf?.(meId)}
              compact={keyboardUp}
            />
          ) : null}
          <Clock view={view} userId={opp} name={p.nameOf(opp)} outfit={p.outfitOf?.(opp)} compact={keyboardUp} />
        </View>
        <DuelPhaseBeat
          key={`${view.phase}:${view.leg}:${view.active}:${view.phaseEndsAt ?? ''}`}
          view={view}
          mine={view.active === meId}
          activeName={p.nameOf(view.active)}
          compact={keyboardUp}
        />
      </View>

      {q ? (
        <View style={styles.cardSlot}>
          <View style={styles.card}>
            {q.media ? (
              <Image
                source={{ uri: q.media.url }}
                recyclingKey={q.media.url}
                style={[styles.media, imageHeight ? { height: imageHeight } : styles.mediaFill]}
                accessibilityLabel={q.media.alt}
                contentFit="contain"
                transition={0}
                onLoad={(e) => {
                  const { width, height } = e.source;
                  if (width > 0 && height > 0) setShape({ url: q.media!.url, ratio: width / height });
                }}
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
              {lengthHintText(q.lengthHint) ? (
                <Text style={styles.hint}>答案 {lengthHintText(q.lengthHint)}</Text>
              ) : null}
              {view.phase === 'TURN' && view.wrongOnCurrent > 0 ? (
                <Text style={[styles.hint, { color: '#C8371F' }]}>
                  已錯 {view.wrongOnCurrent} / {view.rules.maxWrongPerQuestion}
                </Text>
              ) : null}
            </View>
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
              compact
              style={{ flex: 2 }}
              onPress={send}
              disabled={!canSendDuelAnswer(text, p.maxScalars)}
            />
            <Button
              label={`跳過 −${view.rules.skipPenaltyMs / 1000} 秒`}
              kind="secondary"
              compact
              style={{ flex: 1.3 }}
              onPress={() => p.onSkip(view.rev)}
              accessibilityHint="換一題，仍然是你的回合"
            />
          </View>
          {keyboardUp ? null : (
            <Text style={styles.rule}>答錯扣 {view.rules.wrongPenaltyMs / 1000} 秒並繼續作答；答對換對手。</Text>
          )}
        </View>
      ) : keyboardUp ? null : (
        <View style={styles.waiting} onLayout={measured('answer')}>
          <Text style={styles.waitingText}>
            {view.phase === 'TURN' ? `${p.nameOf(view.active)}正在想，答對就換你` : '看清楚圖片，馬上開始'}
          </Text>
        </View>
      )}

      {showTicker ? (
        <View style={styles.ticker} onLayout={measured('ticker')} accessibilityLabel="最新動態">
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
      backgroundColor: 'rgba(13, 24, 43, 0.92)',
      borderRadius: 20,
      borderWidth: 2,
      borderColor: '#48628C',
      padding: space.md,
      gap: space.xs,
      alignItems: 'center',
    },
    kicker: {
      alignSelf: 'flex-start',
      maxWidth: '86%',
      color: '#FFE3A6',
      fontFamily: DISPLAY_FONT,
      fontSize: font.body,
      backgroundColor: '#0D182BD9',
      paddingHorizontal: 14,
      paddingVertical: 3,
      borderRadius: 12,
      overflow: 'hidden',
      marginBottom: 3,
    },
    clocks: { flexDirection: 'row', gap: 8, alignSelf: 'stretch' },
    status: { color: palette.white, fontWeight: '700', fontSize: font.body, textAlign: 'center' },
    phaseBeat: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'stretch',
      gap: 8,
      backgroundColor: ink.panel,
      borderRadius: 8,
      borderLeftWidth: 3,
      paddingHorizontal: 8,
      paddingVertical: 5,
    },
    phaseCopy: { flex: 1, gap: 2 },
    phaseTitle: { fontFamily: DISPLAY_FONT, fontSize: font.body, fontWeight: '800' },
    phaseDetail: { color: ink.ink, fontSize: font.small, fontWeight: '700' },
    coinFace: { width: 39, height: 39 },
    // the picture is the question: a white mat edge to edge, so dark and light pictures both stand out
    cardSlot: { flex: 1, justifyContent: 'center' },
    card: { backgroundColor: '#FFFFFF', borderRadius: 18, overflow: 'hidden' },
    media: { width: '100%', backgroundColor: '#FFFFFF' },
    mediaFill: { flex: 1 },
    promptRow: {
      flexDirection: 'row',
      alignItems: 'baseline',
      gap: space.sm,
      flexWrap: 'wrap',
      paddingHorizontal: 12,
      paddingVertical: 7,
      backgroundColor: '#EAF0FA',
    },
    prompt: { color: '#14233D', fontFamily: DISPLAY_FONT, fontSize: font.title },
    promptSmall: { fontSize: font.body, flexShrink: 1 },
    hint: { color: '#4A5B78', fontSize: font.small, fontWeight: '700' },
    pickNote: { color: '#D5E0F2', fontSize: font.body, fontWeight: '700', textAlign: 'center' },
    waiting: { paddingVertical: 10, paddingHorizontal: 14, borderRadius: 16, backgroundColor: '#0D182BD9' },
    waitingText: { color: '#E3ECFA', fontFamily: DISPLAY_FONT, fontSize: font.lead, textAlign: 'center' },
    answer: { gap: space.xs },
    inputRow: { flexDirection: 'row', gap: space.xs, alignItems: 'center' },
    input: {
      flex: 1,
      minHeight: 52,
      backgroundColor: '#FFFFFF',
      borderRadius: 16,
      borderWidth: 2,
      borderColor: '#8FB6F0',
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      fontSize: font.lead,
      color: palette.ink,
    },
    notice: { color: '#FFB3A3', fontWeight: '700' },
    actions: { flexDirection: 'row', gap: space.sm },
    rule: { color: ink.soft, fontSize: font.small },
    ticker: { gap: space.xxs },
    picker: { flex: 1, justifyContent: 'center', gap: 16, paddingTop: 44 },
    pickerHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 },
    pickerTitle: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 28 },
    pickerClock: {
      minWidth: 52,
      textAlign: 'center',
      color: '#3E2100',
      backgroundColor: '#FFC93C',
      fontFamily: DISPLAY_FONT,
      fontSize: 26,
      lineHeight: 40,
      borderRadius: 20,
      overflow: 'hidden',
      fontVariant: ['tabular-nums'],
    },
    pickerGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    topicCard: {
      flexBasis: '47%',
      flexGrow: 1,
      minHeight: 92,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
      paddingHorizontal: 10,
      borderRadius: 18,
      borderWidth: 2,
      borderColor: '#5B86D6',
      backgroundColor: '#28477F',
    },
    topicChosen: { backgroundColor: '#FFC93C', borderColor: '#FFF1C2' },
    topicName: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: font.title, textAlign: 'center' },
    topicMine: { color: '#6B3D00', fontWeight: '800', fontSize: font.small },
    tickerLine: { color: ink.ink, fontSize: font.small, fontWeight: '700' },
    tickerOld: { color: ink.soft, fontWeight: '400' },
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
  const seconds = Math.ceil(left / 1000);
  return (
    <View style={styles.picker}>
      <View style={styles.pickerHead}>
        <Text style={styles.pickerTitle} accessibilityRole="header">
          {pick.done ? '主題選好了' : '選你的拿手主題'}
        </Text>
        {pick.done ? null : (
          <Text
            style={[styles.pickerClock, seconds <= 5 && { backgroundColor: '#C8371F', color: '#FFFFFF' }]}
            accessibilityLabel={`還有 ${seconds} 秒`}
          >
            {seconds}
          </Text>
        )}
      </View>
      <Text style={styles.pickNote}>你們各出一局的主題，1 比 1 時第三局隨機抽。</Text>
      <View style={styles.pickerGrid}>
        {pick.options.map((o) => {
          const chosen = pick.myPick === o.topicId;
          const closed = pick.done || pick.myPick !== null;
          return (
            <Pressable
              key={o.topicId}
              accessibilityRole="button"
              accessibilityState={{ selected: chosen, disabled: closed }}
              accessibilityLabel={o.name}
              accessibilityHint="選這個主題當你的那一局"
              disabled={closed}
              onPress={() => onPick(o.topicId)}
              style={({ pressed }) => [
                styles.topicCard,
                chosen && styles.topicChosen,
                closed && !chosen && { opacity: 0.4 },
                pressed && { transform: [{ scale: 0.97 }] },
              ]}
            >
              <Text style={[styles.topicName, chosen && { color: '#3E2100' }]} numberOfLines={2}>
                {o.name}
              </Text>
              {chosen ? <Text style={styles.topicMine}>我的主題</Text> : null}
            </Pressable>
          );
        })}
      </View>
      <View style={styles.waiting} accessibilityLiveRegion="polite">
        <Text style={styles.waitingText}>
          {opponentPicked ? `${opponentName}選好了` : `${opponentName}還在選`}
          {mine ? '' : '，沒選會隨機抽一個'}
        </Text>
      </View>
    </View>
  );
}
