/**
 * Category Survival (逛三園) stage. Draws the server's public view only: whose turn it is, the countdown, the answers
 * already accepted and who is out. The typed guess goes to the server (CS_SUBMIT); the client never judges it.
 * The visual timer follows the server deadline and runs independently of turn submissions.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { ClockTag } from './clock-tag';
import { seatColour, type BannerSide } from './player-card';
import { CorrectBurst } from './correct-burst';
import { PlaySprite } from './play-feedback';
import { useKeyboardCover } from '../lib/use-keyboard-cover';
import { AnswerBar } from './answer-bar';
import { Sheet } from './game';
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

const WORD_HEIGHT = 34;
const WORD_GAP = 7;

/**
 * Answer wall (V7 §6): what was already said, newest first, always on the page while typing. It shows as many as fit;
 * a tap opens the whole list with a search box. Never shows rejected guesses.
 */
function AnswerWall({
  accepted,
  meId,
  nameOf,
  colourOf,
  action,
}: {
  accepted: CsView['accepted'];
  meId: string | undefined;
  nameOf: (id: string) => string;
  /** each player's colour in a room of three and more */
  colourOf?: (id: string) => { back: string; edge: string };
  action?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  // whole rows only: a half-hidden answer reads as a broken page
  const [room, setRoom] = useState(0);
  const rows = Math.max(1, Math.floor((room + WORD_GAP) / (WORD_HEIGHT + WORD_GAP)));
  const newest = [...accepted].reverse();
  // my newest answer plays my answer effect; the ones that were here when the page opened do not
  const mineCount = accepted.filter((a) => a.playerId === meId).length;
  const [seen] = useState(mineCount);
  const word = (item: CsView['accepted'][number], i: number) => (
    <Text
      key={`${item.canonical}-${i}`}
      style={[
        styles.word,
        item.playerId === meId && styles.wordMine,
        colourOf && { backgroundColor: colourOf(item.playerId).back },
      ]}
      accessibilityLabel={`${item.canonical}，${item.playerId === meId ? '你' : nameOf(item.playerId)}`}
    >
      {item.canonical}
      {item.evidence === 'UNCHALLENGED' || item.evidence === 'MAJORITY' ? '（投票）' : ''}
    </Text>
  );
  return (
    <View style={styles.wall}>
      <View style={styles.wallHead}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`已說過的答案，共 ${accepted.length} 個，點開看全部`}
          hitSlop={10}
          onPress={() => setOpen(true)}
        >
          <Text style={styles.wallTitle}>已說過 {accepted.length} 個</Text>
        </Pressable>
        {action}
      </View>
      {accepted.length ? (
        <View style={{ flex: 1 }} onLayout={(e) => setRoom(e.nativeEvent.layout.height)}>
          <View
            style={[styles.wallItems, { maxHeight: rows * (WORD_HEIGHT + WORD_GAP) - WORD_GAP, overflow: 'hidden' }]}
          >
            {newest.slice(0, 40).map(word)}
          </View>
        </View>
      ) : (
        <Text style={styles.wallEmpty}>還沒有人答對，第一個答案會貼在這裡。</Text>
      )}
      {mineCount > seen ? <CorrectBurst key={mineCount} size={180} /> : null}
      <Sheet visible={open} title={`已說過 ${accepted.length} 個`} onClose={() => setOpen(false)}>
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="找找看有沒有人說過"
          placeholderTextColor="#8093B3"
          accessibilityLabel="搜尋已出現答案"
          style={styles.wallSearch}
        />
        <ScrollView style={{ maxHeight: 320 }} keyboardShouldPersistTaps="handled">
          <View style={styles.wallItems}>{filterAcceptedAnswers(newest, q).map(word)}</View>
        </ScrollView>
      </Sheet>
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
  colour,
  compact,
}: {
  view: CsView;
  player: CsView['players'][number];
  me: boolean;
  name: string;
  outfit?: EquipmentArt;
  side: BannerSide;
  colour?: { back: string; edge: string };
  compact?: boolean;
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
        colour={colour}
        compact={compact}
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
  const { ref, onLayout, cover, up } = useKeyboardCover();
  const [text, setText] = useState('');
  const [votedId, setVotedId] = useState<string | null>(null);
  const [answeredPending, setAnsweredPending] = useState<string | null>(null);
  const dup = mine ? localDuplicate(view.accepted, text) : null;
  // passing knocks me out, so it takes a second tap
  const [confirmPass, setConfirmPass] = useState(false);
  const meAlive = view.players.find((x) => x.id === meId)?.alive ?? false;
  useEffect(() => setConfirmPass(false), [mine, view.currentPlayerId]);

  const seats = boardOrder(view);
  const colourOf = view.players.length > 2 ? (id: string) => seatColour(view.order, id) : undefined;
  // with the keyboard open only my clock and the next player's stay; the answers and the box need the room
  const next = seats.find((s) => s.id !== meId && s.alive);
  const shown = up && seats.length > 2 ? seats.filter((s) => s.id === meId || s === next) : seats;
  const chips = [
    view.wordChainNextEdge ? `接龍開頭：${view.wordChainNextEdge}` : null,
    view.finalDuel ? '最終對決' : null,
    view.settings.validationMode && view.settings.validationMode !== 'SYSTEM_STRICT'
      ? validationModeLabel[view.settings.validationMode]
      : null,
  ].filter((x): x is string => !!x);
  const vote = view.phase === 'VOTING' ? view.activeVote : null;
  const pending = view.phase === 'CHALLENGE' ? view.pending : null;

  return (
    <View
      ref={ref}
      onLayout={onLayout}
      style={[styles.wrap, { paddingBottom: up ? cover + 6 : 0 }, up && { paddingTop: 0 }]}
    >
      <View
        style={[styles.board, up && styles.boardSmall]}
        accessibilityRole="header"
        accessibilityLabel={`本局分類：${p.category}`}
      >
        {up ? null : (
          <Text style={styles.boardKicker} numberOfLines={1}>
            {outcomeLabel(view.settings.outcome)}
          </Text>
        )}
        <Text style={[styles.boardTitle, up && { fontSize: 22 }]} numberOfLines={1} adjustsFontSizeToFit>
          {p.category}
        </Text>
        {p.categoryRules && !up ? (
          <Text style={styles.boardKicker} numberOfLines={2}>
            {p.categoryRules}
          </Text>
        ) : null}
        {chips.length && !up ? (
          <View style={styles.chips}>
            {chips.map((c) => (
              <Text key={c} style={styles.duel}>
                {c}
              </Text>
            ))}
          </View>
        ) : null}
        {view.players.some((pl) => pl.id === meId && !pl.alive) && !up ? (
          <View style={{ position: 'absolute', right: 8, top: 8 }}>
            <PlaySprite kind="elimination" size={54} />
          </View>
        ) : null}
      </View>

      <View style={styles.order} accessibilityLabel="出場順序">
        {shown.map((pl) => (
          <Seat
            key={pl.id}
            view={view}
            player={pl}
            me={pl.id === meId}
            name={p.nameOf(pl.id)}
            outfit={p.outfitOf?.(pl.id)}
            side={pl.id === meId ? 'red' : view.players.length === 2 ? 'blue' : 'plain'}
            colour={colourOf?.(pl.id)}
            compact={up || seats.length > 2}
          />
        ))}
      </View>

      <AnswerWall
        accepted={view.accepted}
        meId={meId}
        nameOf={p.nameOf}
        colourOf={colourOf}
        action={
          mine ? (
            <Pressable
              accessibilityRole="button"
              accessibilityHint="放棄會直接出局"
              hitSlop={8}
              onPress={() => (confirmPass ? p.onPass() : setConfirmPass(true))}
              style={[styles.pass, confirmPass && styles.passSure]}
            >
              <Text style={styles.passText}>{confirmPass ? '確定出局？' : '放棄'}</Text>
            </Pressable>
          ) : null
        }
      />

      {p.ticker.length && !up ? (
        <Text style={styles.ticker} numberOfLines={1} accessibilityLabel={`最新動態：${p.ticker[0]}`}>
          {p.ticker[0]}
        </Text>
      ) : null}

      <View style={!up && styles.dock}>
        {mine ? (
          <AnswerBar
            turn={`${view.currentPlayerId}:${view.accepted.length}`}
            placeholder="說出一個答案"
            maxLength={p.maxChars}
            canSend={(value) => !!value.trim()}
            onSend={p.onSubmit}
            onText={setText}
            clearOnSend
            notice={dup ? `「${dup}」好像已經有人說過了` : p.notice}
          />
        ) : vote ? (
          <View style={styles.ask} accessibilityLiveRegion="polite">
            <Text style={styles.askTitle} numberOfLines={2}>
              {p.nameOf(vote.submitterId)}說「{vote.candidateText}」，算不算？
            </Text>
            <Text style={styles.askNote}>
              已投 {vote.votedCount} / {vote.totalEligible}，{voteRuleText(vote)}
            </Text>
            {canVoteInActiveVote(view, meId) && p.onVote && votedId !== vote.voteId ? (
              <View style={styles.actions}>
                {(
                  [
                    ['ACCEPT', '算', 'primary'],
                    ['REJECT', '不算', 'danger'],
                    ['UNSURE', '不確定', 'quiet'],
                  ] as const
                ).map(([choice, label, kind]) => (
                  <Button
                    key={choice}
                    label={label}
                    kind={kind}
                    compact
                    style={{ flex: 1 }}
                    onPress={() => {
                      setVotedId(vote.voteId);
                      p.onVote!(vote.voteId, choice);
                    }}
                  />
                ))}
              </View>
            ) : null}
          </View>
        ) : pending ? (
          <View style={styles.ask} accessibilityLiveRegion="polite">
            <Text style={styles.askTitle} numberOfLines={2}>
              {pending.submitterId === meId ? '你' : p.nameOf(pending.submitterId)}說「{pending.candidateText}」
            </Text>
            <Text style={styles.askNote}>沒有人挑戰就算數，有人挑戰會進入投票。</Text>
            {canChallenge(view, meId) && p.onChallenge && answeredPending !== pending.pendingId ? (
              <View style={styles.actions}>
                {(
                  [
                    ['ACCEPT', '沒問題', 'primary'],
                    ['CHALLENGE', '挑戰', 'danger'],
                  ] as const
                ).map(([action, label, kind]) => (
                  <Button
                    key={action}
                    label={label}
                    kind={kind}
                    compact
                    style={{ flex: 1 }}
                    onPress={() => {
                      setAnsweredPending(pending.pendingId);
                      p.onChallenge!(pending.pendingId, action);
                    }}
                  />
                ))}
              </View>
            ) : null}
          </View>
        ) : (
          <Text style={styles.wait} accessibilityLiveRegion="polite">
            {view.phase === 'CATEGORY_REVEAL'
              ? '分類揭曉！輪流說出屬於這一類的答案'
              : view.phase === 'TURN' && !meAlive
                ? '你出局了，看看誰撐到最後'
                : view.phase === 'TURN' && view.currentPlayerId
                  ? `${p.nameOf(view.currentPlayerId)}正在想`
                  : '準備下一回合'}
          </Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, gap: 10, paddingTop: 48 },
  board: {
    backgroundColor: '#14294F',
    borderRadius: 20,
    borderWidth: 2,
    borderColor: '#4A6EB0',
    paddingVertical: 10,
    paddingHorizontal: 16,
    alignItems: 'center',
    gap: 3,
  },
  boardSmall: { paddingVertical: 4, borderRadius: 14, marginRight: 48 },
  boardKicker: { color: '#C9D6EC', fontSize: font.small, fontWeight: '700', textAlign: 'center' },
  boardTitle: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 32, textAlign: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6 },
  duel: {
    color: '#3E2100',
    backgroundColor: '#FFC93C',
    borderRadius: 10,
    overflow: 'hidden',
    paddingHorizontal: 12,
    paddingVertical: 2,
    fontFamily: DISPLAY_FONT,
    fontSize: font.small,
  },
  order: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  wall: {
    flex: 1,
    minHeight: 60,
    gap: 8,
    padding: 12,
    borderRadius: 20,
    backgroundColor: '#0D182BE8',
    overflow: 'hidden',
  },
  wallHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 28 },
  wallTitle: { color: '#FFE3A6', fontSize: font.body, fontFamily: DISPLAY_FONT },
  wallItems: { flexDirection: 'row', flexWrap: 'wrap', gap: WORD_GAP },
  wallEmpty: { color: '#C9D6EC', fontSize: font.small + 1 },
  wallSearch: {
    minHeight: 46,
    fontSize: font.body,
    color: '#FFFFFF',
    borderRadius: 14,
    backgroundColor: '#0D182B',
    paddingHorizontal: 14,
  },
  word: {
    color: '#FFFFFF',
    backgroundColor: '#31548F',
    borderRadius: 11,
    overflow: 'hidden',
    paddingHorizontal: 12,
    height: WORD_HEIGHT,
    lineHeight: WORD_HEIGHT,
    fontSize: font.body,
    fontWeight: '700',
  },
  wordMine: { backgroundColor: '#B8573F' },
  pass: {
    minHeight: 30,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 15,
    borderWidth: 1.5,
    borderColor: '#5F7DAE',
  },
  passSure: { backgroundColor: '#C8371F', borderColor: '#FFD0C4' },
  passText: { color: '#FFFFFF', fontWeight: '800', fontSize: 13 },
  ticker: { color: '#FFFFFF', fontSize: font.small + 1, fontWeight: '800', textAlign: 'center' },
  dock: { minHeight: 62, justifyContent: 'center' },
  wait: {
    color: '#E3ECFA',
    fontFamily: DISPLAY_FONT,
    fontSize: font.lead,
    textAlign: 'center',
    paddingVertical: 12,
    borderRadius: 16,
    backgroundColor: '#0D182BD9',
    overflow: 'hidden',
  },
  ask: { gap: 7, padding: 12, borderRadius: 20, borderWidth: 2, borderColor: '#FFD36B', backgroundColor: '#1B3158' },
  askTitle: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: font.lead, textAlign: 'center' },
  askNote: { color: '#C9D6EC', fontSize: font.small, textAlign: 'center' },
  actions: { flexDirection: 'row', gap: 8 },
});
