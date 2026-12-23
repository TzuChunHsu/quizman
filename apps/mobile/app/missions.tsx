import { showPrize } from '../src/components/RewardChest';
/**
 * 任務 (operations-ready §3): today's three missions, this week's three, their chests, and last period's rewards
 * still waiting. The server deals the boards, counts progress and pays; each claim carries one idempotency key kept
 * across retries of the same tap, so a lost response cannot pay twice. 汪鑽 go to linked accounts only.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { EmptyView, ErrorView, SkeletonRows } from '../src/components/campus';
import { GradeMark, ResourceIcon } from '../src/components/icons';
import { Pop } from '../src/components/play-feedback';
import { Banner, TransientNotice, Button, Screen } from '../src/components/ui';
import { ApiError, api, errorText, newKey, serverClock } from '../src/lib/api';
import {
  boardTitle,
  completedCount,
  endsInText,
  isWeekly,
  missionFraction,
  missionRoute,
  missionState,
  sortMissions,
  type BoardView,
  type MissionView,
} from '../src/lib/missions.logic';
import { CHEST_ART, chestState, RANK_UP_BURST } from '../src/lib/brand-art';
import { missionsQuery } from '../src/lib/missions-query';
import { claimedText, claimRefusedText, rewardText, type RewardPaidView } from '../src/lib/rewards.logic';
import { announceGain } from '../src/state/feedback';
import { useDisplay } from '../src/state/display';
import { useSession } from '../src/state/session';
import { DISPLAY_FONT } from '../src/theme';

const BOARD_CORGI = require('../assets/p0/daily-mission-board.webp') as number;
const STAGE_DAILY = require('../assets/p0/shop-featured-stage.webp') as number;
const STAGE_WEEKLY = require('../assets/p0/shop-legendary-stage.webp') as number;

export default function MissionsScreen() {
  const qc = useQueryClient();
  const router = useRouter();
  const names = useDisplay((x) => x.display.resources.displayNames);
  const view = useQuery(missionsQuery);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [now, setNow] = useState(() => serverClock.now());
  const keys = useRef(new Map<string, string>());

  useEffect(() => {
    const t = setInterval(() => setNow(serverClock.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  if (view.isLoading)
    return (
      <Screen>
        <SkeletonRows rows={6} />
      </Screen>
    );
  if (view.error || !view.data)
    return (
      <Screen>
        <ErrorView text={errorText(view.error)} onRetry={() => void view.refetch()} />
      </Screen>
    );
  if (!view.data.enabled)
    return (
      <Screen>
        <EmptyView text="任務還沒開放，敬請期待。" />
      </Screen>
    );
  const v = view.data;

  const refresh = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['missions'] }),
      qc.invalidateQueries({ queryKey: ['me'] }),
      qc.invalidateQueries({ queryKey: ['credits'] }),
      qc.invalidateQueries({ queryKey: ['wardrobe'] }),
    ]);
  };

  const run = async (slot: string, path: string, periodKey: string) => {
    const key = keys.current.get(slot) ?? newKey();
    keys.current.set(slot, key);
    setBusy(slot);
    setMsg(null);
    try {
      const r = await api<RewardPaidView>(path, { method: 'POST', body: { periodKey }, idempotencyKey: key });
      const userId = useSession.getState().me?.userId;
      if (userId && !r.alreadyClaimed) {
        if (r.coins > 0) announceGain({ txId: `${slot}:coins`, userId, kind: 'coins', amount: r.coins });
        if (r.gems > 0) announceGain({ txId: `${slot}:gems`, userId, kind: 'gems', amount: r.gems });
        if (r.credits > 0) announceGain({ txId: `${slot}:credits`, userId, kind: 'credits', amount: r.credits });
      }
      keys.current.delete(slot);
      if (!r.alreadyClaimed) showPrize(claimedText(r, names), r);
      else setMsg({ kind: 'success', text: '已領取。' });
      await refresh();
    } catch (e) {
      if (
        e instanceof ApiError &&
        ['INVALID_STATE', 'GUEST_NOT_ALLOWED', 'VALIDATION_FAILED', 'FEATURE_UNAVAILABLE'].includes(e.code)
      ) {
        keys.current.delete(slot);
        void refresh();
      }
      setMsg({ kind: 'error', text: claimRefusedText(e instanceof ApiError ? e.code : undefined, errorText(e)) });
    } finally {
      setBusy(null);
    }
  };

  const claimMission = (b: BoardView, m: MissionView) =>
    run(`mission:${b.periodKey}:${m.missionId}`, `/v1/me/missions/${m.missionId}/claim`, b.periodKey);
  const claimChest = (b: BoardView) => run(`chest:${b.periodKey}`, '/v1/me/missions/chest/claim', b.periodKey);

  const boardCard = (b: BoardView, current: boolean) => (
    <Board
      key={b.periodKey}
      board={b}
      current={current}
      now={now}
      busy={busy}
      onMission={(m) => void claimMission(b, m)}
      onChest={() => void claimChest(b)}
      onPlay={(route) => router.push(route as never)}
      onLink={() => router.push('/settings?section=account')}
    />
  );

  return (
    <Screen>
      <View style={styles.top}>
        <Image source={BOARD_CORGI} style={styles.host} contentFit="contain" accessible={false} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.hello} accessibilityRole="header">
            {v.claimable > 0 ? `${v.claimable} 份獎勵等你領` : '做完三個就開寶箱'}
          </Text>
          <Text style={styles.reset}>每天 00:00 換新，週任務每週一換新</Text>
        </View>
      </View>
      <TransientNotice notice={msg} />
      {v.previous.map((b) => boardCard(b, false))}
      {v.daily ? boardCard(v.daily, true) : <EmptyView text="今天的任務還在準備中。" />}
      {v.weekly ? boardCard(v.weekly, true) : null}
    </Screen>
  );
}

/**
 * One period as a lit stage: the chest stands on it, three lamps lead to it, and what is inside lies next to it. Under
 * the stage each mission is a key: play it, or press to collect.
 */
