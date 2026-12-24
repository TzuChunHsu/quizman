/**
 * 極限攻防 (Quiz Duel) stage. Draws the server's public duel view only: two chess clocks, whose turn it is, the
 * question on screen and the leg score. The typed answer goes to the server (DUEL_ANSWER); the client never judges
 * and never decides time. The running clock is drawn from turnStartedAt + clock with the server-aligned clock.
 *
 * Image first (Owner, 2026-12-18): the picture takes everything the clocks and the one-row answer box leave, and the
 * page never scrolls. An open keyboard turns the clocks compact and the picture shrinks above it, never under it.
 * A text question (ADR 0041) takes the picture's place in letters as large as the card allows.
 */
import { stageChrome as ink } from '../lib/stage-chrome';
import { useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import {
  canSendDuelAnswer,
  legTopicText,
  runningDeadline,
  type DuelLegTopic,
  type DuelTopicPick,
  type DuelView,
} from '../lib/duel.logic';
import { useKeyboardCover } from '../lib/use-keyboard-cover';
import { AnswerBar } from './answer-bar';
import { QuestionPicture } from './question-picture';
import { FittedPrompt } from './stage-prompt';
import { lengthHintText } from '../lib/ime.logic';
import type { PublicQuestion } from '../lib/types';
import { DISPLAY_FONT, font, makeThemedStyles, space } from '../theme';
import { useRemaining, useRemainingBeat } from './QuestionView';
import { duelBeatKind, duelCoinDeadline } from '../lib/duel-motion.logic';
import { CoinToss } from './coin-toss';
import { useGameplayReduceMotion } from './play-feedback';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { ClockTag } from './clock-tag';
import { CorrectBurst } from './correct-burst';
import { Icon } from './icons';
import { MotionSprite } from './MotionSprite';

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
  const countdown = useRemainingBeat(
    view.phaseEndsAt ?? 0,
    Number.MAX_SAFE_INTEGER, // only the server's deadline bounds this pause; handoff duration is not in the view
    phase !== 'none' && view.phaseEndsAt !== null,
  );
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

  // the coin toss tells its own story in the middle of the stage
  if (compact || toss) return null;
  // the running name tag already says whose turn it is
  if (phase === 'none') return view.phase === 'TURN' ? null : <Text style={styles.status}>比賽結束</Text>;

  // nobody has used a second yet: this is the opening, not a change of turns
  const opening = view.leg === 0 && Object.values(view.clocks).every((ms) => ms === view.rules.initialMs);
  const starts = phase === 'leg' || opening;
  const heading = starts ? `第 ${view.leg + 1} 局` : mine ? '輪到你' : '換對手作答';
  const detail = `${mine ? '你' : activeName}${starts ? '先答' : '接手'}，${countdown.seconds} 秒後開始`;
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
      {starts ? (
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
  const { view, meId } = p;
  const opp = Object.keys(view.clocks).find((u) => u !== meId) ?? view.active;
  const mine = view.phase === 'TURN' && view.active === meId;
  const onScreen = view.current[view.active];
  const q = onScreen !== null && onScreen !== undefined ? p.questions[String(onScreen)] : undefined;
  const { ref, onLayout, cover, up: keyboardUp } = useKeyboardCover();
  const topic = p.legs ? legTopicText(p.legs, Math.min(view.leg, view.legs - 1), meId, () => '對手') : null;
  const maxLength = p.maxScalars ?? 64;
  const hint = q ? lengthHintText(q.lengthHint) : null;
  const wrong = view.phase === 'TURN' ? view.wrongOnCurrent : 0;
  const toss = view.phase === 'LEG_BREAK' ? view.coin : undefined;
  const opening = view.leg === 0 && Object.values(view.clocks).every((ms) => ms === view.rules.initialMs);
  const landsAt = toss ? duelCoinDeadline(view.phaseEndsAt, view.rules.legBreakMs ?? 0, view.coinFlipMs ?? 0) : null;
  return (
    <View ref={ref} onLayout={onLayout} style={[styles.wrap, { paddingBottom: keyboardUp ? cover + 6 : 0 }]}>
      <View style={[styles.clocks, keyboardUp && { paddingTop: 0, paddingRight: 48 }]}>
        {meId ? (
          <Clock view={view} userId={meId} name={p.nameOf(meId)} me outfit={p.outfitOf?.(meId)} compact={keyboardUp} />
        ) : null}
        <Clock view={view} userId={opp} name={p.nameOf(opp)} outfit={p.outfitOf?.(opp)} compact={keyboardUp} />
      </View>

      <View style={styles.card}>
        {toss && landsAt !== null ? (
          <CoinToss
            key={`toss-${view.leg}`}
            face={toss}
            winner={view.active}
            meId={meId}
            opponentId={opp}
            nameOf={p.nameOf}
            outfitOf={p.outfitOf}
            landsAt={landsAt}
          />
        ) : q?.media ? (
          <QuestionPicture media={q.media} live={view.phase === 'TURN'} />
        ) : (
          <View style={styles.textQuestion}>{q?.promptText ? <FittedPrompt text={q.promptText} /> : null}</View>
        )}
        {/* a turn passes on only after a right answer, so a handoff to the rival is mine */}
        {duelBeatKind(view.phase, view.active === meId, !!toss) === 'their-handoff' && !opening ? (
          <CorrectBurst key={`hit-${view.leg}-${view.rev}`} />
        ) : null}
        <Text style={styles.kicker} numberOfLines={1} allowFontScaling={false}>
          第 {Math.min(view.leg + 1, view.legs)} / {view.legs} 局{topic ? `　${topic}` : ''}
        </Text>
        {mine ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`跳過，扣 ${view.rules.skipPenaltyMs / 1000} 秒`}
            accessibilityHint="換一題，仍然是你的回合"
            hitSlop={8}
            onPress={() => p.onSkip(view.rev)}
            style={({ pressed }) => [styles.skip, pressed && { opacity: 0.7 }]}
          >
            <Text style={styles.skipText} allowFontScaling={false}>
              跳過 −{view.rules.skipPenaltyMs / 1000} 秒
            </Text>
          </Pressable>
        ) : null}
        {q && (q.media || hint || wrong > 0) ? (
          <View style={[styles.promptRow, !q.media && styles.textFoot]}>
            {q.media ? (
              <Text style={styles.prompt} accessibilityRole="header" numberOfLines={1} adjustsFontSizeToFit>
                {q.promptText || '這是什麼？'}
              </Text>
            ) : null}
            {hint ? <Text style={styles.hint}>答案 {hint}</Text> : null}
            {wrong > 0 ? (
              <Text style={[styles.hint, styles.wrong]}>
                答錯 {wrong} / {view.rules.maxWrongPerQuestion}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>

      {p.ticker.length && !keyboardUp ? (
        <Text style={styles.ticker} numberOfLines={1} accessibilityLabel={`最新動態：${p.ticker[0]}`}>
          {p.ticker[0]}
        </Text>
      ) : null}

      {/* one place at the bottom for whatever this phase needs, so the picture never changes size with it */}
      <View style={!keyboardUp && styles.dock}>
        {mine ? (
          <>
            <AnswerBar
              turn={view.rev}
              placeholder="輸入答案"
              maxLength={maxLength}
              canSend={(value) => canSendDuelAnswer(value, p.maxScalars)}
              onSend={(value) => p.onAnswer(view.rev, value)}
              onSkip={() => p.onSkip(view.rev)}
              notice={p.notice}
            />
            {keyboardUp ? null : (
              <Text style={styles.rule}>答對換對手；答錯扣 {view.rules.wrongPenaltyMs / 1000} 秒，可以再答</Text>
            )}
          </>
        ) : view.phase === 'TURN' ? (
          <View style={styles.waiting}>
            <Text style={styles.waitingText}>{p.nameOf(view.active)}正在想，答對就換你</Text>
          </View>
        ) : (
          <DuelPhaseBeat
            key={`${view.phase}:${view.leg}:${view.active}:${view.phaseEndsAt ?? ''}`}
            view={view}
            mine={view.active === meId}
            activeName={p.nameOf(view.active)}
            compact={keyboardUp}
          />
        )}
      </View>
    </View>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    wrap: { flex: 1, gap: space.sm },
    kicker: {
      position: 'absolute',
      left: 0,
      top: 0,
      maxWidth: '64%',
      color: '#FFFFFF',
      fontFamily: DISPLAY_FONT,
      fontSize: 14,
      lineHeight: 18,
      backgroundColor: '#3D5C96',
      paddingHorizontal: 12,
      paddingVertical: 4,
      borderBottomRightRadius: 14,
      overflow: 'hidden',
    },
    skip: {
      position: 'absolute',
      right: 8,
      top: 8,
      minHeight: 34,
      justifyContent: 'center',
      paddingHorizontal: 12,
      borderRadius: 17,
      backgroundColor: '#0D182BD9',
      borderWidth: 1.5,
      borderColor: '#8FB6F0',
    },
    skipText: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 14 },
    clocks: { flexDirection: 'row', gap: 8, alignSelf: 'stretch', paddingTop: 48 },
    dock: { minHeight: 78, justifyContent: 'center' },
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
    card: {
      flex: 1,
      minHeight: 90,
      borderRadius: 20,
      overflow: 'hidden',
      borderWidth: 2,
      borderColor: '#4A6EB0',
      backgroundColor: '#14294F',
    },
    // clear of the leg label and the skip button on the card's top edge
    textQuestion: { flex: 1, paddingTop: 46, paddingBottom: 8, paddingHorizontal: 14 },
    textFoot: { justifyContent: 'center', minHeight: 32 },
    promptRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, minHeight: 38 },
    prompt: { flex: 1, color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: font.lead },
    hint: { color: '#C9D6EC', fontSize: font.small, fontWeight: '800' },
    wrong: {
      color: '#FFFFFF',
      backgroundColor: '#C8371F',
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 9,
      overflow: 'hidden',
    },
    pickNote: { color: '#D5E0F2', fontSize: font.body, fontWeight: '700', textAlign: 'center' },
    waiting: { paddingVertical: 10, paddingHorizontal: 14, borderRadius: 16, backgroundColor: '#0D182BD9' },
    waitingText: { color: '#E3ECFA', fontFamily: DISPLAY_FONT, fontSize: font.lead, textAlign: 'center' },
    rule: { color: '#D5E0F2', fontSize: font.small, textAlign: 'center', marginTop: 5, fontWeight: '700' },
    ticker: { color: ink.ink, fontSize: font.small + 1, fontWeight: '800', textAlign: 'center' },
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
  const short = useWindowDimensions().height < 720;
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
                short && { minHeight: 62 },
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
