import { Image } from 'expo-image';
import { useQuery } from '@tanstack/react-query';
import { useSession } from '../src/state/session';
import { useCosmeticEquipment } from '../src/lib/cosmetics';
import { stageChrome as ink } from '../src/lib/stage-chrome';
import { useHideAppTabs } from '../src/components/app-navigation-shell';
import { useRankedAvailability } from '../src/lib/use-ranked-availability';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { QueueStage } from '../src/components/battle-stage';
import { Sheet } from '../src/components/game';
import { ArenaBackdrop, ArenaTile, arenaInk } from '../src/components/arena-stage';
import { arenaQueueState, rankedAutoEntry, rankedAutoState } from '../src/lib/arena-stage.logic';
import { SeasonRewardClaim, SeasonRewardStrip } from '../src/components/season-rewards';
import { ResourceIcon } from '../src/components/icons';
import { RANKED_CHEST } from '../src/components/RewardChest';
import { tapFeedback } from '../src/lib/tap';
import { Banner, Button, Screen } from '../src/components/ui';
import { activeRunOf, api, ApiError, errorText } from '../src/lib/api';
import { cue } from '../src/lib/feedback';
import { apiErrorText } from '../src/lib/errors.logic';
import type { AnswerMode, ServerEnvelope } from '../src/lib/types';
import { MatchSocket } from '../src/lib/ws';
import { useSocketWake } from '../src/lib/ws-wake';
import { renewalIsFinal } from '../src/lib/ws.logic';
import { RATING_RULE_LINES } from '../src/lib/ranked-result.logic';
import { queueOpenNow, quizDuelRuleLines, rankedModeLabels, scheduleText } from '../src/lib/remote-config.logic';
import { DISPLAY_FONT, font, space } from '../src/theme';
import { scoreRules, finale } from '../src/lib/battle-focus.logic';
import { useDisplay } from '../src/state/display';
import { useMatchTicket } from '../src/state/match';

interface Admission {
  ws: { url: string; ticket: string };
  rating: number;
  matchId?: string;
}

