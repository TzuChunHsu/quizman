import { Image } from 'expo-image';
import { useQuery } from '@tanstack/react-query';
import { useSession } from '../src/state/session';
import { stageChrome as ink } from '../src/lib/stage-chrome';
import { useHideAppTabs } from '../src/components/app-navigation-shell';
import { useRankedAvailability } from '../src/lib/use-ranked-availability';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { RankedQueueArt } from '../src/components/ArenaMotion';
import { Sheet } from '../src/components/game';
import { ArenaBackdrop, ArenaTile, arenaInk } from '../src/components/arena-stage';
import { arenaQueueState, rankedAutoEntry, rankedAutoState } from '../src/lib/arena-stage.logic';
import { Icon } from '../src/components/icons';
import { Banner, Button, Screen } from '../src/components/ui';
import { api, ApiError, errorText } from '../src/lib/api';
import { cue } from '../src/lib/feedback';
import { apiErrorText } from '../src/lib/errors.logic';
import type { AnswerMode, ServerEnvelope } from '../src/lib/types';
import { MatchSocket } from '../src/lib/ws';
import { useSocketWake } from '../src/lib/ws-wake';
import { renewalIsFinal } from '../src/lib/ws.logic';
import { queueOpenNow, quizDuelRuleLines, rankedModeLabels, scheduleText } from '../src/lib/remote-config.logic';
import { DISPLAY_FONT, font, space } from '../src/theme';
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
  const setTicket = useMatchTicket((s) => s.set);
  const params = useLocalSearchParams<{ mode?: string; start?: string; requeue?: string }>();
  const [mode, setMode] = useState<AnswerMode>(params.mode === 'TEXT_ENTRY' ? 'TEXT_ENTRY' : 'MULTIPLE_CHOICE');
  const intentMode = rankedAutoEntry(params.start, params.requeue, params.mode);
  const [autoResolved, setAutoResolved] = useState(false);
  const autoConsumed = useRef(false);
  const [rulesVisible, setRulesVisible] = useState(false);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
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
    setTicket({ kind: 'RANKED', roomId, url: ws.url, ticket: ws.ticket, matchedAt: Date.now() });
    router.replace(`/match/${roomId}`);
  };

  const join = async () => {
    if (pending.current || cancelling.current) return;
    setErr(null);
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
      setInfo(`目前積分 ${t.rating}，尋找對手中…`);
      const s = new MatchSocket(
        t.ws.url,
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
          if (status === 'open') setInfo(`目前積分 ${t.rating}，尋找對手中…`);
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
  const ruleLines = duelRules
    ? [...quizDuelRuleLines(quizDuel, true), '中途離開視為落敗']
    : [
        '一對一，同時出題、伺服器計時',
        '同分為和局，不比毫秒',
        '中途離開視為落敗',
        `${labels.MULTIPLE_CHOICE}與${labels.TEXT_ENTRY}各自計分、各自排行`,
      ];
  useEffect(() => {
    if (!autoPending || autoConsumed.current || autoState === 'checking') return;
    consumeAuto();
    if (autoState === 'join') void join();
    else setErr('此擂台目前無法配對，請查看開放時間或選另一種作答方式。');
    // An explicit home tile or rematch consumes exactly one attempt, never waiting for a later reopening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPending, autoState]);
  return (
    <Screen
      backdrop={<ArenaBackdrop />}
      footer={
        searching ? (
          <Button label="取消配對" kind="secondary" icon="close" onPress={cancel} busy={busy} />
        ) : preparing ? (
          busy ? null : (
            <Button label="取消" kind="secondary" icon="close" onPress={consumeAuto} />
          )
        ) : (
          <Button
            label={
              open ? '登場配對' : scheduled && availability?.[mode] === undefined ? '確認開放狀態中' : '目前不開放'
            }
            icon="buzzer"
            onPress={join}
            busy={busy}
            disabled={!open}
          />
        )
      }
    >
      {err && <Banner kind="error" text={err} />}
      {!searching && !preparing && <Track />}
      {searching || preparing ? (
        <View style={styles.search} accessibilityLiveRegion="polite">
          <RankedQueueArt searching={searching} />
          <Text style={styles.searchTitle}>{searching ? '正在找實力相近的對手' : '準備進入配對'}</Text>
          <Text style={styles.searchBody}>{labels[mode]}</Text>
          {searching && (
            <>
              <SearchClock />
              <Text style={styles.searchBody}>{info}</Text>
              <Text style={styles.searchHint}>配對成功會自動進場；離開這頁前記得取消。</Text>
            </>
          )}
        </View>
      ) : (
        <View style={styles.selection}>
          <View style={styles.masthead}>
            <View style={styles.heading}>
              <Text style={styles.kicker}>一對一 · 排位競技</Text>
              <Text style={styles.modeTitle} accessibilityRole="header">
                選你的擂台
              </Text>
            </View>
            <Pressable
              style={({ pressed }) => [styles.rulesHit, pressed && { opacity: 0.7 }]}
              onPress={() => setRulesVisible(true)}
              accessibilityRole="button"
              accessibilityLabel={`查看${labels[mode]}規則`}
            >
              <View style={styles.rulesDot}>
                <Text style={styles.rulesPunctuation}>!</Text>
              </View>
            </Pressable>
          </View>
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
            <Icon name="clock" size={16} color={arenaInk.brass} />
            <Text style={styles.timeText}>
              {labels[mode]} · {scheduleText(schedule[mode])}
            </Text>
          </View>
          <Sheet visible={rulesVisible} title={`${labels[mode]}規則`} onClose={() => setRulesVisible(false)}>
            <View style={styles.rules}>
              {ruleLines.map((line) => (
                <View key={line} style={styles.ruleRow}>
                  <Icon name="check" size={16} color={arenaInk.brass} strokeWidth={3} />
                  <Text style={styles.ruleText}>{line}</Text>
                </View>
              ))}
            </View>
            <Button label="回到擂台" kind="secondary" onPress={() => setRulesVisible(false)} />
          </Sheet>
        </View>
      )}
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
    <Text
      style={{ color: arenaInk.brass, fontFamily: DISPLAY_FONT, fontSize: font.title, fontVariant: ['tabular-nums'] }}
    >
      {`${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`}
    </Text>
  );
}

const styles = StyleSheet.create({
  selection: { flexGrow: 1, gap: 10 },
  masthead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  heading: { flex: 1, gap: 3 },
  kicker: { color: arenaInk.brass, fontWeight: '900', letterSpacing: 1.5, fontSize: 11 },
  modeTitle: { color: arenaInk.text, fontFamily: DISPLAY_FONT, fontSize: 29 },
  rulesHit: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  rulesDot: {
    width: 27,
    height: 27,
    borderRadius: 14,
    backgroundColor: ink.panel,
    borderColor: arenaInk.brass,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rulesPunctuation: { color: arenaInk.brass, fontWeight: '900', fontSize: 16, includeFontPadding: false },
  modeTile: { flexGrow: 1, minHeight: 134 },
  rules: { backgroundColor: arenaInk.base, borderRadius: 12, padding: space.md, gap: space.sm },
  ruleRow: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
  ruleText: { color: arenaInk.text, fontSize: font.body, flex: 1 },
  time: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  timeText: { color: arenaInk.soft, fontSize: font.small, fontWeight: '700', flex: 1 },
  search: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', gap: space.sm, paddingVertical: space.xl },
  searchTitle: { fontFamily: DISPLAY_FONT, fontSize: font.title, color: arenaInk.text, textAlign: 'center' },
  searchBody: { color: arenaInk.text, fontSize: font.body, textAlign: 'center' },
  searchHint: { color: arenaInk.soft, fontSize: font.small, textAlign: 'center' },
});

function Track() {
  const [preview, toggle] = useState(false);
  const me = useSession((s) => s.me);
  const { data } = useQuery({
    queryKey: ['me', 'ranked-track', me?.userId],
    enabled: !!me && !me.isGuest,
    queryFn: () =>
      api<{
        track: null | {
          weekly: number;
          index: number;
          remaining: number;
          won: boolean;
          firstWinCoins: number;
          tiers: { goal: number; coins: number; gems: number }[];
        };
      }>('/v1/me/ranked-track'),
  });
  const t = data?.track;
  if (!t) return null;
  const sources = [
    require('../assets/r4/ranked-chest-bronze.webp'),
    require('../assets/r4/ranked-chest-silver.webp'),
    require('../assets/r4/ranked-chest-gold.webp'),
    require('../assets/r4/reward-chest-mixed.webp'),
  ];
  return (
    <View style={{ backgroundColor: '#162235', borderRadius: 18, padding: 12, gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Image source={require('../assets/r4/ranked-medal.webp')} style={{ width: 32, height: 32 }} />
        <Text style={{ color: ink.gold, fontWeight: '800', flex: 1 }}>
          本週 {t.weekly} 枚 · 再 {t.remaining} 枚開箱
        </Text>
      </View>
      <View style={{ flexDirection: 'row' }}>
        {t.tiers.map((r, i) => (
          <View
            key={i}
            style={{
              flex: 1,
              alignItems: 'center',
              borderBottomWidth: 2,
              borderColor: i === t.index ? ink.gold : 'transparent',
              paddingBottom: 6,
            }}
          >
            <Image source={sources[i]} style={{ width: 54, height: 54 }} />
            <Text style={{ color: ink.gold }}>
              {i === 3 ? '每 ' : ''}
              {r.goal} 枚
            </Text>
            <Text style={{ color: ink.ink, fontSize: 12 }}>{r.coins} 幣</Text>
            <Text style={{ color: ink.ink, fontSize: 12 }}>{r.gems} 汪鑽</Text>
          </View>
        ))}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Image source={require('../assets/r4/ranked-first-win.webp')} style={{ width: 34, height: 34 }} />
        <Text style={{ color: ink.ink }}>
          每日首勝 +{t.firstWinCoins} 柯基幣 {t.won ? '已領取' : ''}
        </Text>
      </View>
      <Text style={{ color: ink.soft, fontSize: 12 }}>
        勝 3 · 平 2 · 敗 1。雙方完成至少一半作答，同一對手每日限計 3 場。每週重置，循環寶箱餘額保留。
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: preview }}
        onPress={() => toggle(!preview)}
        style={{ minHeight: 44, justifyContent: 'center' }}
      >
        <Text style={{ color: ink.gold }}>{preview ? '收起預覽' : '預覽賽季限定外觀'}</Text>
      </Pressable>
      {preview && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ width: 80, height: 80, alignItems: 'center', justifyContent: 'center' }}>
            <Image
              source={require('../assets/ui/avatar-default.webp')}
              style={{ width: 58, height: 58, borderRadius: 29 }}
            />
            <Image
              source={require('../assets/r4/ranked-season-frame.webp')}
              style={{ position: 'absolute', width: 80, height: 80 }}
            />
          </View>
          <View style={{ flex: 1, aspectRatio: 4, justifyContent: 'center' }}>
            <Image source={require('../assets/r4/ranked-season-nameplate.webp')} style={StyleSheet.absoluteFill} />
            <View style={{ marginLeft: '9%', width: '60%' }}>
              <Text numberOfLines={1} style={{ color: '#F5EFE4', fontWeight: '800' }}>
                {me?.nickname}
              </Text>
              <Text style={{ fontSize: 11, color: '#E5C483' }}>賽季限定</Text>
            </View>
          </View>
        </View>
      )}
    </View>
  );
}
