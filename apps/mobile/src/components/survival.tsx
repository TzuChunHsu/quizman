/**
 * Category Survival (逛三園) stage. Draws the server's public view only: whose turn it is, the countdown, the answers
 * already accepted and who is out. The typed guess goes to the server (CS_SUBMIT); the client never judges it.
 * The visual timer follows the server deadline and runs independently of turn submissions.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { CLOCK_PLATE, clockGap, ClockTag } from './clock-tag';
import { seatColour, type BannerSide } from './player-card';
import { CorrectBurst } from './correct-burst';
import { PlaySprite } from './play-feedback';
import { TripHost } from './trip-host';
import { useKeyboardCover } from '../lib/use-keyboard-cover';
import { AnswerBar } from './answer-bar';
import { Sheet } from './game';
import {
  boardOrder,
  canChallenge,
  canVoteInActiveVote,
  eliminationText,
  filterAcceptedAnswers,
  hostSize,
  isMyTurn,
  localDuplicate,
  outcomeLabel,
  validationModeLabel,
  voteRuleText,
  type CsView,
} from '../lib/survival.logic';
import { DISPLAY_FONT, font } from '../theme';
import { LEAN, LeanFace, LeanTag } from './block';
import { textEm } from '../lib/stage-fit.logic';
import { GOLD_LIP } from '../lib/stage-chrome';
import { StageBand } from './stage-hud';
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
  onClose(): void;
  onSubmit(text: string): void;
  onPass(): void;
  onVote?(voteId: string, choice: 'ACCEPT' | 'REJECT' | 'UNSURE'): void;
  onChallenge?(pendingId: string, action: 'CHALLENGE' | 'ACCEPT'): void;
}

const WORD_HEIGHT = 36;
const WORD_GAP = 9;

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
  host,
}: {
  accepted: CsView['accepted'];
  meId: string | undefined;
  nameOf: (id: string) => string;
  /** each player's colour in a room of three and more */
  colourOf?: (id: string) => { back: string; edge: string };
  action?: ReactNode;
  /** draws the host at this size in the room the words leave */
  host?: (size: number) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  // whole rows only: a half-hidden answer reads as a broken page
  const [room, setRoom] = useState(0);
  const [words, setWords] = useState(0);
  const seat = host ? hostSize(room, accepted.length ? words : WORD_HEIGHT) : 0;
  const rows = Math.max(1, Math.floor((room - (seat ? seat + 12 : 0) + WORD_GAP) / (WORD_HEIGHT + WORD_GAP)));
  const newest = [...accepted].reverse();
  // my newest answer plays my answer effect; the ones that were here when the page opened do not
  const mineCount = accepted.filter((a) => a.playerId === meId).length;
  const [seen] = useState(mineCount);
  const word = (item: CsView['accepted'][number], i: number) => (
    <View
      key={`${item.canonical}-${i}`}
      style={styles.word}
      accessible
      accessibilityLabel={`${item.canonical}，${item.playerId === meId ? '你' : nameOf(item.playerId)}`}
    >
      <View
        style={[
          StyleSheet.absoluteFill,
          LEAN,
          styles.wordFace,
          item.playerId === meId && styles.wordMine,
          colourOf && { backgroundColor: colourOf(item.playerId).back },
        ]}
      />
      <Text style={styles.wordText} numberOfLines={1}>
        {item.canonical}
        {item.evidence === 'UNCHALLENGED' || item.evidence === 'MAJORITY' ? '（投票）' : ''}
      </Text>
    </View>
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
      <View style={{ flex: 1 }} onLayout={(e) => setRoom(e.nativeEvent.layout.height)}>
        {accepted.length ? (
          <View style={{ maxHeight: rows * (WORD_HEIGHT + WORD_GAP) - WORD_GAP, overflow: 'hidden' }}>
            <View style={styles.wallItems} onLayout={(e) => setWords(e.nativeEvent.layout.height)}>
              {newest.slice(0, 40).map(word)}
            </View>
          </View>
        ) : (
          <Text style={styles.wallEmpty}>還沒有人答對，第一個答案會貼在這裡。</Text>
        )}
        {seat ? <View style={styles.host}>{host!(seat)}</View> : null}
      </View>
      {mineCount > seen ? <CorrectBurst key={mineCount} size={180} /> : null}
      <Sheet visible={open} title={`已說過 ${accepted.length} 個`} onClose={() => setOpen(false)}>
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="找找看有沒有人說過"
          placeholderTextColor="#B3C5FF"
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
    <View style={compact ? { flexBasis: '46%', flexGrow: 1, minWidth: 0 } : { flex: 1, minWidth: 0 }}>
      <ClockTag
        name={name}
        outfit={outfit}
        side={side}
        colour={colour}
        compact={compact}
        ms={ms}
        fullMs={full}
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
  count: {
    color: '#FFFFFF',
    fontFamily: DISPLAY_FONT,
    fontSize: 13,
    textShadowColor: '#000000AA',
    textShadowRadius: 3,
  },
});