function Board({
  board: b,
  current,
  now,
  busy,
  onMission,
  onChest,
  onPlay,
  onLink,
}: {
  board: BoardView;
  current: boolean;
  now: number;
  busy: string | null;
  onMission(m: MissionView): void;
  onChest(): void;
  onPlay(route: string): void;
  onLink(): void;
}) {
  const names = useDisplay((x) => x.display.resources.displayNames);
  const weekly = isWeekly(b.periodKey);
  const done = completedCount(b);
  const left = b.missions.length - done;
  const reward = b.chest.reward;
  return (
    <View style={[styles.board, { borderColor: weekly ? '#B98BFF' : '#5B86D6' }]}>
      <View style={styles.stage}>
        <Image
          source={weekly ? STAGE_WEEKLY : STAGE_DAILY}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          accessible={false}
        />
        <View style={styles.shade} />
        <View style={styles.head}>
          <Text style={styles.title} accessibilityRole="header">
            {boardTitle(b, current)}
          </Text>
          <Text style={styles.ends}>{endsInText(b.endsAt, now)}</Text>
        </View>
        <View style={styles.prize}>
          <Pop event={b.chest.claimable ? b.periodKey : undefined}>
            {b.chest.claimable ? (
              <Image source={RANK_UP_BURST} style={styles.glow} contentFit="contain" accessible={false} />
            ) : null}
            <Image
              source={CHEST_ART[weekly ? 'weekly' : 'daily'][chestState(b.chest)]}
              style={styles.chestArt}
              contentFit="contain"
              accessibilityLabel={weekly ? '每週寶箱' : '每日寶箱'}
            />
          </Pop>
          <View style={styles.inside}>
            <Text style={styles.insideNote}>
              {b.chest.claimed ? '寶箱開過了' : b.chest.claimable ? '可以開了！' : `再 ${left} 個就能開`}
            </Text>
            <View style={styles.loot}>
              <Loot kind="coins" value={reward.coins} />
              <Loot kind="play_credit" value={reward.credits} />
              <Loot kind="gems" value={reward.gems} />
            </View>
            {b.chest.designatedItem ? <Text style={styles.insideNote}>＋本週指定造型</Text> : null}
          </View>
        </View>
        <View style={styles.lamps} accessible accessibilityLabel={`完成 ${done} / ${b.missions.length}`}>
          {b.missions.map((m, i) => (
            <View key={m.missionId} style={[styles.lamp, i < done && styles.lampOn]} />
          ))}
        </View>
        {b.chest.claimable ? (
          <Button
            label="開寶箱"
            onPress={onChest}
            busy={busy === `chest:${b.periodKey}`}
            disabled={busy !== null}
            accessibilityHint="領取寶箱獎勵"
          />
        ) : null}
      </View>
      {sortMissions(b.missions).map((m) => {
        const route = missionRoute(m);
        const key = `mission:${b.periodKey}:${m.missionId}`;
        return (
          <View
            key={m.missionId}
            style={[styles.mission, m.claimable && styles.missionReady, m.claimed && styles.missionDone]}
          >
            <View style={styles.pay} accessible accessibilityLabel={`獎勵 ${rewardText(m.reward, names)}`}>
              <Loot kind="coins" value={m.reward.coins} stacked />
              <Loot kind="play_credit" value={m.reward.credits} stacked />
              <Loot kind="gems" value={m.reward.gems} stacked />
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
              <Text style={styles.mTitle} numberOfLines={2}>
                {m.title}
              </Text>
              <View style={styles.track} accessible accessibilityLabel={`${m.title} ${missionState(m)}`}>
                <View
                  style={[
                    styles.fill,
                    { width: `${Math.round(missionFraction(m) * 100)}%` },
                    m.completed && styles.fillDone,
                  ]}
                />
                <Text style={styles.count} allowFontScaling={false}>
                  {m.completed ? '完成' : missionState(m)}
                </Text>
              </View>
            </View>
            {m.claimable ? (
              <Button
                label="領取"
                compact
                style={styles.act}
                onPress={() => onMission(m)}
                busy={busy === key}
                disabled={busy !== null}
                accessibilityHint={`領取任務「${m.title}」的獎勵`}
              />
            ) : m.claimed ? (
              <View style={[styles.act, styles.stampBox]}>
                <GradeMark ok size={28} />
              </View>
            ) : current ? (
              <Button label="去玩" kind="secondary" compact style={styles.act} onPress={() => onPlay(route)} />
            ) : null}
          </View>
        );
      })}
      {b.gemsLinkedOnly && (b.chest.reward.gems ?? 0) > 0 ? (
        <Banner
          kind="info"
          text="寶箱裡的汪鑽要綁定帳號才能領，其他獎勵照常發放。"
          action={{ label: '綁定', onPress: onLink }}
        />
      ) : null}
    </View>
  );
}