export default function Ranked() {
  const quizDuel = useDisplay((x) => x.display.quizDuel);
  const baseLabels = useDisplay((x) => x.display.ui.answerModeLabels);
  const labels = rankedModeLabels(baseLabels, quizDuel);
  const schedule = useDisplay((x) => x.display.rankedSchedule);
  const router = useRouter();
  const me = useSession((x) => x.me);
  const outfit = useCosmeticEquipment();
  const setTicket = useMatchTicket((s) => s.set);
  const params = useLocalSearchParams<{ mode?: string; start?: string; requeue?: string }>();
  const [mode, setMode] = useState<AnswerMode>(params.mode === 'TEXT_ENTRY' ? 'TEXT_ENTRY' : 'MULTIPLE_CHOICE');
  const rivals = useDisplay((x) => x.display.rivals);
  const [allowRival, setAllowRival] = useState(false);
  const ai = rivals?.ranked && rivals[mode] ? rivals : undefined;
  const caption = `排位競技　${labels[mode]}`;
  const intentMode = rankedAutoEntry(params.start, params.requeue, params.mode);
  const [autoResolved, setAutoResolved] = useState(false);
  const autoConsumed = useRef(false);
  const [rulesVisible, setRulesVisible] = useState(false);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  /** the unfinished solo run that keeps the queue closed */
  const [resume, setResume] = useState<string | null>(null);
  const sock = useRef<MatchSocket | null>(null);
  useSocketWake(sock);
  const pending = useRef<Promise<Admission> | null>(null);
  const cancelling = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      sock.current?.close();
    };
  }, []);

  const handedRoom = useRef<string | null>(null);
  const openMatch = (roomId: string, ws: Admission['ws']) => {
    if (handedRoom.current === roomId) return;
    handedRoom.current = roomId;
    sock.current?.close();
    sock.current = null;
    cue('match_found');
    setTicket({ kind: 'RANKED', roomId, url: ws.url, ticket: ws.ticket, queue: { mode, caption } });
    router.replace(`/match/${roomId}`);
  };

  const join = async () => {
    if (pending.current || cancelling.current) return;
    setErr(null);
    setResume(null);
    setBusy(true);
    const requestTicket = async () => {
      if (cancelling.current || !mounted.current) throw new ApiError('TEMPORARY_UNAVAILABLE', '', 503, null);
      const request = api<Admission>('/v1/matchmaking/tickets', {
        method: 'POST',
        body: { answerMode: mode },
      });
      pending.current = request;
      try {
        return await request;
      } finally {
        if (pending.current === request) pending.current = null;
      }
    };
    try {
      const t = await requestTicket();
      if (!mounted.current) {
        if (!t.matchId) await api('/v1/matchmaking', { method: 'DELETE' }).catch(() => undefined);
        return;
      }
      if (t.matchId) {
        openMatch(t.matchId, t.ws);
        return;
      }
      setSearching(true);
      setInfo(`積分 ${t.rating}，配對成功會自動進場`);
      const s = new MatchSocket(
        ai && allowRival ? t.ws.url + '?rivals=ranked' : t.ws.url,
        t.ws.ticket,
        (m: ServerEnvelope) => {
          const p = m.payload as Record<string, unknown>;
          if (m.type === 'QUEUE_STATUS' && p.status === 'STILL_SEARCHING')
            setInfo('等待較久了，可以試試另一種作答方式或好友房。');
          if (m.type === 'QUEUE_STATUS' && p.status === 'NETWORK_SLOW')
            setInfo(
              `目前網路延遲約 ${Number(p.rttMs)} 毫秒，超過排位的 ${Number(p.limitMs)} 毫秒上限，暫時不會配對。換個網路後會自動重新判斷，也可以先玩好友房。`,
            );
          if (m.type === 'ERROR' && typeof p.code === 'string') setErr(apiErrorText(p.code, p.details));
          if (m.type === 'MATCH_FOUND') {
            const ws = p.ws as { url: string; ticket: string };
            openMatch(String(p.matchId), ws);
          }
        },
        (status) => {
          if (status === 'reconnecting') setInfo('正在重新連線至排位佇列…');
          if (status === 'open') setInfo(`積分 ${t.rating}，配對成功會自動進場`);
          if (status === 'closed') setSearching(false);
        },
        async () => {
          try {
            const renewed = await requestTicket();
            if (renewed.matchId && mounted.current) openMatch(renewed.matchId, renewed.ws);
            return renewed.ws.ticket;
          } catch (error) {
            if (error instanceof ApiError && renewalIsFinal(error.code)) setErr(errorText(error));
            throw error;
          }
        },
      );
      sock.current = s;
      s.connect();
    } catch (e) {
      setResume(activeRunOf(e));
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    if (cancelling.current) return;
    cancelling.current = true;
    setBusy(true);
    setErr(null);
    try {
      await pending.current?.catch(() => undefined);
      await api('/v1/matchmaking', { method: 'DELETE' });
      sock.current?.close();
      sock.current = null;
      setSearching(false);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      cancelling.current = false;
      setBusy(false);
    }
  };

  const { availability, unavailable } = useRankedAvailability();
  const duelRules = quizDuel.ranked && mode === 'TEXT_ENTRY';
  const now = Date.now();
  const scheduled = queueOpenNow(schedule[mode], now);
  const open = availability?.[mode] === true && scheduled;
  const autoPending = !autoResolved && intentMode === mode;
  const autoState = rankedAutoState(availability?.[mode], scheduled, unavailable);
  const preparing = (busy && !searching) || (autoPending && autoState !== 'stop');
  useHideAppTabs(preparing || searching);
  const consumeAuto = () => {
    autoConsumed.current = true;
    setAutoResolved(true);
  };
  const scoring = useDisplay((x) => x.display.rankedScoring?.[mode]);
  const ruleLines = duelRules
    ? [...quizDuelRuleLines(quizDuel, true), ...RATING_RULE_LINES]
    : [
        '一對一，同時出題、伺服器計時',
        ...scoreRules(scoring),
        '同分為和局，不比毫秒',
        ...RATING_RULE_LINES,
        `${labels.MULTIPLE_CHOICE}與${labels.TEXT_ENTRY}各自計分、各自排行`,
      ];
  useEffect(() => {
    if (!autoPending || autoConsumed.current || autoState === 'checking') return;
    consumeAuto();
    if (autoState === 'join') {
      if (!ai) void join();
    } else setErr('此擂台目前無法配對，請查看開放時間或選另一種作答方式。');
    // When rivals are available, let players choose the queue terms before entering.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPending, autoState]);
  if (searching || preparing)
    return (
      <QueueStage
        me={{ userId: me?.userId ?? '', nickname: me?.nickname ?? '你', outfit: outfit.data }}
        caption={caption}
        mode={mode}
        title={searching ? '尋找對手中' : '準備進入配對'}
        note={err ?? (searching ? info : null)}
        searching={searching}
        clock={searching ? <SearchClock /> : null}
      >
        {searching ? (
          <Button label="取消配對" kind="secondary" onPress={cancel} busy={busy} />
        ) : busy ? null : (
          <Button label="取消" kind="secondary" onPress={consumeAuto} />
        )}
      </QueueStage>
    );
  return (
    <Screen
      backdrop={<ArenaBackdrop />}
      onClose={() => (router.canGoBack() ? router.back() : router.replace('/battle'))}
      edges={['top', 'bottom']}
      footer={
        <Button
          hero
          label={
            open
              ? '登場配對'
              : !scheduled
                ? '目前不開放'
                : availability?.[mode] === undefined
                  ? '確認開放狀態中'
                  : duelRules
                    ? '題庫準備中'
                    : '目前不開放'
          }
          onPress={join}
          busy={busy}
          disabled={!open}
        />
      }
    >
      {err && (
        <Banner
          kind="error"
          text={err}
          action={resume ? { label: '回到那場挑戰', onPress: () => router.replace(`/run/${resume}`) } : undefined}
        />
      )}
      <View style={styles.selection}>
        <Text style={styles.modeTitle} accessibilityRole="header">
          選你的擂台
        </Text>
        <ArenaTile
          hero
          variant="quick"
          title={labels.MULTIPLE_CHOICE}
          caption={arenaQueueState(availability?.MULTIPLE_CHOICE, queueOpenNow(schedule.MULTIPLE_CHOICE, now))}
          selected={mode === 'MULTIPLE_CHOICE'}
          onPress={() => setMode('MULTIPLE_CHOICE')}
          style={styles.modeTile}
        />
        <ArenaTile
          hero
          variant="duel"
          title={labels.TEXT_ENTRY}
          caption={arenaQueueState(availability?.TEXT_ENTRY, queueOpenNow(schedule.TEXT_ENTRY, now))}
          selected={mode === 'TEXT_ENTRY'}
          onPress={() => setMode('TEXT_ENTRY')}
          style={styles.modeTile}
        />
        <View style={styles.time}>
          {!duelRules && scoring ? (
            <Text style={styles.timeText}>
              {[scoring.questionCount + ' 題', scoring.answerTimeMs / 1000 + ' 秒／題', finale(scoring)]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          ) : null}
          {schedule[mode].alwaysOpen ? null : <Text style={styles.timeText}>{scheduleText(schedule[mode])}</Text>}
          <Button
            label="規則"
            kind="quiet"
            accessibilityHint={`查看${labels[mode]}規則`}
            onPress={() => setRulesVisible(true)}
            style={{ alignSelf: 'center' }}
          />
        </View>
        {ai && (
          <View style={{ gap: 6 }}>
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: allowRival }}
              onPress={() => setAllowRival((v) => !v)}
              style={{ paddingVertical: 10 }}
            >
              <Text style={styles.timeText}>{allowRival ? '☑' : '☐'} 找不到真人時，接受電腦補位（一樣計分）</Text>
            </Pressable>
          </View>
        )}
        <SeasonRewardClaim />
        <View style={{ gap: 8 }}>
          <Track />
          <SeasonRewardStrip />
        </View>
        <Sheet visible={rulesVisible} title={`${labels[mode]}規則`} onClose={() => setRulesVisible(false)}>
          <View style={styles.rules}>
            {ruleLines.map((line) => (
              <View key={line} style={styles.ruleRow}>
                <Text style={styles.ruleText}>{line}</Text>
              </View>
            ))}
          </View>
          <Button label="回到擂台" kind="secondary" onPress={() => setRulesVisible(false)} />
        </Sheet>
      </View>
    </Screen>
  );
}

/** Real waiting time since the search screen appeared (never an estimate). */
function SearchClock() {
  const [since] = useState(() => Date.now());
  const [now, setNow] = useState(since);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const sec = Math.floor((now - since) / 1000);
  return (
    <Text allowFontScaling={false} style={styles.clock}>
      {`${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`}
    </Text>
  );
}

const styles = StyleSheet.create({
  clock: {
    color: '#FFE27A',
    fontFamily: DISPLAY_FONT,
    fontSize: 48,
    lineHeight: 58,
    fontVariant: ['tabular-nums'],
    textShadowColor: 'rgba(8, 12, 40, 0.75)',
    textShadowRadius: 3,
    textShadowOffset: { width: 0, height: 2 },
  },
  selection: { flexGrow: 1, gap: 10 },
  modeTitle: { color: arenaInk.text, fontFamily: DISPLAY_FONT, fontSize: 30, paddingRight: 48 },
  // lower than this and the picture above the words loses the faces
  modeTile: { flexGrow: 1, minHeight: 172 },
  rules: { backgroundColor: arenaInk.base, borderRadius: 8, padding: space.md, gap: space.sm },
  ruleRow: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
  ruleText: { fontFamily: DISPLAY_FONT, color: arenaInk.text, fontSize: font.body, flex: 1 },
  time: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  timeText: { color: arenaInk.soft, fontSize: font.small, fontFamily: DISPLAY_FONT, flex: 1 },
});

interface RankedTrack {
  weekly: number;
  index: number;
  remaining: number;
  won: boolean;
  firstWinCoins: number;
  tiers: { goal: number; coins: number; gems: number }[];
}
const TRACK_CHESTS = [RANKED_CHEST.bronze, RANKED_CHEST.silver, RANKED_CHEST.gold, RANKED_CHEST.repeat] as const;
const TRACK_NAMES = ['銅寶箱', '銀寶箱', '金寶箱', '循環寶箱'] as const;

/** The next chest at a glance; the whole ladder, the rules and the season look are one tap away. */
function Track() {
  const [open, setOpen] = useState(false);
  const me = useSession((s) => s.me);
  const { data } = useQuery({
    queryKey: ['me', 'ranked-track', me?.userId],
    enabled: !!me && !me.isGuest,
    queryFn: () => api<{ track: RankedTrack | null }>('/v1/me/ranked-track'),
  });
  const t = data?.track;
  if (!t) return null;
  const next = t.tiers[t.index];
  if (!next) return null;
  const from = t.index === 0 || t.index === 3 ? 0 : t.tiers[t.index - 1]!.goal;
  const span = Math.max(1, t.index === 3 ? next.goal : next.goal - from);
  const got = Math.max(0, Math.min(span, span - t.remaining));
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`再 ${t.remaining} 枚勳章開${TRACK_NAMES[t.index]}，查看全部寶箱`}
        onPressIn={tapFeedback}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [track.strip, pressed && { transform: [{ translateY: 3 }] }]}
      >
        <Image source={TRACK_CHESTS[t.index]!.closed} style={{ width: 58, height: 58 }} contentFit="contain" />
        <View style={{ flex: 1, gap: 5 }}>
          <Text style={track.title}>
            再 {t.remaining} 枚勳章，開{TRACK_NAMES[t.index]}
          </Text>
          <View style={track.bar}>
            <View style={[track.fill, { width: `${(got / span) * 100}%` }]} />
          </View>
          <Prize coins={next.coins} gems={next.gems} />
        </View>
        {t.won ? null : (
          <View style={track.firstWin}>
            <Text style={track.firstWinText}>首勝</Text>
            <Text style={track.firstWinText}>+{t.firstWinCoins}</Text>
          </View>
        )}
      </Pressable>
      <Sheet visible={open} title="本週排位寶箱" onClose={() => setOpen(false)}>
        {t.tiers.map((r, i) => {
          const done = i < t.index;
          return (
            <View key={i} style={[track.row, i === t.index && track.rowNow]}>
              <Image
                source={done ? TRACK_CHESTS[i]!.open : TRACK_CHESTS[i]!.closed}
                style={{ width: 54, height: 54, opacity: done ? 0.6 : 1 }}
                contentFit="contain"
                accessible={false}
              />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={track.title}>{TRACK_NAMES[i]}</Text>
                <Text style={track.note}>
                  {i === 3 ? `滿 50 枚後，每 ${r.goal} 枚開一次` : done ? '已打開' : `累積 ${r.goal} 枚`}
                </Text>
              </View>
              <Prize coins={r.coins} gems={r.gems} />
            </View>
          );
        })}
        <Text style={track.note}>
          贏一場 3 枚、平手 2 枚、輸了也有 1 枚。雙方都要答完一半以上，同一位對手每天算 3
          場。每週一重新累積，循環寶箱的進度會留著。
        </Text>
        <Button label="回到擂台" kind="secondary" onPress={() => setOpen(false)} />
      </Sheet>
    </>
  );
}

