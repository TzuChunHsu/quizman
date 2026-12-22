/**
 * Category Survival (逛三園) stage. Draws the server's public view only: whose turn it is, the countdown, the answers
 * already accepted and who is out. The typed guess goes to the server (CS_SUBMIT); the client never judges it.
 * The visual timer follows the server deadline and runs independently of turn submissions.
 */
import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { ClockTag } from './clock-tag';
import type { BannerSide } from './player-card';
import { PlaySprite } from './play-feedback';
import { returnShouldSubmit } from '../lib/ime.logic';
import {
  boardOrder,
  canChallenge,
  canVoteInActiveVote,
  eliminationText,
  filterAcceptedAnswers,
  isMyTurn,
  localDuplicate,
  outcomeLabel,
  validationModeLabel,
  voteRuleText,
  type CsView,
} from '../lib/survival.logic';
import { DISPLAY_FONT, font } from '../theme';
import { Button } from './ui';
import { useRemaining } from './QuestionView';
import { lightHaptic } from '../lib/feedback';

export interface SurvivalStageProps {
  view: CsView;
  category: string;
  meId: string | undefined;
  nameOf: (userId: string) => string;
  /** what each player wears; missing means the plain tag */
  outfitOf?: (userId: string) => EquipmentArt | undefined;
  /** my last refusal from the judge, e.g. a duplicate */
  notice: string | null;
  ticker: string[];
  maxChars: number;
  categoryRules?: string | null;
  onSubmit(text: string): void;
  onPass(): void;
  onVote?(voteId: string, choice: 'ACCEPT' | 'REJECT' | 'UNSURE'): void;
  onChallenge?(pendingId: string, action: 'CHALLENGE' | 'ACCEPT'): void;
}

/**
 * Answer wall (V7 §6): sits above the input so the player sees what was already said while typing. Two rows of chips
 * that scroll sideways, newest first, with a search box and the total. Never shows rejected guesses.
 */