export function SurvivalStage(p: SurvivalStageProps) {
  const { view, meId } = p;
  const mine = isMyTurn(view, meId);
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { ref, onLayout, cover, up } = useKeyboardCover();
  const [text, setText] = useState('');
  const [votedId, setVotedId] = useState<string | null>(null);
  const [answeredPending, setAnsweredPending] = useState<string | null>(null);
  const dup = mine ? localDuplicate(view.accepted, text) : null;
  // passing knocks me out, so it takes a second tap
  const [confirmPass, setConfirmPass] = useState(false);
  const meAlive = view.players.find((x) => x.id === meId)?.alive ?? false;
  useEffect(() => setConfirmPass(false), [mine, view.currentPlayerId]);

  // two players: I stand on the left, as in every other match; more keep the order of their turns
  const order = boardOrder(view);
  const seats = order.length === 2 ? [...order].sort((a, b) => +(b.id === meId) - +(a.id === meId)) : order;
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
  const askSize = Math.max(26, Math.min(48, Math.floor((width - 48) / Math.max(1, textEm(p.category)))));
  const vote = view.phase === 'VOTING' ? view.activeVote : null;
  const pending = view.phase === 'CHALLENGE' ? view.pending : null;

  return (
    <View ref={ref} onLayout={onLayout} style={{ flex: 1, paddingBottom: up ? cover + 6 : 0 }}>
      <StageBand
        clash={
          seats.length === 2
            ? { y: 6 + (up ? CLOCK_PLATE.compact / 2 + (chips.length ? 20 : 0) : CLOCK_PLATE.middle) }
            : undefined
        }
        closeLabel="離開房間"
        onClose={p.onClose}
        progress={
          <View
            style={{ alignItems: 'center' }}
            accessible
            accessibilityRole="header"
            accessibilityLabel={`本局分類：${p.category}`}
          >
            <LeanTag
              text={up ? p.category : '逛三園'}
              size={up && p.category.length > 9 ? 17 : 22}
              style={styles.title}
            />
          </View>
        }
        trailing={<View style={{ width: 42 }} />}
      >
        {up && chips.length ? (
          <Text style={styles.rules} numberOfLines={1}>
            {chips.join('　')}
          </Text>
        ) : null}
        <View
          style={[styles.order, { gap: seats.length > 2 ? 12 : clockGap(width, up) }]}
          accessibilityLabel="出場順序"
        >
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
        <View style={styles.rail} />
      </StageBand>

      {/* what to say is the question of this game: as large as a question */}
      {up ? null : (
        <View style={styles.prompt} accessible={false}>
          <Text
            style={[styles.promptText, { fontSize: askSize, lineHeight: Math.round(askSize * 1.3) }]}
            numberOfLines={2}
          >
            {p.category}
          </Text>
          <Text style={styles.rules} numberOfLines={2}>
            {[p.categoryRules || outcomeLabel(view.settings.outcome), ...chips].join('　')}
          </Text>
        </View>
      )}
      <AnswerWall
        accepted={view.accepted}
        meId={meId}
        nameOf={p.nameOf}
        colourOf={colourOf}
        host={
          up
            ? undefined
            : (size) => (
                <TripHost
                  size={size}
                  accepted={view.accepted.length}
                  deadline={view.phase === 'TURN' ? view.turnDeadline : null}
                  refused={mine && !!p.notice}
                />
              )
        }
        action={
          mine ? (
            <Pressable
              accessibilityRole="button"
              accessibilityHint="放棄會直接出局"
              hitSlop={8}
              onPress={() => (confirmPass ? p.onPass() : setConfirmPass(true))}
              style={styles.pass}
            >
              {({ pressed }) => (
                <>
                  <LeanFace tone={confirmPass ? 'red' : 'blue'} depth={5} pressed={pressed} />
                  <Text style={styles.passText}>{confirmPass ? '確定出局？' : '放棄'}</Text>
                </>
              )}
            </Pressable>
          ) : null
        }
      />

      {!meAlive && !up && view.players.some((pl) => pl.id === meId) ? (
        <View style={{ alignItems: 'center' }}>
          <PlaySprite kind="elimination" size={72} />
        </View>
      ) : null}
      {/* the clock and the line below already say whose turn it is */}
      {p.ticker.length && !up && !p.ticker[0]!.startsWith('輪到') ? (
        <Text style={styles.ticker} numberOfLines={1} accessibilityLabel={`最新動態：${p.ticker[0]}`}>
          {p.ticker[0]}
        </Text>
      ) : null}

      <View style={up ? { paddingHorizontal: 10 } : [styles.dock, { paddingBottom: Math.max(insets.bottom, 12) }]}>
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
  title: { alignSelf: 'center', maxWidth: '100%' },
  rules: {
    color: '#FFFFFF',
    fontSize: 14,
    lineHeight: 19,
    fontFamily: DISPLAY_FONT,
    textAlign: 'center',
    paddingHorizontal: 20,
  },
  order: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 14, paddingTop: 6, paddingBottom: 10 },
  prompt: { alignItems: 'center', gap: 2, paddingTop: 14, paddingHorizontal: 24 },
  promptText: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, textAlign: 'center' },
  rail: { height: 5, backgroundColor: GOLD_LIP },
  wall: { flex: 1, minHeight: 60, gap: 10, paddingVertical: 12, paddingHorizontal: 18, overflow: 'hidden' },
  wallHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 40 },
  wallTitle: { color: '#FFE27A', fontSize: 21, lineHeight: 28, fontFamily: DISPLAY_FONT },
  wallItems: { flexDirection: 'row', flexWrap: 'wrap', gap: WORD_GAP },
  host: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  wallEmpty: { color: '#DCE6FF', fontSize: font.body, fontFamily: DISPLAY_FONT },
  wallSearch: {
    minHeight: 48,
    fontSize: font.body,
    fontFamily: DISPLAY_FONT,
    color: '#FFFFFF',
    borderRadius: 8,
    backgroundColor: '#0B1B5E',
    paddingHorizontal: 14,
  },
  word: { height: WORD_HEIGHT, justifyContent: 'center', paddingHorizontal: 13 },
  wordFace: { borderRadius: 6, backgroundColor: '#2C5CD0' },
  wordMine: { backgroundColor: '#C4243A' },
  wordText: { color: '#FFFFFF', fontSize: 17, lineHeight: 23, fontFamily: DISPLAY_FONT },
  pass: {
    height: 41,
    minWidth: 82,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingBottom: 5,
  },
  passText: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 16 },
  ticker: { color: '#FFFFFF', fontSize: 16, fontFamily: DISPLAY_FONT, textAlign: 'center' },
  dock: { minHeight: 92, paddingTop: 10, paddingHorizontal: 14, justifyContent: 'center' },
  wait: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 21, textAlign: 'center' },
  ask: { gap: 7 },
  askTitle: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 22, lineHeight: 30, textAlign: 'center' },
  askNote: { color: '#DCE6FF', fontSize: font.body, fontFamily: DISPLAY_FONT, textAlign: 'center' },
  actions: { flexDirection: 'row', gap: 8 },
});
