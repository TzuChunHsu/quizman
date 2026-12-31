/**
 * 極限攻防 (Quiz Duel) stage. Draws the server's public duel view only: two chess clocks, whose turn it is, the
 * question on screen and the leg score. The typed answer goes to the server (DUEL_ANSWER); the client never judges
 * and never decides time. The running clock is drawn from turnStartedAt + clock with the server-aligned clock.
 *
 * Image first (Owner, 2026-12-18): the picture takes everything the clocks and the one-row answer box leave, and the
 * page never scrolls. An open keyboard turns the clocks compact and the picture shrinks above it, never under it.
 * A text question (ADR 0041) takes the picture's place in letters as large as the card allows.
 */
import { GOLD_LIP, stageChrome as ink } from '../lib/stage-chrome';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  legDuration,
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
import { DISPLAY_FONT, font, makeThemedStyles } from '../theme';
import { useRemaining, useRemainingBeat } from './QuestionView';
import { duelBeatKind, duelCoinDeadline } from '../lib/duel-motion.logic';
import { CoinToss } from './coin-toss';
import { cue } from '../lib/feedback';
import { useGameplayReduceMotion } from './play-feedback';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { CorrectBurst } from './correct-burst';
import { MotionSprite } from './MotionSprite';
import { CutPanel, LEAN, LeanFace, LeanTag } from './block';
import { StageBand } from './stage-hud';
import { TurnBoard } from './turn-board';

export interface DuelStageProps {
  view: DuelView;
  questions: Record<string, PublicQuestion>;
  meId: string | undefined;
  nameOf: (userId: string) => string;
  /** what each player wears; missing means the plain tag */
  outfitOf?: (userId: string) => EquipmentArt | undefined;
  ticker: string[];
  answerEffect?: { key: string; userId: string } | null;
  sceneBackground?: boolean;
  notice: string | null;
  offline?: boolean;
  onClose(): void;
  /** ranked topic pick: the topic of every leg */
  legs?: DuelLegTopic[];
  maxScalars?: number;
  onAnswer(rev: number, text: string): void;
  onSkip(rev: number): void;
}

/** Rounds won so far, one mark for each that is needed. */
function LegPips({ won, need }: { won: number; need: number }) {
  return (
    <View style={{ flexDirection: 'row', gap: 4 }}>
      {Array.from({ length: need }, (_, i) => (
        <View key={i} style={[pip.dot, LEAN, i < won && pip.won]} />
      ))}
    </View>
  );
}
const pip = StyleSheet.create({
  dot: {
    width: 18,
    height: 12,
    borderRadius: 3,
    backgroundColor: 'rgba(8, 20, 70, 0.85)',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  won: { backgroundColor: '#FFD24A', borderColor: '#FFD24A' },
});

/** The rival's clock beside the round while the keyboard leaves room for one plate only. */
function RivalClock({ view, userId }: { view: DuelView; userId: string }) {
  const deadline = runningDeadline(view, userId);
  const running = useRemaining(deadline ?? 0, deadline !== null);
  const seconds = Math.ceil((deadline !== null ? running : (view.clocks[userId] ?? 0)) / 1000);
  return (
    <LeanTag
      text={`${view.leg === 2 ? '決勝局' : '第 ' + (view.leg + 1) + ' 局'} · 對手 ${seconds} 秒`}
      size={16}
      style={{ alignSelf: 'center' }}
    />
  );
}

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
  const color = starts
    ? '#FFE27A'
    : phase === 'your-handoff'
      ? '#9BE5FE'
      : phase === 'their-handoff'
        ? '#FFABA0'
        : '#FFD47F';
  const offset = phase === 'your-handoff' ? -12 : phase === 'their-handoff' ? 12 : 0;
  return (
    <Animated.View
      style={[
        styles.phaseBeat,
        !reduce && {
          opacity: travel.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }),
          transform: [{ translateX: travel.interpolate({ inputRange: [0, 1], outputRange: [offset, 0] }) }],
        },
      ]}
    >
      {starts ? null : (
        <MotionSprite
          kind="handoff"
          size={38}
          play={!countdown.expired}
          event={view.phaseEndsAt ?? undefined}
          mirror={phase === 'their-handoff'}
        />
      )}
      <View style={[styles.phaseCopy, starts && { alignItems: 'center' }]} accessibilityLiveRegion="polite">
        <Text style={[styles.phaseTitle, { color }]}>{heading}</Text>
        <Text style={styles.phaseDetail}>{detail}</Text>
      </View>
    </Animated.View>
  );
}