function AnswerWall({
  accepted,
  meId,
  nameOf,
}: {
  accepted: CsView['accepted'];
  meId: string | undefined;
  nameOf: (id: string) => string;
}) {
  const [q, setQ] = useState('');
  const list = filterAcceptedAnswers([...accepted].reverse(), q);
  const rows: [typeof list, typeof list] = [[], []];
  list.forEach((a, i) => rows[i % 2]!.push(a));
  return (
    <View style={styles.wall} accessibilityLabel={`已說過的答案，共 ${accepted.length} 個`}>
      <View style={styles.wallHead}>
        <Text style={styles.wallTitle}>已說過（{accepted.length}）</Text>
        {accepted.length > 6 ? (
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder="搜尋"
            placeholderTextColor="#8093B3"
            accessibilityLabel="搜尋已出現答案"
            style={styles.wallSearch}
          />
        ) : null}
      </View>
      {accepted.length === 0 ? (
        <Text style={styles.wallEmpty}>還沒有人答對。</Text>
      ) : list.length === 0 ? (
        <Text style={styles.wallEmpty}>沒有符合「{q.trim()}」的答案。</Text>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <View style={styles.wallRows}>
            {rows.map((row, r) => (
              <View key={r} style={styles.wallItems}>
                {row.map((item, idx) => (
                  <Text
                    key={`${item.canonical}-${idx}`}
                    style={[
                      styles.word,
                      item.playerId === meId && styles.wordMine,
                      r === 0 && idx === 0 && !q && { fontWeight: '800' },
                    ]}
                    accessibilityLabel={`${item.canonical}，${item.playerId === meId ? '你' : nameOf(item.playerId)}`}
                  >
                    {item.canonical}
                    {item.evidence === 'UNCHALLENGED' || item.evidence === 'MAJORITY' ? ' ·投' : ''}
                  </Text>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      )}
    </View>
  );
}

/**
 * One seat of the round. The player on turn shows the seconds really left; everyone still in shows the seconds they
 * will get, and a player who is out shows why.
 */
function Seat({
  view,
  player,
  me,
  name,
  outfit,
  side,
}: {
  view: CsView;
  player: CsView['players'][number];
  me: boolean;
  name: string;
  outfit?: EquipmentArt;
  side: BannerSide;
}) {
  const on = player.alive && player.id === view.currentPlayerId && view.phase === 'TURN' && view.turnDeadline !== null;
  const running = useRemaining(on ? view.turnDeadline! : 0, on);
  const full = view.settings.turnSeconds * 1000;
  const ms = on ? running : full;
  const seconds = Math.ceil(ms / 1000);
  const buzzed = useRef<string | null>(null);
  useEffect(() => {
    const key = `${view.turnDeadline}:${seconds}`;
    if (!on || !me || seconds > 3 || seconds < 1 || buzzed.current === key) return;
    buzzed.current = key;
    lightHaptic();
  }, [me, on, seconds, view.turnDeadline]);
  const why = eliminationText[player.eliminatedReason ?? 'TIMEOUT'];
  return (
    <View style={{ flexBasis: '47%', flexGrow: 1, minWidth: 0 }}>
      <ClockTag
        name={name}
        outfit={outfit}
        side={side}
        ms={ms}
        on={on}
        out={player.alive ? null : why}
        urgentAt={5}
        status={me ? '換你說' : '正在想'}
        label={`${me ? '你' : name}，${player.alive ? `${on ? '還剩' : '每回合'} ${seconds} 秒，答對 ${player.accepted} 個` : `出局，${why}`}`}
      >
        <Text style={seatText.count}>答對 {player.accepted}</Text>
      </ClockTag>
    </View>
  );
}
const seatText = StyleSheet.create({
  count: { color: '#FFFFFF', fontWeight: '800', fontSize: 13, textShadowColor: '#000000AA', textShadowRadius: 3 },
});

export function SurvivalStage(p: SurvivalStageProps) {
  const { view, meId } = p;
  const mine = isMyTurn(view, meId);
  const [text, setText] = useState('');
  const [wallSearch, setWallSearch] = useState('');
  const [votedId, setVotedId] = useState<string | null>(null);
  const [answeredPending, setAnsweredPending] = useState<string | null>(null);
  const dup = mine ? localDuplicate(view.accepted, text) : null;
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

  return (
    <View style={styles.wrap}>
      <View style={styles.board} accessibilityRole="header" accessibilityLabel={`本局分類：${p.category}`}>
        {view.players.some((pl) => pl.id === meId && !pl.alive) && <PlaySprite kind="elimination" size={54} />}
        <Text style={styles.boardKicker}>{outcomeLabel(view.settings.outcome)}</Text>
        <Text style={styles.boardTitle} numberOfLines={2} adjustsFontSizeToFit>
          {p.category}
        </Text>
        {p.categoryRules ? <Text style={styles.boardKicker}>{p.categoryRules}</Text> : null}
        {view.wordChainNextEdge ? <Text style={styles.duel}>接龍開頭：{view.wordChainNextEdge}</Text> : null}
        {view.settings.validationMode && view.settings.validationMode !== 'SYSTEM_STRICT' ? (
          <Text style={styles.boardKicker}>{validationModeLabel[view.settings.validationMode]}</Text>
        ) : null}
        {view.twoPlayerVetoWarning ? <Text style={styles.boardKicker}>兩人對戰：有爭議的答案會跳過該回合</Text> : null}
        {view.finalDuel ? <Text style={styles.duel}>最終對決</Text> : null}
      </View>

      {view.phase === 'CATEGORY_REVEAL' ? (
        <Text style={styles.reveal} accessibilityLiveRegion="polite">
          分類揭曉！準備輪流說出屬於這個分類的答案。
        </Text>
      ) : null}

      <View style={styles.order} accessibilityLabel="出場順序">
        {boardOrder(view).map((pl) => (
          <Seat
            key={pl.id}
            view={view}
            player={pl}
            me={pl.id === meId}
            name={p.nameOf(pl.id)}
            outfit={p.outfitOf?.(pl.id)}
            side={pl.id === meId ? 'red' : view.players.length === 2 ? 'blue' : 'plain'}
          />
        ))}
      </View>

      {view.phase !== 'CATEGORY_REVEAL' ? <AnswerWall accepted={view.accepted} meId={meId} nameOf={p.nameOf} /> : null}

      {mine ? (
        <View style={styles.answer}>
          <TextInput
            value={text}
            onChangeText={(v) => {
              lastChange.current = Date.now();
              setText(v);
            }}
            placeholder="說出一個答案"
            placeholderTextColor="#8093B3"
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
          {dup ? (
            <Text style={styles.hint} accessibilityLiveRegion="polite">
              「{dup}」好像已經有人說過了
            </Text>
          ) : null}
          {p.notice ? (
            <Text style={styles.notice} accessibilityLiveRegion="assertive">
              {p.notice}
            </Text>
          ) : null}
          <View style={styles.actions}>
            <Button label="送出" compact style={{ flex: 2 }} onPress={submit} disabled={!text.trim()} />
            <Button
              label={confirmPass ? '確定出局' : '放棄'}
              kind={confirmPass ? 'danger' : 'quiet'}
              compact
              style={{ flex: 1.5 }}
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

      {view.phase === 'CHALLENGE' && view.pending ? (
        <View style={styles.answer} accessibilityLiveRegion="polite" accessibilityLabel="挑戰時間">
          <Text style={styles.wallTitle}>
            {view.pending.submitterId === meId ? '你' : p.nameOf(view.pending.submitterId)} 提出「
            {view.pending.candidateText}」
          </Text>
          <Text style={styles.wallEmpty}>沒有人挑戰就算數；有人挑戰會進入投票。</Text>
          {canChallenge(view, meId) && p.onChallenge && answeredPending !== view.pending.pendingId ? (
            <View style={styles.actions}>
              <Button
                label="挑戰"
                kind="danger"
                compact
                onPress={() => {
                  setAnsweredPending(view.pending!.pendingId);
                  p.onChallenge!(view.pending!.pendingId, 'CHALLENGE');
                }}
              />
              <Button
                label="同意"
                compact
                onPress={() => {
                  setAnsweredPending(view.pending!.pendingId);
                  p.onChallenge!(view.pending!.pendingId, 'ACCEPT');
                }}
              />
            </View>
          ) : null}
        </View>
      ) : null}

      {view.phase === 'VOTING' && view.activeVote ? (
        <View style={styles.answer} accessibilityLiveRegion="polite" accessibilityLabel="共識投票進行中">
          <Text style={styles.wallTitle}>
            共識投票：{p.nameOf(view.activeVote.submitterId)} 提交「{view.activeVote.candidateText}」
          </Text>
          <Text style={styles.wallEmpty}>
            已投票 {view.activeVote.votedCount}/{view.activeVote.totalEligible}（{voteRuleText(view.activeVote)}）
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
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 12, paddingTop: 44 },
  board: {
    backgroundColor: '#14294F',
    borderRadius: 20,
    borderWidth: 2,
    borderColor: '#4A6EB0',
    paddingVertical: 14,
    paddingHorizontal: 16,
    alignItems: 'center',
    gap: 4,
  },
  boardKicker: { color: '#C9D6EC', fontSize: font.small, fontWeight: '700', textAlign: 'center' },
  boardTitle: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 34, textAlign: 'center' },
  duel: {
    marginTop: 4,
    color: '#3E2100',
    backgroundColor: '#FFC93C',
    borderRadius: 10,
    overflow: 'hidden',
    paddingHorizontal: 12,
    paddingVertical: 2,
    fontFamily: DISPLAY_FONT,
    fontSize: font.body,
  },
  reveal: { color: '#FFFFFF', fontSize: font.lead, fontFamily: DISPLAY_FONT, textAlign: 'center' },
  order: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, rowGap: 12 },
  answer: {
    gap: 9,
    padding: 12,
    backgroundColor: '#1B3158',
    borderRadius: 20,
    borderWidth: 2,
    borderColor: '#5B86D6',
  },
  input: {
    minHeight: 54,
    fontSize: font.lead,
    color: '#14233D',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    paddingHorizontal: 14,
  },
  notice: { color: '#FFB3A3', fontSize: font.small + 1, fontWeight: '700' },
  actions: { flexDirection: 'row', gap: 8 },
  out: { color: '#D5E0F2', fontSize: font.body, fontFamily: DISPLAY_FONT, textAlign: 'center' },
  ticker: { gap: 2 },
  tickerLine: { color: '#FFFFFF', fontSize: font.body, fontWeight: '700' },
  tickerOld: { color: '#A9BCDB', fontWeight: '400', fontSize: font.small },
  wall: { gap: 8, padding: 12, borderRadius: 20, backgroundColor: '#0D182B' },
  wallTitle: { color: '#FFE3A6', fontSize: font.body, fontFamily: DISPLAY_FONT },
  wallHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  wallSearch: {
    flex: 1,
    maxWidth: 170,
    minHeight: 38,
    fontSize: font.small,
    color: '#FFFFFF',
    borderRadius: 12,
    backgroundColor: '#22365A',
    paddingHorizontal: 12,
  },
  wallRows: { gap: 6 },
  wallItems: { flexDirection: 'row', gap: 6 },
  hint: { color: '#FFE27A', fontSize: font.small, fontWeight: '700' },
  wallEmpty: { color: '#C9D6EC', fontSize: font.small + 1 },
  word: {
    color: '#FFFFFF',
    backgroundColor: '#31548F',
    borderRadius: 10,
    overflow: 'hidden',
    paddingHorizontal: 11,
    paddingVertical: 4,
    fontSize: font.body,
    fontWeight: '700',
  },
  wordMine: { backgroundColor: '#B8573F' },
});