function Loot({ kind, value, stacked }: { kind: 'coins' | 'gems' | 'play_credit'; value?: number; stacked?: boolean }) {
  if (!value) return null;
  return (
    <View style={stacked ? styles.lootStack : styles.lootOne}>
      <ResourceIcon kind={kind} size={stacked ? 32 : 30} />
      <Text style={stacked ? styles.lootSmall : styles.lootText}>{value.toLocaleString('zh-TW')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingRight: 8 },
  host: { width: 92, height: 92 },
  hello: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 25, lineHeight: 33 },
  reset: { color: '#C9D6EC', fontSize: 14, fontWeight: '700' },
  board: {
    borderRadius: 22,
    borderWidth: 2,
    backgroundColor: '#14294F',
    overflow: 'hidden',
    paddingBottom: 10,
    gap: 8,
  },
  stage: { padding: 14, gap: 10, overflow: 'hidden' },
  shade: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(9, 15, 29, 0.35)' },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  title: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 24, lineHeight: 32 },
  ends: {
    color: '#FFE9A3',
    backgroundColor: '#0D182BC4',
    fontWeight: '800',
    fontSize: 13,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    overflow: 'hidden',
  },
  prize: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  chestArt: { width: 124, height: 124 },
  glow: { position: 'absolute', width: 210, height: 210, left: -43, top: -43, opacity: 0.85 },
  inside: { flex: 1, gap: 6 },
  insideNote: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 17 },
  loot: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  lootOne: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingRight: 10,
    paddingLeft: 4,
    paddingVertical: 3,
    borderRadius: 18,
    backgroundColor: '#0D182BC4',
  },
  lootText: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 18, fontVariant: ['tabular-nums'] },
  lootStack: { alignItems: 'center' },
  lootSmall: {
    color: '#FFE27A',
    fontFamily: DISPLAY_FONT,
    fontSize: 14,
    lineHeight: 17,
    fontVariant: ['tabular-nums'],
  },
  lamps: { flexDirection: 'row', gap: 6 },
  lamp: { flex: 1, height: 10, borderRadius: 5, backgroundColor: '#0A1322' },
  lampOn: { backgroundColor: '#FFC93C' },
  mission: {
    marginHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 74,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: '#34507C',
    backgroundColor: '#1F3866',
  },
  missionReady: { borderColor: '#FFC93C', backgroundColor: '#4A3410' },
  missionDone: { opacity: 0.6 },
  pay: { width: 54, flexDirection: 'row', justifyContent: 'center', gap: 2 },
  mTitle: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 17, lineHeight: 23 },
  track: { height: 20, borderRadius: 10, backgroundColor: '#0A1322', overflow: 'hidden', justifyContent: 'center' },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 10, backgroundColor: '#3D78D8' },
  fillDone: { backgroundColor: '#2C9A5E' },
  count: { color: '#FFFFFF', fontWeight: '800', fontSize: 12, textAlign: 'center', fontVariant: ['tabular-nums'] },
  act: { alignSelf: 'center', minWidth: 76 },
  stampBox: { alignItems: 'center' },
});
