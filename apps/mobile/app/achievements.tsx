import { openPrize } from '../src/components/RewardChest';
/**
 * All achievements (NEW-PROF-06): categories, locked / in progress / unlocked, hidden ones masked by the server, and
 * the profile showcase. Only unlocked achievements can be picked; the server checks again (PUT /v1/me/showcase).
 */
import { Image } from 'expo-image';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { EmptyView, ErrorView, ProgressBar, SkeletonRows } from '../src/components/campus';
import { CutPanel, LeanChip, LeanTabs, LeanTag, SideScroll, type Tone } from '../src/components/block';
import { ResourceIcon } from '../src/components/icons';
import { Badge, Showcase } from '../src/components/PlayerRecord';
import { TransientNotice, Button, Screen } from '../src/components/ui';
import { ApiError, api, errorText, newKey, serverClock } from '../src/lib/api';
import {
  type AchievementStatusFilter,
  categorySummaries,
  claimConfirmed,
  listedAchievements,
  needsAchievementLink,
  sameOrder,
  showcaseItems,
  CATEGORY_LABEL,
  toggleShowcase,
} from '../src/lib/achievements.logic';
import { RANK_UP_BURST } from '../src/lib/brand-art';
import { nearCompletion, remainingText } from '../src/lib/experience';
import { useExperience } from '../src/lib/experience-query';
import { RARITY_LABEL, type AchievementView, type AwardsView } from '../src/lib/record.logic';
import { claimedText, claimRefusedText, rewardText, type RewardPaidView } from '../src/lib/rewards.logic';
import { announceGain } from '../src/state/feedback';
import { useDisplay } from '../src/state/display';
import { useSession } from '../src/state/session';
import { TitlePlate } from '../src/components/title-plate';
import { DISPLAY_FONT, font, makeThemedStyles, space } from '../src/theme';

const EMPTY_ACHIEVEMENTS: AchievementView[] = [];
const AWARDS_QUERY = ['me', 'achievements'] as const;