function Prize({ coins, gems }: { coins: number; gems: number }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <ResourceIcon kind="coins" size={20} />
      <Text style={track.amount}>{coins}</Text>
      {gems ? (
        <>
          <ResourceIcon kind="gems" size={20} />
          <Text style={track.amount}>{gems}</Text>
        </>
      ) : null}
    </View>
  );
}

const track = StyleSheet.create({
  strip: {
    borderBottomWidth: 5,
    borderBottomColor: '#0B2169',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#1B3FA9',
  },
  title: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: font.body },
  bar: { height: 12, borderRadius: 6, backgroundColor: '#0B1B5E', overflow: 'hidden' },
  fill: { height: 12, borderRadius: 6, backgroundColor: '#FFC021' },
  amount: { color: '#FFE9A3', fontFamily: DISPLAY_FONT, fontSize: font.body },
  firstWin: {
    alignItems: 'center',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: '#D34B2E',
  },
  firstWinText: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 14, lineHeight: 18 },
  row: {
    borderBottomWidth: 5,
    borderBottomColor: '#0B2169',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 8,
    borderRadius: 8,
    backgroundColor: '#0B1B5E',
  },
  rowNow: { borderColor: '#FFD24A' },
  note: { fontFamily: DISPLAY_FONT, color: ink.soft, fontSize: font.small, lineHeight: 20 },
});
