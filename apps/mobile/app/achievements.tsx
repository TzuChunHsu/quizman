import { showPrize } from '../src/components/RewardChest';
/**
 * All achievements (NEW-PROF-06): categories, locked / in progress / unlocked, hidden ones masked by the server, and
 * the profile showcase. Only unlocked achievements can be picked; the server checks again (PUT /v1/me/showcase).
 */
import { Image } from 'expo-image';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { EmptyView, ErrorView, ProgressBar, SkeletonRows } from '../src/components/campus';
import { Segmented, Sheet } from '../src/components/game';
import { Icon, ResourceIcon } from '../src/components/icons';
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
  STATE_LABEL,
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
import { DISPLAY_FONT, font, lip, usePalette, makeThemedStyles, radius, space } from '../src/theme';

const PAGE_SIZE = 24;
const EMPTY_ACHIEVEMENTS: AchievementView[] = [];
const AWARDS_QUERY = ['me', 'achievements'] as const;

export default function AchievementsScreen() {
  const palette = usePalette();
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
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [chosen, setFilter] = useState<AchievementStatusFilter | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [choosing, choose] = useState(false);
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
    () => listedAchievements(list, category, limit, guest, filter),
    [list, category, limit, guest, filter],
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
  const filters = [
    { category: null, label: '全部', unlocked: awards.data.unlockedCount, total: awards.data.total },
    ...categoryStats,
  ];
  const selected = filters.find((c) => c.category === category) ?? filters[0]!;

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

  const refreshAfterClaim = async (ids: string[], gear: boolean) => {
    await qc.cancelQueries({ queryKey: AWARDS_QUERY, exact: true });
    if (useSession.getState().me?.userId !== userId) return;
    qc.setQueryData<AwardsView>(
      AWARDS_QUERY,
      (view) => view && claimConfirmed(view, ids, new Date(serverClock.now()).toISOString()),
    );
    void Promise.all([
      qc.invalidateQueries({ queryKey: ['me'], exact: true }),
      qc.invalidateQueries({ queryKey: AWARDS_QUERY, exact: true }),
      qc.invalidateQueries({ queryKey: ['credits'] }),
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
    try {
      const r = await api<RewardPaidView>(`/v1/me/achievements/${encodeURIComponent(a.id)}/claim`, {
        method: 'POST',
        idempotencyKey: key,
      });
      if (useSession.getState().me?.userId !== userId) return;
      announce(`achievement:${a.id}`, r);
      if (!r.alreadyClaimed) showPrize(claimedText(r, names, itemNames), r);
      else setMsg({ kind: 'success', text: '已領取。' });
      await refreshAfterClaim([a.id], r.items.granted.length > 0);
    } catch (e) {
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
    try {
      const r = await api<{
        claimed: (RewardPaidView & { awardId: string })[];
        waiting: string[];
        unavailable?: string[];
      }>('/v1/me/achievements/claim-all', { method: 'POST', idempotencyKey: key });
      if (useSession.getState().me?.userId !== userId) return;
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
      if (paid.length) showPrize([claimedText(total, names, itemNames), waiting].filter(Boolean).join('\n'), total);
      if (!paid.length || waiting)
        setMsg({ kind: 'success', text: waiting || (r.claimed.length ? '這些獎勵已領取。' : '沒有可以領的獎勵。') });
      await refreshAfterClaim(
        r.claimed.map((c) => c.awardId),
        total.items.granted.length > 0,
      );
    } catch (e) {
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

  return (
    <Screen>
      <TransientNotice notice={msg} />
      {claimable.length > 0 && (
        <View style={styles.claimBar}>
          <Text style={styles.claimBarText}>{`有 ${claimable.length} 份成就獎勵可以領`}</Text>
          <Button
            label="全部領取"
            compact
            onPress={() => void claimAll()}
            busy={claiming === '*'}
            disabled={claiming !== null}
            accessibilityHint="一次領取所有已解鎖成就的獎勵"
          />
        </View>
      )}
      <Segmented
        label="成就解鎖狀態"
        options={
          [
            { value: 'unlocked', label: '已解鎖' },
            { value: 'locked', label: '未解鎖' },
          ] as const
        }
        value={filter}
        onChange={(value) => {
          setFilter(value);
          setLimit(PAGE_SIZE);
        }}
      />
      {near.length > 0 && (
        <View style={styles.near}>
          <Text style={styles.shelfTitle}>快完成了</Text>
          {near.map((a) => (
            <View key={a.id} style={styles.nearRow}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.nearTitle}>{a.title}</Text>
                <ProgressBar fraction={a.pct / 100} label={`${a.title} ${a.pct}%`} />
              </View>
              <Text style={styles.nearLeft}>{remainingText(a)}</Text>
            </View>
          ))}
        </View>
      )}
      {slots > 0 && filter === 'unlocked' && (
        <View style={styles.shelf}>
          <View style={styles.shelfHead}>
            <Text style={styles.shelfTitle}>個人頁展示</Text>
            <Text style={styles.shelfCount}>{`${shown.length} / ${slots}`}</Text>
          </View>
          <Showcase items={shown} slots={slots} />
          <Text style={styles.shelfNote}>點下面已解鎖成就的「展示」，會照你點的順序出現在個人頁。</Text>
          <Button
            label="儲存展示"
            kind="secondary"
            compact
            onPress={() => void save()}
            busy={saving}
            disabled={sameOrder(picked, saved) || saving}
            accessibilityHint="把目前選的成就設為個人頁展示"
          />
        </View>
      )}

      <Button
        kind="secondary"
        label={selected.label + '　' + selected.unlocked + ' / ' + selected.total}
        onPress={() => choose(true)}
      />
      <Sheet title="成就分類" visible={choosing} onClose={() => choose(false)}>
        {filters.map((c) => (
          <Button
            key={c.category ?? 'all'}
            kind={c.category === category ? 'primary' : 'quiet'}
            label={c.label + '　' + c.unlocked + ' / ' + c.total}
            onPress={() => {
              setCategory(c.category);
              setLimit(PAGE_SIZE);
              choose(false);
            }}
          />
        ))}
      </Sheet>

      {page.total === 0 ? (
        <EmptyView text={filter === 'unlocked' ? '這個分類還沒有解鎖的成就。' : '這個分類沒有未解鎖的成就。'} />
      ) : (
        <View style={styles.list}>
          {page.items.map((a) => {
            const tier = TIER[a.rarity];
            const open = a.state === 'UNLOCKED';
            const on = picked.includes(a.id);
            const full = !on && picked.length >= slots;
            const hiddenLocked = a.hidden && a.state !== 'UNLOCKED';
            return (
              <View key={a.id} style={[styles.row, { backgroundColor: tier.back, borderColor: tier.edge }]}>
                <View style={styles.rowBadge}>
                  {tier.shine ? (
                    <Image
                      source={RANK_UP_BURST}
                      style={[styles.shine, { opacity: open ? tier.shine : tier.shine * 0.45 }]}
                      contentFit="contain"
                      accessible={false}
                    />
                  ) : null}
                  {/* a goal shows what it will look like; only a hidden one stays dark */}
                  <View style={!open && !hiddenLocked && { opacity: 0.62 }}>
                    <Badge a={hiddenLocked ? a : { ...a, state: 'UNLOCKED' }} size={tier.size} bare />
                  </View>
                </View>
                <View style={{ flex: 1, gap: 3 }}>
                  <View style={styles.titleRow}>
                    <Text style={styles.title}>{hiddenLocked ? '隱藏成就' : a.title}</Text>
                    <Text style={[styles.tier, { backgroundColor: tier.edge, color: tier.ink }]}>
                      {RARITY_LABEL[a.rarity]}
                    </Text>
                  </View>
                  <Text style={styles.desc}>{hiddenLocked ? '達成後才會揭曉。' : a.description}</Text>
                  {!hiddenLocked && a.reward ? (
                    <View
                      style={styles.rewards}
                      accessible
                      accessibilityLabel={`獎勵：${rewardText(a.reward, names, itemNames)}${a.claimedAt ? '，已領取' : ''}`}
                    >
                      {a.reward.gems ? <Prize kind="gems" value={a.reward.gems} /> : null}
                      {a.reward.coins ? <Prize kind="coins" value={a.reward.coins} /> : null}
                      {a.reward.credits ? <Prize kind="play_credit" value={a.reward.credits} /> : null}
                      {(a.reward.items ?? []).map((id) => (
                        <Text key={id} style={styles.gift} numberOfLines={1}>
                          {itemNames?.[id]?.name ?? '限定造型'}
                        </Text>
                      ))}
                      {a.claimedAt ? <Text style={styles.claimed}>已領取</Text> : null}
                    </View>
                  ) : null}
                  {a.state === 'UNLOCKED' && a.reward && !a.claimedAt && !a.claimable ? (
                    <Text style={styles.desc}>
                      {awards.data?.achievementRewardsEnabled === false
                        ? '成就獎勵尚未開放，解鎖紀錄會保留。'
                        : '缺少解鎖時的獎勵紀錄，請聯絡客服。'}
                    </Text>
                  ) : null}
                  {a.state === 'UNLOCKED' && !a.reward && <Text style={styles.desc}>紀念徽章 · 已收藏</Text>}
                  {a.claimable && needsLink(a) ? (
                    <Text style={styles.desc}>綁定帳號後即可領取含汪鑽的獎勵。</Text>
                  ) : a.claimable ? (
                    <View style={{ alignSelf: 'flex-start', marginTop: 2 }}>
                      <Button
                        label="領取"
                        compact
                        onPress={() => void claim(a)}
                        busy={claiming === a.id}
                        disabled={claiming !== null}
                        accessibilityHint={`領取「${a.title}」的獎勵`}
                      />
                    </View>
                  ) : null}
                  {a.progress && a.state !== 'UNLOCKED' ? (
                    <>
                      <ProgressBar
                        fraction={Math.min(1, a.progress.value / Math.max(1, a.progress.target))}
                        label={`${a.title} 進度`}
                      />
                      <Text style={styles.meta}>
                        {STATE_LABEL[a.state]}・{a.progress.value.toLocaleString('zh-TW')} /{' '}
                        {a.progress.target.toLocaleString('zh-TW')}
                      </Text>
                    </>
                  ) : (
                    <Text style={styles.meta}>
                      {STATE_LABEL[a.state]}
                      {a.unlockedAt ? `・${new Date(a.unlockedAt).toLocaleDateString('zh-TW')} 解鎖` : ''}
                    </Text>
                  )}
                </View>
                {a.state === 'UNLOCKED' && slots > 0 ? (
                  <Pressable
                    onPress={() => setPicked((p) => toggleShowcase(p, a.id, slots))}
                    disabled={full || saving}
                    accessibilityRole="switch"
                    accessibilityState={{ checked: on, disabled: full || saving }}
                    accessibilityLabel={`${on ? '取消展示' : full ? '展示位已滿' : '展示'} ${a.title}`}
                    style={[styles.pin, on && styles.pinOn, full && { opacity: 0.4 }]}
                  >
                    <Icon name="pin" size={18} color={on ? palette.white : palette.navy} />
                    <Text style={[styles.pinText, on && { color: palette.white }]}>{on ? '展示中' : '展示'}</Text>
                  </Pressable>
                ) : null}
              </View>
            );
          })}
        </View>
      )}
      {page.items.length < page.total && (
        <Button
          label={`顯示更多（${page.items.length} / ${page.total}）`}
          kind="secondary"
          onPress={() => setLimit((n) => n + PAGE_SIZE)}
        />
      )}
    </Screen>
  );
}

/** The harder the goal, the bigger and richer its plaque. */
const TIER: Record<
  AchievementView['rarity'],
  { back: string; edge: string; ink: string; size: number; shine: number }
> = {
  common: { back: '#33291F', edge: '#C08A52', ink: '#2A1704', size: 66, shine: 0 },
  rare: { back: '#16345F', edge: '#74B4FF', ink: '#0B2247', size: 72, shine: 0 },
  epic: { back: '#3B1F66', edge: '#CE9BFF', ink: '#2A0F52', size: 78, shine: 0.7 },
  legendary: { back: '#5E3A08', edge: '#FFD04A', ink: '#432600', size: 84, shine: 1 },
};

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
    near: {
      gap: space.sm,
      padding: space.md,
      borderRadius: radius.tile,
      backgroundColor: palette.plaster,
      borderWidth: 1,
      borderColor: palette.line,
    },
    nearRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    nearTitle: { color: palette.ink, fontSize: font.body, fontWeight: '700' },
    nearLeft: { color: palette.inkSoft, fontSize: font.caption, fontWeight: '600' },
    shelf: {
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.sm,
      padding: space.md,
      gap: space.sm,
    },
    shelfHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
    shelfTitle: { fontFamily: DISPLAY_FONT, fontSize: font.lead, color: palette.navy },
    shelfCount: { fontFamily: DISPLAY_FONT, fontSize: font.body, color: palette.navy },
    shelfNote: { color: palette.navy, fontSize: font.small },

    list: { gap: 10 },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      padding: 12,
      borderRadius: 20,
      borderWidth: 2.5,
      overflow: 'hidden',
    },
    rowBadge: { width: 84, height: 84, alignItems: 'center', justifyContent: 'center' },
    shine: { position: 'absolute', width: 150, height: 150 },
    tier: {
      fontFamily: DISPLAY_FONT,
      fontSize: 13,
      lineHeight: 20,
      paddingHorizontal: 9,
      borderRadius: 10,
      overflow: 'hidden',
    },
    rewards: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10, rowGap: 4 },
    gift: {
      color: '#4A2300',
      backgroundColor: '#FFD98A',
      fontFamily: DISPLAY_FONT,
      fontSize: 13,
      lineHeight: 21,
      paddingHorizontal: 8,
      borderRadius: 9,
      overflow: 'hidden',
    },
    claimed: { color: '#A9E5BF', fontWeight: '800', fontSize: font.small },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs, flexWrap: 'wrap' },
    title: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 19, lineHeight: 26 },
    desc: { color: '#E8EEF8', fontSize: font.small, lineHeight: font.small * 1.5 },
    meta: { color: '#C9D4E6', fontSize: font.caption, fontWeight: '700' },
    claimBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: space.md,
      padding: space.md,
      borderRadius: radius.tile,
      backgroundColor: palette.plaster,
      borderWidth: 1.5,
      borderColor: palette.navy,
    },
    claimBarText: { flex: 1, color: palette.ink, fontSize: font.body, fontWeight: '800' },
    pin: {
      minWidth: 56,
      minHeight: 48,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: radius.md,
      borderWidth: 1.5,
      borderColor: palette.navy,
      gap: 2,
      paddingHorizontal: space.xs,
    },
    pinOn: { backgroundColor: palette.navyFill },
    pinText: { color: palette.navy, fontSize: font.caption, fontWeight: '800' },
  }),
);
