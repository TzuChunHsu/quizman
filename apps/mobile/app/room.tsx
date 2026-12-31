/**
 * Friend rooms: join with a six-character code, or open a room. The choices offered come from the published room
 * config (room.* — player limit, question counts, per-mode times); the server validates them again on create.
 */
import { finale } from '../src/lib/battle-focus.logic';
import { roomChoices, type RoomChoice } from '../src/lib/topic-catalog-query';
import { CutPanel, LEAN, RuleLines } from '../src/components/block';
import { Image } from 'expo-image';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState, useRef } from 'react';
import { Pressable, Share, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { Chip, SectionTitle } from '../src/components/campus';
import { Segmented } from '../src/components/game';
import { Banner, Body, Button, Screen } from '../src/components/ui';
import { useHideAppTabs } from '../src/components/app-navigation-shell';
import { activeRunOf, api, errorText } from '../src/lib/api';
import {
  isRoomCode,
  keyName,
  normalizeRoomCode,
  playerSteps,
  roomTopics,
  searchRoomTopics,
  secondsText,
} from '../src/lib/room.logic';
import {
  outcomeHint,
  outcomeLabel,
  parseCatalog,
  pickerCategories,
  survivalRoomRequest,
  survivalSeatSteps,
  type CsOutcome,
  type CsValidationMode,
  availableModes,
  randomCategoryLimit,
  validationModeHint,
  validationModeLabel,
} from '../src/lib/survival.logic';
import { tapFeedback } from '../src/lib/tap';
import type { AnswerMode } from '../src/lib/types';
import { quizDuelRuleLines } from '../src/lib/remote-config.logic';
import { useDisplay } from '../src/state/display';
import { useRoomEdit } from '../src/state/room-edit';
import { useMatchTicket } from '../src/state/match';
import { DISPLAY_FONT, font, usePalette, makeThemedStyles, radius, space } from '../src/theme';

const MAX_TOPICS = 10;

export default function Room() {
  const { edit } = useLocalSearchParams<{ edit?: string }>();
  const room = useRoomEdit((s) => s.room);
  // 更改設定 of an open room: the same form, filled in with what the room has now
  const editing = edit && room?.roomId === edit ? room : null;
  return <RoomForm key={edit ?? 'new'} editing={editing} />;
}

function RoomForm({ editing }: { editing: NonNullable<ReturnType<typeof useRoomEdit.getState>['room']> | null }) {
  const now = editing?.settings;
  useHideAppTabs(!!editing);
  const palette = usePalette();
  const styles = useStyles();
  const labels = useDisplay((x) => x.display.ui.answerModeLabels);
  const enabled = useDisplay((x) => x.display.roomsEnabled);
  const opts = useDisplay((x) => x.display.room);
  const router = useRouter();
  const setTicket = useMatchTicket((s) => s.set);
  const qc = useQueryClient();
  const topics = useQuery({
    enabled,
    queryKey: ['topics', 'room'],
    ...roomChoices(qc),
    staleTime: 600_000,
    queryFn: ({ signal }) => api<{ topics: RoomChoice[] }>('/v1/topics?view=room', { signal }),
  });
  // Category Survival shows only when the server's catalog says it is on (flags.categorySurvival); a failed or
  // disabled catalog leaves the quiz room form exactly as it was.
  const catalog = useQuery({
    enabled,
    queryKey: ['survival-categories'],
    queryFn: async () => parseCatalog(await api<unknown>('/v1/survival/categories')),
    retry: false,
  });
  const modes = availableModes(catalog.data ?? null);
  const cs = modes.length ? catalog.data : null;
  const quizDuel = useDisplay((x) => x.display.quizDuel);
  const { game: requested } = useLocalSearchParams<{ game?: string }>();
  const [pickedGame, setGame] = useState<'QUIZ' | 'SURVIVAL' | 'DUEL' | null>(
    !now ? null : now.mode === 'CATEGORY_SURVIVAL' ? 'SURVIVAL' : now.mode === 'QUIZ_DUEL' ? 'DUEL' : 'QUIZ',
  );
  const quizNow = !!now && now.mode !== 'CATEGORY_SURVIVAL' && now.mode !== 'QUIZ_DUEL';
  const game =
    pickedGame === 'SURVIVAL' && !cs
      ? 'QUIZ'
      : (pickedGame ??
        (requested === 'DUEL' && quizDuel.friendRooms ? 'DUEL' : requested === 'SURVIVAL' && cs ? 'SURVIVAL' : 'QUIZ'));
  const survival = game === 'SURVIVAL' && !!cs;
  // 極限攻防: a 1-on-1 typed duel on chess clocks, shown when the release turns on quizDuel.friendRooms
  const duelRoom = game === 'DUEL' && quizDuel.friendRooms;
  const [pickedCategory, setCategoryId] = useState(now?.survival?.categoryId ?? 'random');
  const categoryId = cs?.categories.some((c) => c.id === pickedCategory) ? pickedCategory : 'random';
  const [csQuery, setCsQuery] = useState('');
  const [pickedMode, setValidationMode] = useState<CsValidationMode | null>(
    (now?.survival?.validationMode as CsValidationMode | undefined) ?? null,
  );
  // the creator's pick, else the server's default for this release; a mode switched off since falls back to strict
  const validationMode: CsValidationMode =
    pickedMode && modes.includes(pickedMode)
      ? pickedMode
      : cs?.defaultValidationMode && modes.includes(cs.defaultValidationMode)
        ? cs.defaultValidationMode
        : (modes[0] ?? 'SYSTEM_STRICT');
  const [customTitle, setCustomTitle] = useState(now?.survival?.customCategory?.title ?? '');
  const custom = validationMode === 'CUSTOM_CATEGORY' && !!cs?.customEnabled;
  const [outcome, setOutcome] = useState<CsOutcome>(now?.survival?.outcome ?? 'LAST_SURVIVOR');
  const [turnSeconds, setTurnSeconds] = useState<number | null>(now?.survival?.turnSeconds ?? null);
  const [csPlayers, setCsPlayers] = useState(now?.maxPlayers ?? 4);
  const csShown = pickerCategories(cs?.categories ?? [], csQuery, categoryId);
  const csCategory =
    custom || !cs
      ? null
      : (cs.categories.find((c) => c.id === categoryId) ?? { maxPlayers: randomCategoryLimit(cs.categories) });
  const csSeats = survivalSeatSteps(opts.maxPlayers, csCategory);
  const csSize = csSeats.includes(csPlayers) ? csPlayers : csSeats[csSeats.length - 1]!;
  const csTurn = turnSeconds && cs?.turnSecondsOptions.includes(turnSeconds) ? turnSeconds : cs?.defaultTurnSeconds;
  const [mode, setMode] = useState<AnswerMode>((!quizNow ? undefined : now?.answerMode) ?? 'MULTIPLE_CHOICE');
  const [bonus, setBonus] = useState<boolean | null>((quizNow ? now?.comboClimax : null) ?? null);
  const enabledBonus = bonus ?? opts.comboClimaxDefault;
  const [finalBonus, setFinalBonus] = useState<boolean | null>((quizNow ? now?.finalBonusEnabled : null) ?? null);
  const enabledFinalBonus = finalBonus ?? opts.finalBonusDefault ?? opts.comboClimaxDefault;
  const scoring = useDisplay((x) => x.display.scoring?.[mode]);
  const [topicQuery, setTopicQuery] = useState('');
  const [pickedIds, setTopicIds] = useState<string[]>(now?.topicIds ?? []);
  const eligible = roomTopics(topics.data?.topics ?? [], duelRoom ? 'DUEL' : mode);
  // 極限攻防 has its own question bank (topics tagged duel); until it is published the room cannot open
  const duelWaiting = duelRoom && !topics.isLoading && !topics.error && !eligible.length;
  const found = searchRoomTopics(eligible, topicQuery).filter((t) => !pickedIds.includes(t.topicId));
  const topicIds = pickedIds.filter((id) => eligible.some((t) => t.topicId === id));
  const [count, setCount] = useState<10 | 15 | 20 | 30>(
    opts.allowedQuestionCounts.find((n) => quizNow && n === now?.questionCount) ??
      (opts.allowedQuestionCounts.includes(10) ? 10 : (opts.allowedQuestionCounts[0] ?? 10)),
  );
  const [timeMs, setTimeMs] = useState<number>((quizNow ? now?.timeLimitMs : undefined) ?? opts.defaultTimeMs[mode]);
  const seats = playerSteps(opts.maxPlayers);
  const [maxPlayers, setMaxPlayers] = useState<number>(
    seats.find((n) => quizNow && n === now?.maxPlayers) ?? (seats.includes(8) ? 8 : (seats[seats.length - 1] ?? 2)),
  );
  const [code, setCode] = useState('');
  const [resume, setResume] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const pending = useRef(false);
  const [busy, setBusy] = useState<'join' | 'create' | null>(null);

  const pickMode = (m: AnswerMode) => {
    setMode(m);
    setTimeMs(opts.defaultTimeMs[m]); // times differ per mode; a mode switch resets to that mode's default
  };

  const request = () =>
    duelRoom
      ? { mode: 'QUIZ_DUEL', topicIds }
      : survival && csTurn
        ? survivalRoomRequest({
            categoryId: custom ? 'custom' : categoryId,
            outcome,
            turnSeconds: csTurn,
            maxPlayers: csSize,
            validationMode,
            ...(custom ? { customCategory: { title: customTitle.trim() } } : {}),
          })
        : {
            answerMode: mode,
            topicIds,
            difficulty: 'MIXED',
            ...(enabledBonus === undefined ? {} : { comboClimax: enabledBonus }),
            ...(enabledFinalBonus === undefined ? {} : { finalBonusEnabled: enabledFinalBonus }),
            questionCount: count,
            timeLimitMs: timeMs,
            maxPlayers,
          };
  /** the seats the chosen game would have; everyone already in the room must still fit */
  const seatsPicked = duelRoom ? 2 : survival ? csSize : maxPlayers;
  const tooSmall = !!editing && seatsPicked < editing.players;
  const saveSettings = async () => {
    if (pending.current || !editing) return;
    pending.current = true;
    setErr(null);
    setBusy('create');
    try {
      await api(`/v1/rooms/${editing.roomId}/settings`, { method: 'PUT', body: request(), replaySafe: true });
      router.back(); // the room shows the new settings to everyone by itself
    } catch (e) {
      setErr(errorText(e));
    } finally {
      pending.current = false;
      setBusy(null);
    }
  };

  const create = async () => {
    if (pending.current || !enabled) return;
    pending.current = true;
    setErr(null);
    setBusy('create');
    try {
      const r = await api<{ roomId: string; code: string; inviteUrl: string; ws: { url: string; ticket: string } }>(
        '/v1/rooms',
        {
          method: 'POST',
          body: request(),
        },
      );
      setTicket({
        kind: 'ROOM',
        roomId: r.roomId,
        url: r.ws.url,
        ticket: r.ws.ticket,
        code: r.code,
        inviteUrl: r.inviteUrl,
      });
      router.push(`/match/${r.roomId}`);
    } catch (e) {
      setResume(activeRunOf(e));
      setErr(errorText(e));
    } finally {
      pending.current = false;
      setBusy(null);
    }
  };
  const join = async () => {
    if (pending.current || !enabled) return;
    pending.current = true;
    setErr(null);
    setBusy('join');
    try {
      const r = await api<{ roomId: string; ws: { url: string; ticket: string } }>('/v1/rooms/join', {
        method: 'POST',
        body: { code },
      });
      setTicket({ kind: 'ROOM', roomId: r.roomId, url: r.ws.url, ticket: r.ws.ticket });
      router.push(`/match/${r.roomId}`);
    } catch (e) {
      setResume(activeRunOf(e));
      setErr(errorText(e));
    } finally {
      pending.current = false;
      setBusy(null);
    }
  };

  if (!enabled)
    return (
      <Screen title="好友房" onClose={() => router.dismissTo('/battle')}>
        <Banner kind="info" text="好友房暫停開放，請稍後再試。" />
      </Screen>
    );
  return (
    <Screen
      title={editing ? '更改房間設定' : '好友房'}
      onClose={() => (router.canGoBack() ? router.back() : router.replace('/battle'))}
      footer={
        <View style={{ gap: 8 }}>
          {/* beside the key that was pressed: the top of this long page is usually out of sight by then */}
          {err ? (
            <Banner
              kind="error"
              text={err}
              action={resume ? { label: '繼續挑戰', onPress: () => router.replace(`/run/${resume}`) } : undefined}
            />
          ) : null}
          <Button
            label={
              tooSmall
                ? `房裡有 ${editing!.players} 人，人數上限不夠`
                : editing && (survival || topicIds.length > 0)
                  ? '保存設定'
                  : survival
                    ? '開逛三園房'
                    : duelWaiting
                      ? '題庫準備中'
                      : topicIds.length === 0
                        ? '先選至少一個主題'
                        : duelRoom
                          ? '開極限攻防房'
                          : '開房'
            }
            busy={busy === 'create'}
            disabled={
              busy !== null ||
              tooSmall ||
              (survival ? (custom ? !customTitle.trim() : !cs?.categories.length) : topicIds.length === 0)
            }
            onPress={() => void (editing ? saveSettings() : create())}
          />
        </View>
      }
    >
      {editing ? null : (
        <>
          <SectionTitle>有房號？直接進去</SectionTitle>
          <View style={styles.join}>
            <TextInput
              value={code}
              onChangeText={(t) => setCode(normalizeRoomCode(t))}
              autoCapitalize="characters"
              autoCorrect={false}
              autoComplete="off"
              maxLength={32}
              placeholder="6 碼房號"
              placeholderTextColor={palette.inkSoft}
              accessibilityLabel="房號，6 碼英文和數字"
              returnKeyType="go"
              onSubmitEditing={() => isRoomCode(code) && void join()}
              style={[styles.code, code ? styles.codeFilled : null]}
            />
            <View style={{ width: 104 }}>
              <Button
                label="加入"
                kind="secondary"
                compact
                busy={busy === 'join'}
                onPress={() => void join()}
                disabled={busy !== null || !isRoomCode(code)}
              />
            </View>
          </View>

          <SectionTitle>開新房間</SectionTitle>
        </>
      )}
      {cs || quizDuel.friendRooms ? (
        <Segmented
          label="玩法"
          options={[
            { value: 'QUIZ' as const, label: '搶答比賽' },
            ...(quizDuel.friendRooms ? [{ value: 'DUEL' as const, label: '極限攻防' }] : []),
            ...(cs ? [{ value: 'SURVIVAL' as const, label: '逛三園' }] : []),
          ]}
          value={game}
          onChange={setGame}
        />
      ) : null}
      {survival && cs ? (
        <>
          <CutPanel cut={14} lip={5} style={styles.panel}>
            <Segmented
              label="勝負方式"
              options={(['LAST_SURVIVOR', 'FIRST_OUT'] as const).map((o) => ({ value: o, label: outcomeLabel(o) }))}
              value={outcome}
              onChange={setOutcome}
            />
            <Body muted small>
              {outcomeHint(outcome)}
            </Body>
            <Segmented
              label="每回合時間"
              options={cs.turnSecondsOptions.map((n) => ({ value: n, label: `${n} 秒` }))}
              value={csTurn ?? cs.defaultTurnSeconds}
              onChange={setTurnSeconds}
            />
            <Segmented
              label="人數上限"
              options={csSeats.map((n) => ({ value: n, label: `${n}` }))}
              value={csSize}
              onChange={setCsPlayers}
            />
          </CutPanel>
          {modes.length > 1 ? (
            <>
              <Segmented
                label="答案判定"
                options={modes.map((m) => ({ value: m, label: validationModeLabel[m] }))}
                value={validationMode}
                onChange={setValidationMode}
              />
              <Body muted small>
                {validationModeHint[validationMode]}
              </Body>
            </>
          ) : null}
          <SectionTitle>分類</SectionTitle>
          {custom ? (
            <TextInput
              style={styles.code}
              value={customTitle}
              onChangeText={setCustomTitle}
              maxLength={48}
              placeholder="輸入自訂分類"
              accessibilityLabel="自訂分類"
            />
          ) : (
            <>
              <Body muted small>
                大家輪流說出屬於這個分類的東西，說過的不能重複，時間到或放棄就出局。
              </Body>
              {cs.categories.length > 12 ? (
                <View style={styles.search}>
                  <TextInput
                    value={csQuery}
                    onChangeText={setCsQuery}
                    placeholder="搜尋分類"
                    placeholderTextColor={palette.inkSoft}
                    accessibilityLabel="搜尋分類"
                    autoCorrect={false}
                    returnKeyType="search"
                    style={styles.searchInput}
                  />
                  {csQuery ? (
                    <Button label="清除" kind="quiet" onPress={() => setCsQuery('')} style={{ alignSelf: 'center' }} />
                  ) : null}
                </View>
              ) : null}
              <View style={styles.topicGrid}>
                {[{ id: 'random', nameZhTW: '隨機' }, ...csShown].map((c) => (
                  <GridKey
                    key={c.id}
                    label={c.nameZhTW}
                    selected={categoryId === c.id}
                    onPress={() => setCategoryId(c.id)}
                  />
                ))}
              </View>
              {cs.categories.length > 0 && csShown.length === 0 ? (
                <Body muted small>
                  找不到「{csQuery.trim()}」，換個字試試。
                </Body>
              ) : null}
            </>
          )}
        </>
      ) : (
        <>
          {duelRoom ? (
            <CutPanel cut={14} lip={5} style={styles.panel}>
              <RuleLines lines={quizDuelRuleLines(quizDuel)} />
              <Body muted small>
                兩人對戰，打字作答。
              </Body>
            </CutPanel>
          ) : (
            <CutPanel cut={14} lip={5} style={styles.panel}>
              <Segmented
                label="作答方式（整局固定）"
                options={[
                  { value: 'MULTIPLE_CHOICE' as AnswerMode, label: labels.MULTIPLE_CHOICE },
                  { value: 'TEXT_ENTRY' as AnswerMode, label: labels.TEXT_ENTRY },
                ]}
                value={mode}
                onChange={pickMode}
              />
              {mode === 'MULTIPLE_CHOICE' ? (
                <Segmented
                  label="連對加分"
                  value={enabledBonus === undefined ? 'default' : enabledBonus ? 'on' : 'off'}
                  options={[
                    ...(opts.comboClimaxDefault === undefined ? [{ value: 'default', label: '依房規' }] : []),
                    { value: 'on', label: '開啟' },
                    { value: 'off', label: '關閉' },
                  ]}
                  onChange={(v) => setBonus(v === 'default' ? null : v === 'on')}
                />
              ) : null}
              <Segmented
                label="尾題加分"
                value={enabledFinalBonus === undefined ? 'default' : enabledFinalBonus ? 'on' : 'off'}
                options={[
                  ...(enabledFinalBonus === undefined ? [{ value: 'default', label: '依房規' }] : []),
                  { value: 'on', label: '開啟' },
                  { value: 'off', label: '關閉' },
                ]}
                onChange={(v) => setFinalBonus(v === 'default' ? null : v === 'on')}
              />
              {enabledFinalBonus && finale(scoring, count) ? <Body>{finale(scoring, count)}</Body> : null}
              <Segmented
                label="題數"
                options={opts.allowedQuestionCounts.map((n) => ({ value: n, label: `${n} 題` }))}
                value={count}
                onChange={setCount}
              />
              <Segmented
                label="每題時間"
                options={opts.allowedTimesMs[mode].map((ms) => ({ value: ms, label: secondsText(ms) }))}
                value={timeMs}
                onChange={setTimeMs}
              />
              <Segmented
                label="人數上限"
                options={seats.map((n) => ({ value: n, label: `${n}` }))}
                value={maxPlayers}
                onChange={setMaxPlayers}
              />
            </CutPanel>
          )}

          {duelWaiting ? (
            <CutPanel cut={14} lip={5} style={styles.waiting}>
              <Image
                source={require('../assets/p0/mode-duel.webp')}
                style={styles.waitingArt}
                contentFit="cover"
                contentPosition={{ left: '50%', top: '25%' }}
                accessible={false}
              />
              <Text style={styles.waitingTitle}>專用題庫準備中</Text>
              <Text style={styles.waitingText}>題庫上線後就會開放。</Text>
            </CutPanel>
          ) : (
            <>
              <SectionTitle right={<Text style={styles.count}>{`${topicIds.length} / ${MAX_TOPICS}`}</Text>}>
                出題範圍
              </SectionTitle>
              <View style={styles.search}>
                <TextInput
                  value={topicQuery}
                  onChangeText={setTopicQuery}
                  placeholder="搜尋主題"
                  placeholderTextColor={palette.inkSoft}
                  accessibilityLabel="搜尋主題"
                  autoCorrect={false}
                  returnKeyType="search"
                  style={styles.searchInput}
                />
                {topicQuery ? (
                  <Button label="清除" kind="quiet" onPress={() => setTopicQuery('')} style={{ alignSelf: 'center' }} />
                ) : null}
              </View>
              {topicIds.length ? (
                <View style={styles.chips} accessibilityLabel="已選主題">
                  {topicIds.map((id) => (
                    <Chip
                      key={id}
                      label={`${eligible.find((t) => t.topicId === id)?.name ?? id}　✕`}
                      selected
                      onPress={() => setTopicIds(topicIds.filter((x) => x !== id))}
                    />
                  ))}
                </View>
              ) : null}
              <Body muted small>
                {topics.isLoading
                  ? '正在載入主題…'
                  : eligible.length
                    ? found.length
                      ? '可以選好幾個主題。'
                      : topicQuery.trim()
                        ? `找不到「${topicQuery.trim()}」，換個字試試。`
                        : ''
                    : '目前沒有支援這種作答方式的主題，請切換模式。'}
              </Body>
              <View style={styles.topicGrid}>
                {found.map((t) => (
                  <GridKey
                    key={t.topicId}
                    label={t.name}
                    hint="加入這個主題"
                    onPress={() => setTopicIds(topicIds.length >= MAX_TOPICS ? topicIds : [...topicIds, t.topicId])}
                  />
                ))}
              </View>
            </>
          )}
          {topics.error ? <Banner kind="error" text={errorText(topics.error)} /> : null}
        </>
      )}
    </Screen>
  );
}

export async function shareInvite(code: string, url: string) {
  await Share.share({ message: `來 考考你一起比賽！房號 ${code}\n${url}` });
}

/** One topic or category in the three-column grid. */
function GridKey({
  label,
  hint,
  selected,
  onPress,
}: {
  label: string;
  hint?: string;
  selected?: boolean;
  onPress: () => void;
}) {
  const styles = useStyles();
  const { width } = useWindowDimensions();
  const name = keyName(label, (width - 2 * space.lg - 8) * 0.314 - 10);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ selected: !!selected }}
      onPressIn={tapFeedback}
      onPress={onPress}
      style={({ pressed }) => [styles.topicKey, pressed && { opacity: 0.7 }]}
    >
      <View style={[StyleSheet.absoluteFill, LEAN, styles.topicFace, selected && styles.topicFaceOn]} />
      <Text
        allowFontScaling={false}
        numberOfLines={2}
        style={[styles.topicText, { fontSize: name.size, lineHeight: name.size + 5 }, selected && styles.topicTextOn]}
      >
        {name.text}
      </Text>
    </Pressable>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    join: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
    waiting: {},
    waitingArt: { width: '100%', height: 170 },
    waitingTitle: {
      color: '#FFE27A',
      fontFamily: DISPLAY_FONT,
      fontSize: font.title,
      textAlign: 'center',
      paddingTop: 12,
    },
    waitingText: {
      fontFamily: DISPLAY_FONT,
      color: '#DCE6FF',
      fontSize: font.body,
      textAlign: 'center',
      paddingHorizontal: 16,
      paddingTop: 4,
      paddingBottom: 16,
    },
    code: {
      fontFamily: DISPLAY_FONT,
      borderBottomWidth: 4,
      borderBottomColor: '#4A78EC',
      flex: 1,
      minWidth: 0,
      minHeight: 56,
      borderRadius: radius.md,
      paddingHorizontal: space.md,
      backgroundColor: '#0B1B5E',
      color: '#FFFFFF',
      fontSize: font.lead,
    },
    codeFilled: { fontFamily: DISPLAY_FONT, fontSize: font.title, letterSpacing: 5 },
    panel: { padding: space.md, gap: space.md },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    topicGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 9, paddingHorizontal: 4 },
    topicKey: { width: '31.4%', minHeight: 46, justifyContent: 'center', paddingHorizontal: 5, paddingBottom: 3 },
    topicFace: { borderRadius: 7, backgroundColor: '#1B3CA8', borderBottomWidth: 4, borderBottomColor: '#0B1B5E' },
    topicFaceOn: { backgroundColor: '#FFC636', borderBottomColor: '#A85B00' },
    topicText: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, textAlign: 'center' },
    topicTextOn: { color: '#4A2300' },
    search: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    searchInput: {
      fontFamily: DISPLAY_FONT,
      borderBottomWidth: 4,
      borderBottomColor: '#4A78EC',
      flex: 1,
      minWidth: 0,
      minHeight: 48,
      borderRadius: 8,
      backgroundColor: '#0B1B5E',
      paddingHorizontal: space.md,
      color: '#FFFFFF',
      fontSize: font.body,
    },
    count: { color: palette.inkSoft, fontFamily: DISPLAY_FONT, fontSize: font.body },
  }),
);
