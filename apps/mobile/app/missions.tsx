import { useClaimGate } from '../src/lib/use-claim-gate';
import { refreshGrant } from '../src/lib/reward-refresh';
import { CutPanel, LeanBar } from '../src/components/block';
import { openPrize } from '../src/components/RewardChest';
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
import { useRewardCount, WaitingRewards } from '../src/components/home-rewards';
import { GradeMark, ResourceIcon } from '../src/components/icons';
import { Pop } from '../src/components/play-feedback';
import { Banner, TransientNotice, Button, Screen } from '../src/components/ui';
import { ApiError, api, errorText, newKey, serverClock } from '../src/lib/api';
import {
  leftoverTitle,
  luckText,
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
import { useLiveOps } from '../src/lib/liveops';
import { missionsQuery } from '../src/lib/missions-query';
import { claimedText, claimRefusedText, rewardText, type RewardPaidView } from '../src/lib/rewards.logic';
import { announceGain } from '../src/state/feedback';
import { useDisplay } from '../src/state/display';
import { useSession } from '../src/state/session';
import { DISPLAY_FONT } from '../src/theme';

const BOARD_CORGI = require('../assets/p0/daily-mission-board.webp') as number;

export default function MissionsScreen() {
  const qc = useQueryClient();
  const router = useRouter();
  const names = useDisplay((x) => x.display.resources.displayNames);
  const view = useQuery(missionsQuery);
  const rewards = useRewardCount(useLiveOps().data);
  const { busy, begin, finish } = useClaimGate<string | null>(null);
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

  const run = async (slot: string, path: string, periodKey: string) => {
    const key = keys.current.get(slot) ?? newKey();
    keys.current.set(slot, key);
    if (!begin(slot)) return;
    setMsg(null);
    const chest = openPrize();
    try {
      const r = await api<RewardPaidView & { times?: number }>(path, {
        method: 'POST',
        body: { periodKey },
        idempotencyKey: key,
      });
      const userId = useSession.getState().me?.userId;
      if (userId && !r.alreadyClaimed) {
        if (r.coins > 0) announceGain({ txId: `${slot}:coins`, userId, kind: 'coins', amount: r.coins });
        if (r.gems > 0) announceGain({ txId: `${slot}:gems`, userId, kind: 'gems', amount: r.gems });
        if (r.credits > 0) announceGain({ txId: `${slot}:credits`, userId, kind: 'credits', amount: r.credits });
      }
      keys.current.delete(slot);
      const times = r.times ?? 1;
      if (!r.alreadyClaimed) chest.show(claimedText(r, names), r, times > 1 ? '手氣爆發！' : undefined, { times });
      else {
        chest.drop();
        setMsg({ kind: 'success', text: '已領取。' });
      }
      await refreshGrant(qc, 'missions', !!r.items?.granted.length);
    } catch (e) {
      chest.drop();
      if (
        e instanceof ApiError &&
        ['INVALID_STATE', 'GUEST_NOT_ALLOWED', 'VALIDATION_FAILED', 'FEATURE_UNAVAILABLE'].includes(e.code)
      ) {
        keys.current.delete(slot);
        void qc.invalidateQueries({ queryKey: ['missions'] });
      }
      setMsg({ kind: 'error', text: claimRefusedText(e instanceof ApiError ? e.code : undefined, errorText(e)) });
    } finally {
      finish();
    }
  };

  const claimMission = (b: BoardView, m: MissionView) =>
    run(`mission:${b.periodKey}:${m.missionId}`, `/v1/me/missions/${m.missionId}/claim`, b.periodKey);
  const claimChest = (b: BoardView) => run(`chest:${b.periodKey}`, '/v1/me/missions/chest/claim', b.periodKey);

  const boardCard = (b: BoardView) => (
    <Board
      key={b.periodKey}
      board={b}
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
            {rewards > 0 ? `${rewards} 份獎勵等你領` : '做任務，開寶箱'}
          </Text>
          <Text style={styles.reset}>每天 0 點換新，週任務週一換新</Text>
        </View>
      </View>
      <TransientNotice notice={msg} />
      <WaitingRewards onMessage={setMsg} />
      {v.previous.map((b) => (
        <Leftovers
          key={b.periodKey}
          board={b}
          now={now}
          busy={busy}
          onMission={(m) => void claimMission(b, m)}
          onChest={() => void claimChest(b)}
        />
      ))}
      {v.daily ? boardCard(v.daily) : <EmptyView text="今天的任務還在準備中。" />}
      {v.weekly ? boardCard(v.weekly) : null}
    </Screen>
  );
}

/** What the last period still owes: only the keys that pay, on one small sheet, until the next change of day or week. */
function Leftovers({
  board: b,
  now,
  busy,
  onMission,
  onChest,
}: {
  board: BoardView;
  now: number;
  busy: string | null;
  onMission(m: MissionView): void;
  onChest(): void;
}) {
  const rows = [
    ...(b.chest.claimable
      ? [{ key: `chest:${b.periodKey}`, title: '寶箱', reward: b.chest.reward, press: onChest, label: '開寶箱' }]
      : []),
    ...b.missions
      .filter((m) => m.claimable)
      .map((m) => ({
        key: `mission:${b.periodKey}:${m.missionId}`,
        title: m.title,
        reward: m.reward,
        press: () => onMission(m),
        label: '領取',
      })),
  ];
  return (
    <CutPanel tone="green" cut={18} style={{ gap: 4 }}>
      <View style={styles.head}>
        <Text style={styles.oldTitle} accessibilityRole="header">
          {leftoverTitle(b)}
        </Text>
        <Text style={styles.ends}>{endsInText(b.endsAt, now)}</Text>
      </View>
      {rows.map((r) => (
        <View key={r.key} style={styles.old}>
          <View style={styles.pay}>
            <Loot kind="coins" value={r.reward.coins} stacked />
            <Loot kind="play_credit" value={r.reward.credits} stacked />
            {r.reward.coins ? null : <Loot kind="gems" value={r.reward.gems} stacked />}
          </View>
          <Text style={[styles.mTitle, { flex: 1 }]} numberOfLines={2}>
            {r.title}
          </Text>
          <Button
            label={r.label}
            compact
            style={styles.act}
            onPress={r.press}
            busy={busy === r.key}
            disabled={busy !== null}
            accessibilityHint={`領取「${r.title}」的獎勵`}
          />
        </View>
      ))}
    </CutPanel>
  );
}

/**
 * One period as a lit stage: the chest stands on it, three lamps lead to it, and what is inside lies next to it. Under
 * the stage each mission is a key: play it, or press to collect.
 */
function Board({
  board: b,
  now,
  busy,
  onMission,
  onChest,
  onPlay,
  onLink,
}: {
  board: BoardView;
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
  const left = Math.max(0, b.chest.needs - done);
  const luck = luckText(b.chest.luck);
  const reward = b.chest.reward;
  return (
    <View style={{ gap: 10 }}>
      <CutPanel gold cut={22} tone={weekly ? 'purple' : 'panel'} style={styles.stage}>
        <View style={styles.head}>
          <Text style={styles.title} accessibilityRole="header">
            {weekly ? '本週任務' : '今日任務'}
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
            {luck && !b.chest.claimed ? <Text style={styles.luck}>{luck}</Text> : null}
          </View>
        </View>
        <LeanBar
          fraction={Math.min(1, done / Math.max(1, b.chest.needs))}
          steps={b.chest.needs}
          height={14}
          label={`寶箱進度 ${Math.min(done, b.chest.needs)} / ${b.chest.needs}`}
        />
        {b.chest.claimable ? (
          <Button
            label="開寶箱"
            onPress={onChest}
            busy={busy === `chest:${b.periodKey}`}
            disabled={busy !== null}
            accessibilityHint="領取寶箱獎勵"
          />
        ) : null}
      </CutPanel>
      {sortMissions(b.missions).map((m) => {
        const route = missionRoute(m);
        const key = `mission:${b.periodKey}:${m.missionId}`;
        return (
          <CutPanel
            key={m.missionId}
            cut={14}
            lip={5}
            tone={m.claimable ? 'green' : m.claimed ? 'deep' : 'panel'}
            style={[styles.mission, m.claimed && { opacity: 0.7 }]}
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
              <View style={styles.progress}>
                <LeanBar
                  fraction={missionFraction(m)}
                  tone={m.completed ? 'gold' : 'blue'}
                  label={`${m.title} ${missionState(m)}`}
                  style={{ flex: 1 }}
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
            ) : (
              <Button label="去玩" kind="secondary" compact style={styles.act} onPress={() => onPlay(route)} />
            )}
          </CutPanel>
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
  reset: { color: '#D5E0FF', fontSize: 14, fontFamily: DISPLAY_FONT },
  stage: { gap: 10 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  title: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 24, lineHeight: 32 },
  ends: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 16 },
  prize: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  chestArt: { width: 124, height: 124 },
  glow: { position: 'absolute', width: 210, height: 210, left: -43, top: -43, opacity: 0.85 },
  inside: { flex: 1, gap: 6 },
  insideNote: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 17 },
  luck: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 14, lineHeight: 20 },
  old: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 58 },
  oldTitle: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 20, lineHeight: 28 },
  loot: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  lootOne: { flexDirection: 'row', alignItems: 'center', gap: 4, marginRight: 8 },
  lootText: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 22, fontVariant: ['tabular-nums'] },
  lootStack: { alignItems: 'center' },
  lootSmall: {
    color: '#FFE27A',
    fontFamily: DISPLAY_FONT,
    fontSize: 14,
    lineHeight: 17,
    fontVariant: ['tabular-nums'],
  },
  mission: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 78, paddingVertical: 9 },
  pay: { width: 54, flexDirection: 'row', justifyContent: 'center', gap: 2 },
  mTitle: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 19, lineHeight: 26 },
  progress: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  count: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 15, fontVariant: ['tabular-nums'] },
  act: { alignSelf: 'center', minWidth: 76 },
  stampBox: { alignItems: 'center' },
});