export default function AchievementsScreen() {
  const styles = useStyles();
  const qc = useQueryClient();
  const guest = useSession((s) => s.me?.isGuest ?? true);
  const userId = useSession((s) => s.me?.userId);
  const staleTime = useSession((s) => s.settings.lowDataMode) ? 120_000 : 30_000;
  const exp = useExperience();
  const awards = useQuery({
    queryKey: AWARDS_QUERY,
    staleTime,
    queryFn: ({ signal }) => api<AwardsView>('/v1/me/achievements', { signal }),
  });
  const [chosen, setFilter] = useState<AchievementStatusFilter | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [tier, setTier] = useState<Tier | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [claiming, setClaiming] = useState<string | null>(null);
  const claimInFlight = useRef(false);
  const names = useDisplay((x) => x.display.resources.displayNames);
  // one key per claim attempt, kept across retries of the same tap so a lost response cannot pay twice
  const keys = useRef(new Map<string, string>());
  const saved = awards.data?.showcase ?? [];
  const slots = awards.data?.showcaseSlots ?? 0;

  useEffect(() => {
    if (awards.data?.showcase) setPicked(awards.data.showcase);
  }, [awards.data?.showcase]);

  const list = awards.data?.achievements ?? EMPTY_ACHIEVEMENTS;
  // a new player has nothing unlocked: open on what there is to win
  const filter = chosen ?? (list.some((a) => a.state === 'UNLOCKED') ? 'unlocked' : 'locked');
  const categoryStats = useMemo(() => categorySummaries(list), [list]);
  const page = useMemo(
    () => listedAchievements(list, category, list.length, guest, filter, tier),
    [list, category, guest, filter, tier],
  );
  const near = useMemo(
    () => (filter === 'locked' ? nearCompletion(list, exp.achievements) : []),
    [filter, list, exp.achievements],
  );
  const shown = useMemo(() => showcaseItems(list, picked), [list, picked]);

  if (awards.isLoading)
    return (
      <Screen>
        <SkeletonRows rows={5} />
      </Screen>
    );
  if (!awards.data)
    return (
      <Screen>
        <ErrorView text={errorText(awards.error)} onRetry={() => void awards.refetch()} />
      </Screen>
    );
  const save = async () => {
    const ids = [...picked];
    setSaving(true);
    setMsg(null);
    try {
      const { showcase } = await api<{ showcase: string[] }>('/v1/me/showcase', {
        method: 'PUT',
        body: { awardIds: ids },
        replaySafe: true,
      });
      if (useSession.getState().me?.userId !== userId) return;
      await qc.cancelQueries({ queryKey: AWARDS_QUERY, exact: true });
      if (useSession.getState().me?.userId !== userId) return;
      qc.setQueryData<AwardsView>(AWARDS_QUERY, (view) => view && { ...view, showcase });
      void qc.invalidateQueries({ queryKey: ['me', 'achievements', 'profile'] });
      setMsg({ kind: 'success', text: '已更新展示的成就。' });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setSaving(false);
    }
  };

  const itemNames = awards.data.rewardItems;
  const needsLink = (a: AchievementView) => needsAchievementLink(a, guest);
  const claimable = list.filter((a) => a.claimable && !needsLink(a));

  const refreshAfterClaim = async (ids: string[], gear: boolean, credits: number) => {
    await qc.cancelQueries({ queryKey: AWARDS_QUERY, exact: true });
    if (useSession.getState().me?.userId !== userId) return;
    qc.setQueryData<AwardsView>(
      AWARDS_QUERY,
      (view) => view && claimConfirmed(view, ids, new Date(serverClock.now()).toISOString()),
    );
    void Promise.all([
      qc.invalidateQueries({ queryKey: ['me'], exact: true }),
      qc.invalidateQueries({ queryKey: AWARDS_QUERY, exact: true, refetchType: gear ? 'active' : 'none' }),
      qc.invalidateQueries({ queryKey: ['me', 'achievements', 'profile'], refetchType: 'none' }),
      ...(credits > 0 ? [qc.invalidateQueries({ queryKey: ['credits'] })] : []),
      ...(gear
        ? [qc.invalidateQueries({ queryKey: ['wardrobe'] }), qc.invalidateQueries({ queryKey: ['shop', 'catalog'] })]
        : []),
    ]);
  };

  const announce = (txId: string, p: RewardPaidView) => {
    if (!userId || p.alreadyClaimed || useSession.getState().me?.userId !== userId) return;
    if (p.coins > 0) announceGain({ txId: `${txId}:coins`, userId, kind: 'coins', amount: p.coins });
    if (p.gems > 0) announceGain({ txId: `${txId}:gems`, userId, kind: 'gems', amount: p.gems });
    if (p.credits > 0) announceGain({ txId: `${txId}:credits`, userId, kind: 'credits', amount: p.credits });
  };

  const claim = async (a: AchievementView) => {
    if (claimInFlight.current) return;
    claimInFlight.current = true;
    const key = keys.current.get(a.id) ?? newKey();
    keys.current.set(a.id, key);
    setClaiming(a.id);
    setMsg(null);
    const chest = openPrize();
    try {
      const r = await api<RewardPaidView>(`/v1/me/achievements/${encodeURIComponent(a.id)}/claim`, {
        method: 'POST',
        idempotencyKey: key,
      });
      if (useSession.getState().me?.userId !== userId) return chest.drop();
      announce(`achievement:${a.id}`, r);
      if (!r.alreadyClaimed) chest.show(claimedText(r, names, itemNames), r);
      else {
        chest.drop();
        setMsg({ kind: 'success', text: '已領取。' });
      }
      await refreshAfterClaim([a.id], r.items.granted.length > 0, r.credits);
    } catch (e) {
      chest.drop();
      if (e instanceof ApiError && e.code === 'INVALID_STATE')
        void qc.invalidateQueries({ queryKey: ['me', 'achievements'] });
      setMsg({
        kind: 'error',
        text:
          e instanceof ApiError && (e.details as { reason?: string } | null)?.reason === 'ITEM_UNAVAILABLE'
            ? '這份外觀尚無法發放，整份獎勵已保留，請稍後重試。'
            : claimRefusedText(e instanceof ApiError ? e.code : undefined, errorText(e)),
      });
    } finally {
      claimInFlight.current = false;
      setClaiming(null);
    }
  };

  const claimAll = async () => {
    if (claimInFlight.current) return;
    claimInFlight.current = true;
    const key = keys.current.get('*') ?? newKey();
    keys.current.set('*', key);
    setClaiming('*');
    setMsg(null);
    const chest = openPrize();
    try {
      const r = await api<{
        claimed: (RewardPaidView & { awardId: string })[];
        waiting: string[];
        unavailable?: string[];
      }>('/v1/me/achievements/claim-all', { method: 'POST', idempotencyKey: key });
      if (useSession.getState().me?.userId !== userId) return chest.drop();
      keys.current.delete('*'); // the next "全部領取" is a new request
      for (const c of r.claimed) announce(`achievement:${c.awardId}`, c);
      const paid = r.claimed.filter((c) => !c.alreadyClaimed);
      const total = paid.reduce<RewardPaidView>(
        (t, c) => ({
          coins: t.coins + c.coins,
          credits: t.credits + c.credits,
          gems: t.gems + c.gems,
          items: {
            granted: [...t.items.granted, ...c.items.granted],
            duplicates: [...t.items.duplicates, ...c.items.duplicates],
            skipped: [...t.items.skipped, ...c.items.skipped],
          },
          gemsWithheld: (t.gemsWithheld ?? 0) + (c.gemsWithheld ?? 0),
        }),
        { coins: 0, credits: 0, gems: 0, items: { granted: [], duplicates: [], skipped: [] } },
      );

      const retry = r.unavailable?.length ? `${r.unavailable.length} 份造型尚未開放，保留到下次領取。` : '';
      const waiting = retry + (r.waiting.length ? `有 ${r.waiting.length} 份含汪鑽的獎勵，綁定帳號後就能領。` : '');
      if (paid.length) chest.show([claimedText(total, names, itemNames), waiting].filter(Boolean).join('\n'), total);
      else chest.drop();
      if (!paid.length || waiting)
        setMsg({ kind: 'success', text: waiting || (r.claimed.length ? '這些獎勵已領取。' : '沒有可以領的獎勵。') });
      await refreshAfterClaim(
        r.claimed.map((c) => c.awardId),
        total.items.granted.length > 0,
        total.credits,
      );
    } catch (e) {
      chest.drop();
      if (e instanceof ApiError && e.code === 'INVALID_STATE')
        void qc.invalidateQueries({ queryKey: ['me', 'achievements'] });
      setMsg({
        kind: 'error',
        text:
          e instanceof ApiError && (e.details as { reason?: string } | null)?.reason === 'ITEM_UNAVAILABLE'
            ? '這份外觀尚無法發放，整份獎勵已保留，請稍後重試。'
            : claimRefusedText(e instanceof ApiError ? e.code : undefined, errorText(e)),
      });
    } finally {
      claimInFlight.current = false;
      setClaiming(null);
    }
  };

  const header = (
    <View style={styles.header}>
      {claimable.length > 0 && (
        <CutPanel gold style={styles.claimBar}>
          <Text style={styles.claimText}>{`有 ${claimable.length} 份獎勵可以領`}</Text>
          <Button
            label="全部領取"
            compact
            onPress={() => void claimAll()}
            busy={claiming === '*'}
            disabled={claiming !== null}
            accessibilityHint="一次領取所有已解鎖成就的獎勵"
          />
        </CutPanel>
      )}
      <LeanTabs
        label="成就解鎖狀態"
        options={[
          { value: 'unlocked' as const, label: `已解鎖 ${awards.data.unlockedCount}` },
          { value: 'locked' as const, label: `未解鎖 ${awards.data.total - awards.data.unlockedCount}` },
        ]}
        value={filter === 'unlocked' ? 'unlocked' : 'locked'}
        onChange={setFilter}
      />
      <SideScroll
        contentContainerStyle={{ paddingRight: 10 }}
        accessibilityRole="radiogroup"
        accessibilityLabel="成就等級"
      >
        {[null, ...TIERS].map((t) => (
          <LeanChip
            key={t ?? '*'}
            label={t ? RARITY_LABEL[t] : '全部等級'}
            selected={tier === t}
            onPress={() => setTier(t)}
          />
        ))}
      </SideScroll>
      <SideScroll contentContainerStyle={{ paddingRight: 10 }}>
        {[null, ...categoryStats.map((c) => c.category)].map((c) => (
          <LeanChip
            key={c ?? '*'}
            label={c ? (CATEGORY_LABEL[c] ?? c) : '全部類別'}
            selected={category === c}
            onPress={() => setCategory(c)}
          />
        ))}
      </SideScroll>
      {near.length > 0 && !tier && !category && (
        <View style={{ gap: space.sm }}>
          <Text style={styles.heading}>快完成了</Text>
          {near.map((a) => (
            <View key={a.id} style={styles.nearRow}>
              <NearBadge a={list.find((x) => x.id === a.id)} />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.nearTitle}>{a.title}</Text>
                <ProgressBar fraction={a.pct / 100} label={`${a.title} ${a.pct}%`} />
              </View>
              <Text style={styles.nearLeft}>{remainingText(a)}</Text>
            </View>
          ))}
        </View>
      )}
      {slots > 0 && filter === 'unlocked' && !tier && !category && (
        <View style={{ gap: space.sm }}>
          <View style={styles.headRow}>
            <Text style={styles.heading}>個人頁展示</Text>
            <Text style={styles.count}>{`${shown.length} / ${slots}`}</Text>
          </View>
          <Showcase items={shown} slots={slots} />
          {sameOrder(picked, saved) ? (
            shown.length ? null : (
              <Text style={styles.desc}>點成就上的「展示」就會放上來。</Text>
            )
          ) : (
            <Button
              label="儲存展示"
              compact
              onPress={() => void save()}
              busy={saving}
              disabled={saving}
              accessibilityHint="把目前選的成就設為個人頁展示"
            />
          )}
        </View>
      )}
    </View>
  );

  return (
    <Screen scroll={false} bleed>
      <FlatList
        data={page.items}
        keyExtractor={(a) => a.id}
        ListHeaderComponent={header}
        contentContainerStyle={styles.list}
        initialNumToRender={6}
        maxToRenderPerBatch={6}
        windowSize={5}
        ListEmptyComponent={
          <EmptyView text={filter === 'unlocked' ? '這裡還沒有解鎖的成就。' : '這裡的成就全部解鎖了！'} />
        }
        renderItem={({ item: a }) => {
          const look = TIER[a.rarity];
          const open = a.state === 'UNLOCKED';
          const on = picked.includes(a.id);
          const full = !on && picked.length >= slots;
          const secret = a.hidden && !open;
          return (
            <CutPanel tone={look.tone} gold={a.rarity === 'legendary'} style={styles.row}>
              <View style={styles.rowBadge}>
                {look.shine ? (
                  <Image
                    source={RANK_UP_BURST}
                    style={[styles.shine, { opacity: open ? look.shine : look.shine * 0.45 }]}
                    contentFit="contain"
                    accessible={false}
                  />
                ) : null}
                {/* a goal shows what it will look like; only a hidden one stays dark */}
                <View style={!open && !secret && { opacity: 0.8 }}>
                  <Badge a={secret ? a : { ...a, state: 'UNLOCKED' }} size={look.size} bare />
                </View>
              </View>
              <View style={{ flex: 1, gap: 3 }}>
                <View style={styles.titleRow}>
                  <Text style={styles.title}>{secret ? '隱藏成就' : a.title}</Text>
                  <LeanTag text={RARITY_LABEL[a.rarity]} tone={look.tag} size={14} />
                </View>
                <Text style={styles.desc}>{secret ? '達成後才會揭曉。' : a.description}</Text>
                {!secret && a.reward ? (
                  <View
                    style={styles.rewards}
                    accessible
                    accessibilityLabel={`獎勵：${rewardText(a.reward, names, itemNames)}${a.claimedAt ? '，已領取' : ''}`}
                  >
                    {a.reward.gems ? <Prize kind="gems" value={a.reward.gems} /> : null}
                    {a.reward.coins ? <Prize kind="coins" value={a.reward.coins} /> : null}
                    {a.reward.credits ? <Prize kind="play_credit" value={a.reward.credits} /> : null}
                    {(a.reward.items ?? []).map((id) =>
                      itemNames?.[id]?.type === 'title' ? (
                        <TitlePlate key={id} assetId={id} name={itemNames[id].name} height={20} />
                      ) : (
                        <LeanTag key={id} text={itemNames?.[id]?.name ?? '限定造型'} tone="cream" size={14} />
                      ),
                    )}
                    {a.claimedAt ? <Text style={styles.claimed}>已領取</Text> : null}
                  </View>
                ) : null}
                {open && a.reward && !a.claimedAt && !a.claimable ? (
                  <Text style={styles.desc}>
                    {awards.data?.achievementRewardsEnabled === false
                      ? '成就獎勵尚未開放，解鎖紀錄會保留。'
                      : '缺少解鎖時的獎勵紀錄，請聯絡客服。'}
                  </Text>
                ) : null}
                {a.claimable && needsLink(a) ? <Text style={styles.desc}>綁定帳號後即可領取含汪鑽的獎勵。</Text> : null}
                {a.progress && !open ? (
                  <View style={styles.progress}>
                    <View style={{ flex: 1 }}>
                      <ProgressBar
                        fraction={Math.min(1, a.progress.value / Math.max(1, a.progress.target))}
                        label={`${a.title} 進度`}
                      />
                    </View>
                    <Text style={styles.meta}>
                      {a.progress.value.toLocaleString('zh-TW')} / {a.progress.target.toLocaleString('zh-TW')}
                    </Text>
                  </View>
                ) : null}
                {open ? (
                  <View style={styles.keys}>
                    {a.claimable && !needsLink(a) ? (
                      <Button
                        label="領取"
                        compact
                        onPress={() => void claim(a)}
                        busy={claiming === a.id}
                        disabled={claiming !== null}
                        accessibilityHint={`領取「${a.title}」的獎勵`}
                      />
                    ) : (
                      <Text style={[styles.meta, { flex: 1 }]}>
                        {a.unlockedAt ? `${new Date(a.unlockedAt).toLocaleDateString('zh-TW')} 解鎖` : ''}
                      </Text>
                    )}
                    {slots > 0 ? (
                      <Button
                        label={on ? '展示中' : '展示'}
                        kind={on ? 'secondary' : 'quiet'}
                        compact
                        disabled={full || saving}
                        accessibilityHint={full ? '展示位已滿' : `在個人頁展示「${a.title}」`}
                        onPress={() => setPicked((p) => toggleShowcase(p, a.id, slots))}
                      />
                    ) : null}
                  </View>
                ) : null}
              </View>
            </CutPanel>
          );
        }}
      />
      <TransientNotice notice={msg} floating />
    </Screen>
  );
}

