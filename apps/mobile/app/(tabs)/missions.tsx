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
import { EmptyView, ErrorView, ProgressBar, SkeletonRows } from '../../src/components/campus';
import { Tag } from '../../src/components/game';
import { Banner, Button, Screen } from '../../src/components/ui';
import { ApiError, api, errorText, newKey, serverClock } from '../../src/lib/api';
import {
  boardTitle,
  completedCount,
  endsInText,
  missionFraction,
  missionState,
  sortMissions,
  type BoardView,
  type MissionView,
} from '../../src/lib/missions.logic';
import { CHEST_ART, chestState } from '../../src/lib/brand-art';
import { missionsQuery } from '../../src/lib/missions-query';
import { claimedText, claimRefusedText, rewardText, type RewardPaidView } from '../../src/lib/rewards.logic';
import { announceGain } from '../../src/state/feedback';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import { DISPLAY_FONT, font, lip, makeThemedStyles, radius, space, usePalette } from '../../src/theme';

export default function MissionsScreen() {
  const styles = useStyles();
  const palette = usePalette();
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

  // the board refetches right away; the wallet and wardrobe refresh behind it, so the button never waits on them
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['missions'] });
    void qc.invalidateQueries({ queryKey: ['me'], exact: true });
    void qc.invalidateQueries({ queryKey: ['credits'] });
    void qc.invalidateQueries({ queryKey: ['wardrobe'] });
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
      setMsg({ kind: 'success', text: claimedText(r, names) });
      refresh();
    } catch (e) {
      // a server answer ends this attempt; only a lost answer keeps the key for a safe retry
      if (e instanceof ApiError && e.code !== 'NETWORK') {
        keys.current.delete(slot);
        void qc.invalidateQueries({ queryKey: ['missions'] });
      }
      setMsg({ kind: 'error', text: claimRefusedText(e instanceof ApiError ? e.code : undefined, errorText(e)) });
    } finally {
      setBusy(null);
    }
  };

  const claimMission = (b: BoardView, m: MissionView) =>
    run(`mission:${b.periodKey}:${m.missionId}`, `/v1/me/missions/${m.missionId}/claim`, b.periodKey);
  const claimChest = (b: BoardView) => run(`chest:${b.periodKey}`, '/v1/me/missions/chest/claim', b.periodKey);

  const boardCard = (b: BoardView, current: boolean) => {
    const done = completedCount(b);
    const chestWords = rewardText(b.chest.reward, names);
    return (
      <View key={b.periodKey} style={styles.card}>
        <View style={styles.head}>
          <Text style={styles.title} accessibilityRole="header">
            {boardTitle(b, current)}
          </Text>
          <Text style={styles.ends}>{endsInText(b.endsAt, now)}</Text>
        </View>
        {sortMissions(b.missions).map((m, i) => (
          <View key={m.missionId} style={[styles.row, i > 0 && styles.rule]}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={[styles.mTitle, m.claimed && { color: palette.inkSoft }]}>{m.title}</Text>
              {m.description ? <Text style={styles.desc}>{m.description}</Text> : null}
              <ProgressBar fraction={missionFraction(m)} label={`${m.title} 進度`} />
              <Text style={styles.meta}>
                {missionState(m)}
                {rewardText(m.reward, names) ? `・獎勵 ${rewardText(m.reward, names)}` : ''}
              </Text>
            </View>
            {m.claimable ? (
              <Button
                label="領取"
                compact
                onPress={() => void claimMission(b, m)}
                busy={busy === `mission:${b.periodKey}:${m.missionId}`}
                disabled={busy !== null}
                accessibilityHint={`領取任務「${m.title}」的獎勵`}
              />
            ) : m.claimed ? (
              <Tag text="已領取" tone="navy" />
            ) : null}
          </View>
        ))}
        <View style={[styles.chest, b.chest.claimable && styles.chestReady]}>
          <Image
            source={CHEST_ART[isWeeklyBoard(b) ? 'weekly' : 'daily'][chestState(b.chest)]}
            style={styles.chestArt}
            contentFit="contain"
            accessible={false}
          />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.chestTitle}>{isWeeklyBoard(b) ? '每週寶箱' : '每日寶箱'}</Text>
            <Text style={styles.meta}>
              {b.chest.claimed
                ? '已領取'
                : b.chest.unlocked
                  ? '三個任務都完成了，可以開寶箱'
                  : `完成全部任務就能開（${done}/${b.missions.length}）`}
            </Text>
            {chestWords ? (
              <Text style={styles.meta}>{`內容：${chestWords}${b.chest.designatedItem ? '、本週指定造型' : ''}`}</Text>
            ) : null}
          </View>
          {b.chest.claimable ? (
            <Button
              label="開寶箱"
              compact
              onPress={() => void claimChest(b)}
              busy={busy === `chest:${b.periodKey}`}
              disabled={busy !== null}
              accessibilityHint="領取寶箱獎勵"
            />
          ) : null}
        </View>
        {b.gemsLinkedOnly && (b.chest.reward.gems ?? 0) > 0 ? (
          <Banner
            kind="info"
            text="寶箱裡的汪鑽要綁定帳號才能領，其他獎勵照常發放。"
            action={{ label: '綁定', onPress: () => router.push('/settings') }}
          />
        ) : null}
      </View>
    );
  };

  return (
    <Screen>
      {msg && <Banner kind={msg.kind} text={msg.text} />}
      {v.previous.map((b) => boardCard(b, false))}
      {v.daily ? boardCard(v.daily, true) : <EmptyView text="今天的任務還在準備中。" />}
      {v.weekly ? boardCard(v.weekly, true) : null}
      <Text style={styles.note}>任務每天台灣時間 00:00 換新，每週一 00:00 換新週任務。進度由伺服器計算。</Text>
    </Screen>
  );
}

const isWeeklyBoard = (b: BoardView) => b.periodKey.startsWith('W:');

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    card: {
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.sm,
      padding: space.md,
      gap: space.sm,
    },
    head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: space.sm },
    title: { fontFamily: DISPLAY_FONT, fontSize: font.lead, color: palette.ink },
    ends: { color: palette.inkSoft, fontSize: font.caption, fontWeight: '700' },
    row: { flexDirection: 'row', gap: space.md, paddingVertical: space.sm, alignItems: 'center' },
    rule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line },
    mTitle: { color: palette.ink, fontSize: font.body, fontWeight: '800' },
    desc: { color: palette.ink, fontSize: font.small },
    meta: { color: palette.inkSoft, fontSize: font.caption, fontWeight: '700' },
    chest: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      padding: space.sm,
      borderRadius: radius.md,
      backgroundColor: palette.wainscot,
      borderWidth: 1,
      borderColor: palette.wainscotDeep,
    },
    chestReady: { borderColor: palette.navy, borderWidth: 2 },
    chestTitle: { color: palette.ink, fontSize: font.body, fontWeight: '800' },
    chestArt: { width: 64, height: 64 },
    note: { color: palette.inkSoft, fontSize: font.small, textAlign: 'center' },
  }),
);
