/**
 * Category Survival (逛三園) stage. Draws the server's public view only: whose turn it is, the countdown, the answers
 * already accepted and who is out. The typed guess goes to the server (CS_SUBMIT); the client never judges it.
 * The visual timer follows the server deadline and runs independently of turn submissions.
 */
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, FlatList, StyleSheet, Text, TextInput, View } from 'react-native';
import { serverClock } from '../lib/api';
import { returnShouldSubmit } from '../lib/ime.logic';
import {
  boardOrder,
  canVoteInActiveVote,
  eliminationText,
  filterAcceptedAnswers,
  isMyTurn,
  outcomeLabel,
  type CsView,
} from '../lib/survival.logic';
import { DISPLAY_FONT, font, lip, makeThemedStyles, radius, space, usePalette } from '../theme';
import { Button } from './ui';
import { GOLD, useGameplayReduceMotion } from './play-feedback';
import { useRemaining } from './QuestionView';
import { lightHaptic } from '../lib/feedback';

export interface SurvivalStageProps {
  view: CsView;
  category: string;
  meId: string | undefined;
  nameOf: (userId: string) => string;
  /** my last refusal from the judge, e.g. a duplicate */
  notice: string | null;
  ticker: string[];
  maxChars: number;
  categoryRules?: string | null;
  onSubmit(text: string): void;
  onPass(): void;
  onVote?(voteId: string, choice: 'ACCEPT' | 'REJECT' | 'UNSURE'): void;
}

function TurnSpotlight({
  deadline,
  totalMs,
  mine,
  name,
}: {
  deadline: number;
  totalMs: number;
  mine: boolean;
  name: string;
}) {
  const styles = useStyles();
  const reduce = useGameplayReduceMotion();
  const left = useRemaining(deadline, true);
  const seconds = Math.ceil(left / 1000);
  const urgent = seconds > 0 && seconds <= 3;
  const time = useRef(new Animated.Value(1)).current;
  const pulse = useRef(new Animated.Value(0)).current;
  const crossed = useRef<string | null>(null);

  useEffect(() => {
    const ms = serverClock.remainingMs(deadline);
    time.setValue(Math.max(0, Math.min(1, ms / totalMs)));
    if (reduce || !ms) return;
    const frame = Animated.timing(time, {
      toValue: 0,
      duration: ms,
      easing: Easing.linear,
      useNativeDriver: true,
      isInteraction: false,
    });
    frame.start();
    return () => frame.stop();
  }, [deadline, reduce, time, totalMs]);

  useEffect(() => {
    pulse.setValue(0);
    if (!urgent || reduce) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 280, useNativeDriver: true, isInteraction: false }),
        Animated.timing(pulse, { toValue: 0, duration: 330, useNativeDriver: true, isInteraction: false }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, reduce, urgent]);

  useEffect(() => {
    const key = `${deadline}:${seconds}`;
    if (mine && urgent && crossed.current !== key) {
      crossed.current = key;
      lightHaptic();
    }
  }, [deadline, mine, seconds, urgent]);

  return (
    <View style={[styles.spot, mine && styles.spotMine, urgent && styles.spotUrgent]}>
      {urgent && !reduce && <Animated.View pointerEvents="none" style={[styles.urgentBorder, { opacity: pulse }]} />}
      <Text style={[styles.spotName, mine && styles.spotNameMine]} numberOfLines={1}>
        {mine ? '輪到你！' : `輪到 ${name}`}
      </Text>
      <View
        style={styles.spotTrack}
        accessibilityRole="progressbar"
        accessibilityLabel="本回合剩餘時間"
        accessibilityValue={{ min: 0, max: totalMs / 1000, now: seconds }}
      >
        <Animated.View
          style={[
            styles.spotFill,
            {
              backgroundColor: urgent ? '#FF9C82' : GOLD,
              transform: [{ scaleX: reduce ? Math.max(0, Math.min(1, left / totalMs)) : time }],
            },
          ]}
        />
      </View>
      <Text style={[styles.clock, mine && styles.spotNameMine]}>{seconds} 秒</Text>
    </View>
  );
}