type Tier = AchievementView['rarity'];
const TIERS: readonly Tier[] = ['common', 'rare', 'epic', 'legendary'];
/** The harder the goal, the bigger and richer its plaque. */
const TIER: Record<Tier, { tone: Tone; tag: Tone; size: number; shine: number }> = {
  common: { tone: 'panel', tag: 'deep', size: 66, shine: 0 },
  rare: { tone: 'teal', tag: 'blue', size: 70, shine: 0 },
  epic: { tone: 'purple', tag: 'gold', size: 74, shine: 0.6 },
  legendary: { tone: 'orange', tag: 'gold', size: 80, shine: 1 },
};

function NearBadge({ a }: { a?: AchievementView }) {
  return a ? <Badge a={{ ...a, state: 'UNLOCKED' }} size={50} bare /> : null;
}

function Prize({ kind, value }: { kind: 'gems' | 'coins' | 'play_credit'; value: number }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
      <ResourceIcon kind={kind} size={24} />
      <Text style={{ color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 18, lineHeight: 24 }}>{value}</Text>
    </View>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    list: { gap: 12, paddingHorizontal: 14, paddingBottom: 26, width: '100%', maxWidth: 640, alignSelf: 'center' },
    header: { gap: space.md, paddingTop: space.sm },
    claimBar: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    claimText: { flex: 1, color: '#FFE27A', fontSize: 20, lineHeight: 28, fontFamily: DISPLAY_FONT },
    heading: { fontFamily: DISPLAY_FONT, fontSize: font.title, lineHeight: 32, color: palette.white },
    headRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
    count: { fontFamily: DISPLAY_FONT, fontSize: font.lead, color: '#FFE27A' },
    nearRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 54 },
    nearTitle: { color: palette.white, fontSize: font.lead, lineHeight: 26, fontFamily: DISPLAY_FONT },
    nearLeft: { color: '#FFE27A', fontSize: font.body, fontFamily: DISPLAY_FONT },
    row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    rowBadge: { width: 82, height: 86, alignItems: 'center', justifyContent: 'center' },
    shine: { position: 'absolute', width: 140, height: 140 },
    rewards: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10, rowGap: 4 },
    claimed: { color: '#A6F2C6', fontFamily: DISPLAY_FONT, fontSize: font.body },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
    title: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 21, lineHeight: 28 },
    desc: { color: '#F0F4FF', fontFamily: DISPLAY_FONT, fontSize: 15, lineHeight: 21 },
    progress: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    meta: { color: '#FFFFFF', fontSize: 15, lineHeight: 21, fontFamily: DISPLAY_FONT },
    keys: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: 4 },
  }),
);