/** The deciding round: my own last three seconds are heard. Renders nothing. */
function DeciderHeartbeat({ deadline }: { deadline: number }) {
  const { seconds } = useRemainingBeat(deadline, Number.MAX_SAFE_INTEGER, true);
  const last = useRef(seconds);
  useEffect(() => {
    if (seconds < last.current && seconds >= 1 && seconds <= 3) cue('heartbeat');
    last.current = seconds;
  }, [seconds]);
  return null;
}

export function DuelStage(p: DuelStageProps) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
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
  // the coin decides who starts, so the plates roll only after it has landed
  const [answering, setAnswering] = useState(meId ?? view.active);
  if (!toss && answering !== view.active) setAnswering(view.active);
  const landsAt = toss ? duelCoinDeadline(view.phaseEndsAt, view.rules.legBreakMs ?? 0, view.coinFlipMs ?? 0) : null;
  const myDeadline = meId && view.leg === 2 ? runningDeadline(view, meId) : null;
  return (
    <View ref={ref} onLayout={onLayout} style={{ flex: 1, paddingBottom: keyboardUp ? cover + 6 : 0 }}>
      <StageBand
        sceneBackground={p.sceneBackground}
        closeLabel="離開房間"
        onClose={p.onClose}
        progress={
          keyboardUp ? (
            <RivalClock view={view} userId={opp} />
          ) : (
            <LeanTag
              tone={view.leg === 2 ? 'red' : 'gold'}
              text={
                view.leg === 2
                  ? '決勝局 · 每人 ' + legDuration(view) / 1000 + ' 秒'
                  : `第 ${Math.min(view.leg + 1, view.legs)} / ${view.legs} 局${topic ? `　${topic}` : ''}`
              }
              size={topic ? 14 : 16}
              style={styles.leg}
            />
          )
        }
        trailing={<View style={{ width: 42 }} />}
      >
        <View style={{ position: 'relative' }}>
          <TurnBoard
            active={answering}
            next={answering === opp ? (meId ?? null) : opp}
            compact={keyboardUp}
            player={(id) => {
              const me = id === meId;
              const won = view.legsWon[id] ?? 0;
              const ms = view.clocks[id] ?? 0;
              return {
                name: p.nameOf(id),
                outfit: p.outfitOf?.(id),
                me,
                deadline: runningDeadline(view, id),
                ms,
                fullMs: legDuration(view),
                status: me ? '換你答' : '作答中',
                label: `${me ? '你' : p.nameOf(id)}，剩 ${Math.ceil(ms / 1000)} 秒，贏 ${won} 局`,
                extra: <LegPips won={won} need={Math.floor(view.legs / 2) + 1} />,
              };
            }}
          />
          {p.answerEffect && p.answerEffect.userId === meId && (view.phase === 'HANDOFF' || view.phase === 'TURN') ? (
            <CorrectBurst key={p.answerEffect.key} size={90} placement="left" />
          ) : null}
        </View>
        <View style={styles.rail} />
      </StageBand>
      {myDeadline !== null ? <DeciderHeartbeat deadline={myDeadline} /> : null}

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
          <QuestionPicture
            key={q.questionId}
            media={q.media}
            live={view.phase === 'TURN'}
            deadline={runningDeadline(view, view.active)}
          />
        ) : (
          <View style={styles.textQuestion}>{q?.promptText ? <FittedPrompt text={q.promptText} /> : null}</View>
        )}
        {mine ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`跳過，扣 ${view.rules.skipPenaltyMs / 1000} 秒`}
            accessibilityHint="換一題，仍然是你的回合"
            hitSlop={8}
            disabled={p.offline}
            onPress={() => p.onSkip(view.rev)}
            style={styles.skip}
          >
            {({ pressed }) => (
              <>
                <LeanFace tone="blue" depth={5} pressed={pressed} />
                <Text style={styles.skipText} allowFontScaling={false}>
                  跳過 −{view.rules.skipPenaltyMs / 1000} 秒
                </Text>
              </>
            )}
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
              <LeanTag
                tone="red"
                size={15}
                text={
                  wrong + 1 === view.rules.maxWrongPerQuestion
                    ? '再錯就換題'
                    : `答錯 ${wrong} / ${view.rules.maxWrongPerQuestion}`
                }
              />
            ) : null}
          </View>
        ) : null}
      </View>

      {/* the ticker already knows who starts, so it waits until the coin has landed and gone */}
      {p.ticker.length && !keyboardUp && !toss ? (
        <Text style={styles.ticker} numberOfLines={1} accessibilityLabel={`最新動態：${p.ticker[0]}`}>
          {p.ticker[0]}
        </Text>
      ) : null}

      {/* one place at the bottom for whatever this phase needs, so the picture never changes size with it */}
      <View
        style={
          keyboardUp
            ? { paddingHorizontal: 10, paddingTop: 6 }
            : [styles.dock, { paddingBottom: Math.max(insets.bottom, 12) }]
        }
      >
        {mine ? (
          <>
            <AnswerBar
              disabled={p.offline}
              turn={view.rev}
              placeholder="輸入答案"
              maxLength={maxLength}
              canSend={(value) => canSendDuelAnswer(value, p.maxScalars)}
              onSend={(value) => p.onAnswer(view.rev, value)}
              onSkip={() => p.onSkip(view.rev)}
              notice={p.notice ?? (keyboardUp && p.ticker[0]?.includes('扣 ') ? p.ticker[0] : null)}
            />
            {keyboardUp ? null : (
              <Text style={styles.rule}>答對換對手；答錯扣 {view.rules.wrongPenaltyMs / 1000} 秒，可以再答</Text>
            )}
          </>
        ) : view.phase === 'TURN' ? (
          <Text style={styles.waitingText}>{p.nameOf(view.active)}正在想，答對就換你</Text>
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
    leg: { alignSelf: 'center', maxWidth: '100%' },
    rail: { height: 5, backgroundColor: GOLD_LIP },
    skip: {
      position: 'absolute',
      right: 8,
      top: 8,
      height: 43,
      justifyContent: 'center',
      paddingHorizontal: 18,
      paddingBottom: 5,
    },
    skipText: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 16 },
    dock: { minHeight: 92, paddingTop: 10, paddingHorizontal: 14, justifyContent: 'center' },
    status: { color: palette.white, fontFamily: DISPLAY_FONT, fontSize: font.lead, textAlign: 'center' },
    phaseBeat: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', alignSelf: 'stretch', gap: 12 },
    phaseCopy: { gap: 1 },
    phaseTitle: { fontFamily: DISPLAY_FONT, fontSize: font.title },
    phaseDetail: { color: ink.ink, fontSize: font.body, fontFamily: DISPLAY_FONT },
    card: { flex: 1, minHeight: 90, overflow: 'hidden' },
    // clear of the skip key
    textQuestion: { flex: 1, paddingTop: 52, paddingBottom: 8, paddingHorizontal: 18 },
    textFoot: { justifyContent: 'center', minHeight: 32 },
    promptRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 16,
      minHeight: 52,
      borderTopWidth: 5,
      borderTopColor: GOLD_LIP,
    },
    prompt: { flex: 1, color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 23 },
    hint: { color: '#FFE27A', fontSize: 16, fontFamily: DISPLAY_FONT },
    pickNote: { color: '#DCE6FF', fontSize: font.body, fontFamily: DISPLAY_FONT, textAlign: 'center' },
    waitingText: { color: '#E8EEFF', fontFamily: DISPLAY_FONT, fontSize: font.lead, textAlign: 'center' },
    rule: { color: '#DCE6FF', fontSize: font.small, textAlign: 'center', marginTop: 5, fontFamily: DISPLAY_FONT },
    ticker: { color: ink.ink, fontSize: font.small + 1, fontFamily: DISPLAY_FONT, textAlign: 'center' },
    picker: { flex: 1, justifyContent: 'center', gap: 16, paddingTop: 44 },
    pickerHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 },
    pickerTitle: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 28 },
    pickerClock: {
      minWidth: 44,
      color: '#FFE27A',
      fontFamily: DISPLAY_FONT,
      fontSize: 38,
      lineHeight: 48,
      fontVariant: ['tabular-nums'],
    },
    pickerGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    topicCard: { flexBasis: '47%', flexGrow: 1, minHeight: 96, alignItems: 'center', justifyContent: 'center', gap: 4 },
    topicName: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: font.title, textAlign: 'center' },
    topicMine: { color: '#6B3D00', fontFamily: DISPLAY_FONT, fontSize: font.small },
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
            style={[styles.pickerClock, seconds <= 5 && { color: '#FF9C90' }]}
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
            <CutPanel
              key={o.topicId}
              tone={chosen ? 'gold' : 'panel'}
              gold={chosen}
              label={chosen ? `${o.name}，我的主題` : o.name}
              selected={chosen}
              disabled={closed}
              onPress={() => onPick(o.topicId)}
              style={[styles.topicCard, short && { minHeight: 68 }, closed && !chosen && { opacity: 0.4 }]}
            >
              <Text style={[styles.topicName, chosen && { color: '#4A2300' }]} numberOfLines={2}>
                {o.name}
              </Text>
              {chosen ? <Text style={styles.topicMine}>我的主題</Text> : null}
            </CutPanel>
          );
        })}
      </View>
      <View accessibilityLiveRegion="polite">
        <Text style={styles.waitingText}>
          {opponentPicked ? `${opponentName}選好了` : `${opponentName}還在選`}
          {mine ? '' : '，沒選會隨機抽一個'}
        </Text>
      </View>
    </View>
  );
}