export function SurvivalStage(p: SurvivalStageProps) {
  const styles = useStyles();
  const palette = usePalette();
  const { view, meId } = p;
  const mine = isMyTurn(view, meId);
  const [text, setText] = useState('');
  const [wallSearch, setWallSearch] = useState('');
  const [votedId, setVotedId] = useState<string | null>(null);
  const lastChange = useRef(0);
  // passing knocks me out, so it takes a second tap
  const [confirmPass, setConfirmPass] = useState(false);
  const meAlive = view.players.find((x) => x.id === meId)?.alive ?? false;
  // a new turn clears what I was typing for the last one
  useEffect(() => {
    if (!mine) setText('');
    setConfirmPass(false);
  }, [mine, view.currentPlayerId]);
  const submit = () => {
    const t = text.trim();
    if (!t || !mine) return;
    p.onSubmit(t);
    setText('');
  };
  const current = view.currentPlayerId;

  return (
    <View style={styles.wrap}>
      <View style={styles.board} accessibilityRole="header" accessibilityLabel={`本局分類：${p.category}`}>
        <Text style={styles.boardKicker}>逛三園・{outcomeLabel(view.settings.outcome)}</Text>
        <Text style={styles.boardTitle} numberOfLines={2} adjustsFontSizeToFit>
          {p.category}
        </Text>
        {p.categoryRules ? <Text style={styles.boardKicker}>{p.categoryRules}</Text> : null}
        {view.wordChainNextEdge ? <Text style={styles.duel}>接龍開頭：{view.wordChainNextEdge}</Text> : null}
        {view.twoPlayerVetoWarning ? <Text style={styles.boardKicker}>兩人共識模式：對手擁有否決權</Text> : null}
        {view.finalDuel ? <Text style={styles.duel}>最終對決</Text> : null}
      </View>

      {view.phase === 'CATEGORY_REVEAL' ? (
        <Text style={styles.reveal} accessibilityLiveRegion="polite">
          分類揭曉！準備輪流說出屬於這個分類的答案。
        </Text>
      ) : null}

      {view.phase === 'TURN' && current && view.turnDeadline !== null ? (
        <TurnSpotlight
          deadline={view.turnDeadline}
          totalMs={view.settings.turnSeconds * 1000}
          mine={mine}
          name={p.nameOf(current)}
        />
      ) : null}

      <View style={styles.order} accessibilityLabel="出場順序">
        {boardOrder(view).map((pl) => {
          const on = pl.id === current && view.phase === 'TURN';
          return (
            <View
              key={pl.id}
              style={[styles.seat, on && styles.seatOn, !pl.alive && styles.seatOut]}
              accessibilityLabel={`${pl.id === meId ? '你' : p.nameOf(pl.id)}，${
                pl.alive ? `存活，答對 ${pl.accepted} 個` : `出局，${eliminationText[pl.eliminatedReason ?? 'TIMEOUT']}`
              }`}
            >
              <Text style={[styles.seatName, !pl.alive && styles.seatNameOut]} numberOfLines={1}>
                {pl.id === meId ? '你' : p.nameOf(pl.id)}
              </Text>
              <Text style={styles.seatMeta}>
                {pl.alive ? `${pl.accepted}` : eliminationText[pl.eliminatedReason ?? 'TIMEOUT']}
              </Text>
            </View>
          );
        })}
      </View>

      {mine ? (
        <View style={styles.answer}>
          <TextInput
            value={text}
            onChangeText={(v) => {
              lastChange.current = Date.now();
              setText(v);
            }}
            placeholder="說出一個答案"
            placeholderTextColor={palette.inkSoft}
            maxLength={p.maxChars}
            autoFocus
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="send"
            submitBehavior="submit"
            accessibilityLabel="你的答案"
            onSubmitEditing={() => {
              if (returnShouldSubmit(text, lastChange.current, Date.now())) submit();
            }}
            style={styles.input}
          />
          {p.notice ? (
            <Text style={styles.notice} accessibilityLiveRegion="assertive">
              {p.notice}
            </Text>
          ) : null}
          <View style={styles.actions}>
            <Button label="送出" icon="check" compact onPress={submit} disabled={!text.trim()} />
            <Button
              label={confirmPass ? '確定放棄並出局' : '放棄這回合'}
              kind={confirmPass ? 'danger' : 'quiet'}
              compact
              onPress={() => (confirmPass ? p.onPass() : setConfirmPass(true))}
              accessibilityHint="放棄會直接出局"
            />
          </View>
        </View>
      ) : view.phase === 'TURN' && !meAlive ? (
        <Text style={styles.out}>你已出局，可以繼續觀戰到結束。</Text>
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

      {view.phase === 'VOTING' && view.activeVote ? (
        <View style={styles.answer} accessibilityLiveRegion="polite" accessibilityLabel="共識投票進行中">
          <Text style={styles.wallTitle}>
            共識投票：{p.nameOf(view.activeVote.submitterId)} 提交「{view.activeVote.candidateText}」
          </Text>
          <Text style={styles.wallEmpty}>
            已投票 {view.activeVote.votedCount}/{view.activeVote.totalEligible}（所有具資格玩家皆須同意）
          </Text>
          {canVoteInActiveVote(view, meId) && p.onVote && votedId !== view.activeVote.voteId ? (
            <View style={styles.actions}>
              <Button
                label="同意"
                compact
                onPress={() => {
                  setVotedId(view.activeVote!.voteId);
                  p.onVote!(view.activeVote!.voteId, 'ACCEPT');
                }}
              />
              <Button
                label="反對"
                kind="danger"
                compact
                onPress={() => {
                  setVotedId(view.activeVote!.voteId);
                  p.onVote!(view.activeVote!.voteId, 'REJECT');
                }}
              />
              <Button
                label="不確定"
                kind="quiet"
                compact
                onPress={() => {
                  setVotedId(view.activeVote!.voteId);
                  p.onVote!(view.activeVote!.voteId, 'UNSURE');
                }}
              />
            </View>
          ) : null}
        </View>
      ) : null}

      <View style={styles.wall} accessibilityLabel={`已說過的答案，共 ${view.accepted.length} 個`}>
        <Text style={styles.wallTitle}>已說過（{view.accepted.length}）</Text>
        {view.accepted.length > 6 ? (
          <TextInput
            value={wallSearch}
            onChangeText={setWallSearch}
            placeholder="搜尋已出現答案"
            placeholderTextColor={palette.inkSoft}
            accessibilityLabel="搜尋已出現答案"
            style={styles.input}
          />
        ) : null}
        {view.accepted.length === 0 ? (
          <Text style={styles.wallEmpty}>還沒有人答對。</Text>
        ) : (
          <FlatList
            data={filterAcceptedAnswers([...view.accepted].reverse(), wallSearch)}
            keyExtractor={(item, idx) => `${item.canonical}-${idx}`}
            style={{ maxHeight: 220 }}
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
            renderItem={({ item, index }) => (
              <Text
                style={[
                  styles.word,
                  item.playerId === meId && styles.wordMine,
                  index === 0 && !wallSearch && { fontWeight: '800' },
                ]}
              >
                {item.canonical} · {item.playerId === meId ? '你' : p.nameOf(item.playerId)}
              </Text>
            )}
          />
        )}
      </View>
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
      paddingVertical: space.lg,
      paddingHorizontal: space.lg,
      alignItems: 'center',
      gap: space.xs,
    },
    boardKicker: { color: palette.chalkDeep, fontSize: font.small, fontWeight: '800', letterSpacing: 2 },
    boardTitle: { color: palette.white, fontFamily: DISPLAY_FONT, fontSize: font.hero, textAlign: 'center' },
    duel: {
      marginTop: space.xs,
      color: palette.ink,
      backgroundColor: palette.gold,
      borderRadius: radius.pill,
      overflow: 'hidden',
      paddingHorizontal: space.md,
      paddingVertical: space.xxs,
      fontWeight: '900',
      fontSize: font.small,
    },
    reveal: { color: palette.ink, fontSize: font.lead, fontWeight: '700', textAlign: 'center' },
    spot: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: space.md,
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.md,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
    },
    spotMine: { backgroundColor: palette.navyFill, borderColor: palette.navyDeep },
    spotUrgent: { borderColor: palette.wrong },
    spotName: { flexShrink: 1, maxWidth: '49%', color: palette.ink, fontFamily: DISPLAY_FONT, fontSize: font.title },
    spotNameMine: { color: palette.white },
    clock: { color: palette.navy, fontFamily: DISPLAY_FONT, fontSize: font.body, minWidth: 43, textAlign: 'right' },
    spotTrack: {
      flex: 1,
      height: 12,
      backgroundColor: palette.navySoft,
      borderRadius: radius.pill,
      overflow: 'hidden',
    },
    spotFill: { height: 12, borderRadius: radius.pill, backgroundColor: GOLD, transformOrigin: 'left center' },
    urgentBorder: {
      position: 'absolute',
      left: 0,
      top: 0,
      right: 0,
      bottom: 0,
      borderWidth: 2,
      borderRadius: radius.tile,
      borderColor: '#FF9C82',
    },
    order: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    seat: {
      minWidth: 72,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      borderRadius: radius.md,
      backgroundColor: palette.plaster,
      borderWidth: 1,
      borderColor: palette.line,
      alignItems: 'center',
    },
    seatOn: { borderColor: palette.corgi, borderWidth: 2, backgroundColor: palette.corgiSoft },
    seatOut: { opacity: 0.55 },
    seatName: { color: palette.ink, fontWeight: '800', fontSize: font.small, maxWidth: 96 },
    seatNameOut: { textDecorationLine: 'line-through' },
    seatMeta: { color: palette.inkSoft, fontSize: font.caption, fontWeight: '700' },
    answer: {
      gap: space.sm,
      padding: space.md,
      backgroundColor: palette.plaster,
      borderRadius: radius.lg,
      borderWidth: 2,
      borderColor: palette.corgi,
    },
    input: {
      minHeight: 52,
      fontSize: font.lead,
      color: palette.ink,
      borderBottomWidth: 2,
      borderBottomColor: palette.line,
      paddingHorizontal: space.sm,
    },
    notice: { color: palette.wrong, fontSize: font.small, fontWeight: '700' },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, justifyContent: 'space-between' },
    out: { color: palette.inkSoft, fontSize: font.body, textAlign: 'center' },
    ticker: { gap: space.xxs },
    tickerLine: { color: palette.ink, fontSize: font.body, fontWeight: '700' },
    tickerOld: { color: palette.inkSoft, fontWeight: '400', fontSize: font.small },
    wall: { gap: space.sm },
    wallTitle: { color: palette.inkSoft, fontSize: font.small, fontWeight: '800' },
    wallItems: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
    wallEmpty: { color: palette.inkSoft, fontSize: font.small },
    word: {
      color: palette.ink,
      backgroundColor: palette.plaster,
      borderWidth: 1,
      borderColor: palette.line,
      borderRadius: radius.pill,
      overflow: 'hidden',
      paddingHorizontal: space.md,
      paddingVertical: space.xxs,
      fontSize: font.small,
    },
    wordMine: { borderColor: palette.corgi, backgroundColor: palette.corgiSoft },
  }),
);
