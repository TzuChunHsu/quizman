import { useHideAppTabs } from '../src/components/app-navigation-shell';
import { useRankedAvailability } from '../src/lib/use-ranked-availability';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { STATE_ART } from '../src/lib/battle-art';
import { Segmented } from '../src/components/game';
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
import { DISPLAY_FONT, font, usePalette, makeThemedStyles, radius, space } from '../src/theme';
import { useDisplay } from '../src/state/display';
import { useMatchTicket } from '../src/state/match';

interface Admission {
  ws: { url: string; ticket: string };
  rating: number;
  matchId?: string;
}

export default function Ranked() {
  const palette = usePalette();
  const styles = useStyles();
  const quizDuel = useDisplay((x) => x.display.quizDuel);
  const baseLabels = useDisplay((x) => x.display.ui.answerModeLabels);
  const labels = rankedModeLabels(baseLabels, quizDuel);
  const schedule = useDisplay((x) => x.display.rankedSchedule);
  const router = useRouter();
  const setTicket = useMatchTicket((s) => s.set);
  const params = useLocalSearchParams<{ mode?: string; requeue?: string }>();
  const [mode, setMode] = useState<AnswerMode>(params.mode === 'TEXT_ENTRY' ? 'TEXT_ENTRY' : 'MULTIPLE_CHOICE');
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  useHideAppTabs(busy || searching);
  const [info, setInfo] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const sock = useRef<MatchSocket | null>(null);
  useSocketWake(sock);
  const pending = useRef<Promise<Admission> | null>(null);
  const cancelling = useRef(false);
  const mounted = useRef(true);
  const requeued = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      sock.current?.close();
    };
  }, []);

  const openMatch = (roomId: string, ws: Admission['ws']) => {
    sock.current?.close();
    sock.current = null;
    cue('match_found');
    setTicket({ kind: 'RANKED', roomId, url: ws.url, ticket: ws.ticket });
    router.replace(`/match/${roomId}`);
  };

  const join = async () => {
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

  const availability = useRankedAvailability();
  const duelRules = quizDuel.ranked && mode === 'TEXT_ENTRY';
  const open = availability?.[mode] === true && queueOpenNow(schedule[mode], Date.now());
  useEffect(() => {
    if (params.requeue !== '1' || requeued.current || !open) return;
    requeued.current = true;
    void join();
    // The explicit result-screen action consumes the auto-queue intent once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, params.requeue]);
  return (
    <Screen
      footer={
        searching ? (
          <Button label="取消配對" kind="secondary" icon="close" onPress={cancel} busy={busy} />
        ) : (
          <Button label={open ? '開始配對' : '目前不開放'} icon="buzzer" onPress={join} busy={busy} disabled={!open} />
        )
      }
    >
      {err && <Banner kind="error" text={err} />}
      {searching ? (
        <View style={styles.search} accessibilityLiveRegion="polite">
          <Image source={STATE_ART.matchmaking} style={styles.searchArt} contentFit="contain" accessible={false} />
          <Text style={styles.searchTitle}>正在找實力相近的對手</Text>
          <SearchClock />
          <Text style={styles.searchBody}>{info}</Text>
          <Text style={styles.searchHint}>配對成功會自動進場；離開這頁前記得取消。</Text>
        </View>
      ) : (
        <>
          <View style={styles.rules}>
            <Text style={styles.rulesTitle}>{duelRules ? `${labels.TEXT_ENTRY}規則` : '排位規則'}</Text>
            {(duelRules
              ? [...quizDuelRuleLines(quizDuel, true), '中途離開視為落敗']
              : [
                  '一對一，同時出題、伺服器計時',
                  '同分為和局，不比毫秒',
                  '中途離開視為落敗',
                  `${labels.MULTIPLE_CHOICE}與${labels.TEXT_ENTRY}各自計分、各自排行`,
                ]
            ).map((l) => (
              <View key={l} style={styles.ruleRow}>
                <Icon name="check" size={16} color={palette.chalk} strokeWidth={3} />
                <Text style={styles.ruleText}>{l}</Text>
              </View>
            ))}
          </View>
          <Segmented
            label="作答方式"
            options={[
              { value: 'MULTIPLE_CHOICE' as AnswerMode, label: labels.MULTIPLE_CHOICE },
              { value: 'TEXT_ENTRY' as AnswerMode, label: labels.TEXT_ENTRY },
            ]}
            value={mode}
            onChange={setMode}
          />
          <View style={styles.time}>
            <Icon name="clock" size={16} color={palette.inkSoft} />
            <Text style={styles.timeText}>
              {labels[mode]}排位：{scheduleText(schedule[mode])}
              {open ? '' : '，現在休息中'}
            </Text>
          </View>
        </>
      )}
    </Screen>
  );
}

/** Real waiting time since the search screen appeared (never an estimate). */
function SearchClock() {
  const palette = usePalette();
  const [since] = useState(() => Date.now());
  const [now, setNow] = useState(since);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const sec = Math.floor((now - since) / 1000);
  return (
    <Text style={{ color: palette.ink, fontFamily: DISPLAY_FONT, fontSize: font.title, fontVariant: ['tabular-nums'] }}>
      {`${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`}
    </Text>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    rules: {
      backgroundColor: palette.board,
      borderRadius: radius.lg,
      padding: space.md,
      gap: space.xs + 2,
      borderWidth: 4,
      borderColor: palette.boardDeep,
    },
    rulesTitle: { color: palette.boardText, fontFamily: DISPLAY_FONT, fontSize: font.lead, marginBottom: 2 },
    ruleRow: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
    ruleText: { color: palette.boardText, fontSize: font.body, flex: 1 },
    time: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
    timeText: { color: palette.inkSoft, fontSize: font.small, fontWeight: '700', flex: 1 },
    search: { alignItems: 'center', gap: space.sm, paddingVertical: space.xl },
    searchArt: { width: 180, height: 180 },
    searchTitle: { fontFamily: DISPLAY_FONT, fontSize: font.title, color: palette.navy, textAlign: 'center' },
    searchBody: { color: palette.ink, fontSize: font.body, textAlign: 'center' },
    searchHint: { color: palette.inkSoft, fontSize: font.small, textAlign: 'center' },
  }),
);
