/**
 * All achievements (NEW-PROF-06): categories, locked / in progress / unlocked, hidden ones masked by the server, and
 * the profile showcase. Only unlocked achievements can be picked; the server checks again (PUT /v1/me/showcase).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Image } from 'expo-image';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { EmptyView, ErrorView, ProgressBar, SkeletonRows } from '../../src/components/campus';
import { Tag } from '../../src/components/game';
import { Icon } from '../../src/components/icons';
import { Badge } from '../../src/components/PlayerRecord';
import { Banner, Button, Screen } from '../../src/components/ui';
import { ApiError, api, errorText, newKey } from '../../src/lib/api';
import {
  categorySummaries,
  inCategory,
  sameOrder,
  showcaseItems,
  STATE_LABEL,
  toggleShowcase,
} from '../../src/lib/achievements.logic';
import { nearCompletion, remainingText } from '../../src/lib/experience';
import { useExperience } from '../../src/lib/experience-query';
import { RARITY_LABEL, sortAchievements, type AchievementView, type AwardsView } from '../../src/lib/record.logic';
import { claimedText, claimRefusedText, rewardText, type RewardPaidView } from '../../src/lib/rewards.logic';
import { announceGain } from '../../src/state/feedback';
import { ACHIEVEMENT_BADGE } from '../../src/lib/brand-art';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import { DISPLAY_FONT, font, usePalette, makeThemedStyles, radius, space } from '../../src/theme';

export default function AchievementsScreen() {
  const palette = usePalette();
  const styles = useStyles();
  const qc = useQueryClient();
  const guest = useSession((s) => s.me?.isGuest ?? true);
  const exp = useExperience();
  const awards = useQuery({ queryKey: ['me', 'achievements'], queryFn: () => api<AwardsView>('/v1/me/achievements') });
  const [category, setCategory] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [claiming, setClaiming] = useState<string | null>(null);
  const names = useDisplay((x) => x.display.resources.displayNames);
  // one key per claim attempt, kept across retries of the same tap so a lost response cannot pay twice
  const keys = useRef(new Map<string, string>());
  const saved = awards.data?.showcase ?? [];
  const slots = awards.data?.showcaseSlots ?? 0;

  useEffect(() => {
    if (awards.data?.showcase) setPicked(awards.data.showcase);
  }, [awards.data?.showcase]);

  if (awards.isLoading)
    return (
      <Screen>
        <SkeletonRows rows={5} />
      </Screen>
    );
  if (awards.error || !awards.data)
    return (
      <Screen>
        <ErrorView text={errorText(awards.error)} onRetry={() => void awards.refetch()} />
      </Screen>
    );
  const list = awards.data.achievements;
  const filters = [
    { category: null, label: '全部', unlocked: awards.data.unlockedCount, total: awards.data.total },
    ...categorySummaries(list),
  ];
  const near = nearCompletion(list, exp.achievements);
  const shown = showcaseItems(list, picked);

  const save = async () => {
    setSaving(true);
    setMsg(null);
    try {
      await api('/v1/me/showcase', { method: 'PUT', body: { awardIds: picked }, replaySafe: true });
      await qc.invalidateQueries({ queryKey: ['me', 'achievements'] });
      setMsg({ kind: 'success', text: '已更新展示的成就。' });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setSaving(false);
    }
  };

  const itemNames = awards.data.rewardItems;
  const needsLink = (a: AchievementView) => guest && (a.reward?.gems ?? 0) > 0;
  const claimable = list.filter((a) => a.claimable && !needsLink(a));

  // the list updates at once; the wallet and other pages refresh behind it, so the button never waits on them
  const markClaimed = (ids: readonly string[]) =>
    qc.setQueryData<AwardsView>(['me', 'achievements'], (old) =>
      old
        ? {
            ...old,
            achievements: old.achievements.map((x) =>
              ids.includes(x.id) ? { ...x, claimable: false, claimedAt: new Date().toISOString() } : x,
            ),
          }
        : old,
    );
  const refreshAfterClaim = (gear: boolean) => {
    void qc.invalidateQueries({ queryKey: ['me'], exact: true });
    void qc.invalidateQueries({ queryKey: ['credits'] });
    if (gear) {
      void qc.invalidateQueries({ queryKey: ['wardrobe'] });
      void qc.invalidateQueries({ queryKey: ['shop', 'catalog'] });
    }
  };

  const announce = (txId: string, p: RewardPaidView) => {
    const userId = useSession.getState().me?.userId;
    if (!userId || p.alreadyClaimed) return;
    if (p.coins > 0) announceGain({ txId: `${txId}:coins`, userId, kind: 'coins', amount: p.coins });
    if (p.gems > 0) announceGain({ txId: `${txId}:gems`, userId, kind: 'gems', amount: p.gems });
    if (p.credits > 0) announceGain({ txId: `${txId}:credits`, userId, kind: 'credits', amount: p.credits });
  };

  const refused = (e: unknown) => {
    // the server's own answer: refresh so the button matches it (already claimed shows as claimed)
    if (e instanceof ApiError && e.code !== 'NETWORK') {
      void qc.invalidateQueries({ queryKey: ['me', 'achievements'] });
      keys.current.clear();
    }
    setMsg({ kind: 'error', text: claimRefusedText(e instanceof ApiError ? e.code : undefined, errorText(e)) });
  };

  const claim = async (a: AchievementView) => {
    // the same key only for a retry after a lost answer; any answer from the server ends that attempt
    const key = keys.current.get(a.id) ?? newKey();
    keys.current.set(a.id, key);
    setClaiming(a.id);
    setMsg(null);
    try {
      const r = await api<RewardPaidView>(`/v1/me/achievements/${a.id}/claim`, { method: 'POST', idempotencyKey: key });
      keys.current.delete(a.id);
      markClaimed([a.id]);
      announce(`achievement:${a.id}`, r);
      setMsg({ kind: 'success', text: claimedText(r, names, itemNames) });
      refreshAfterClaim(r.items.granted.length > 0);
    } catch (e) {
      refused(e);
    } finally {
      setClaiming(null);
    }
  };

  const claimAll = async () => {
    const key = keys.current.get('*') ?? newKey();
    keys.current.set('*', key);
    setClaiming('*');
    setMsg(null);
    try {
      const r = await api<{ claimed: (RewardPaidView & { awardId: string })[]; waiting: string[] }>(
        '/v1/me/achievements/claim-all',
        { method: 'POST', idempotencyKey: key },
      );
      keys.current.delete('*');
      markClaimed(r.claimed.map((c) => c.awardId));
      for (const c of r.claimed) announce(`achievement:${c.awardId}`, c);
      const total = r.claimed.reduce<RewardPaidView>(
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
      const waiting = r.waiting.length ? `有 ${r.waiting.length} 份含汪鑽的獎勵，綁定帳號後就能領。` : '';
      setMsg({
        kind: 'success',
        text: `${r.claimed.length ? claimedText(total, names, itemNames) : ''}${waiting}` || '目前沒有可以領的獎勵。',
      });
      refreshAfterClaim(total.items.granted.length > 0);
    } catch (e) {
      refused(e);
    } finally {
      setClaiming(null);
    }
  };

  const visible = sortAchievements(inCategory(list, category));
  return (
    <Screen>
      <View
        style={styles.hero}
        accessible
        accessibilityLabel={`成就 ${awards.data.unlockedCount} / ${awards.data.total}`}
      >
        <Image source={ACHIEVEMENT_BADGE.CLASSIC} style={styles.heroArt} contentFit="contain" accessible={false} />
        <View style={{ flex: 1, gap: 6 }}>
          <Text style={styles.heroKicker}>成就殿堂</Text>
          <Text style={styles.heroCount}>
            {awards.data.unlockedCount}
            <Text style={styles.heroTotal}>{` / ${awards.data.total}`}</Text>
          </Text>
          <ProgressBar
            fraction={awards.data.total ? awards.data.unlockedCount / awards.data.total : 0}
            label="成就解鎖進度"
            tone="chalk"
          />
        </View>
      </View>
      {msg && <Banner kind={msg.kind} text={msg.text} />}
      {claimable.length > 0 && (
        <View style={styles.claimBar} accessible accessibilityLabel={`有 ${claimable.length} 份成就獎勵等你領`}>
          <Text style={styles.claimBarText}>{`${claimable.length} 份獎勵等你領`}</Text>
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
      {slots > 0 && (
        <View style={styles.shelf}>
          <View style={styles.shelfHead}>
            <Text style={styles.shelfTitle}>個人頁展示櫃</Text>
            <Text style={styles.shelfCount}>{`${shown.length} / ${slots}`}</Text>
          </View>
          <View style={styles.slots}>
            {Array.from({ length: slots }, (_, i) => {
              const a = shown[i];
              return (
                <View key={a?.id ?? `empty-${i}`} style={styles.slot}>
                  <View style={styles.pedestal}>
                    {a ? (
                      <Badge a={a} size={60} bare />
                    ) : (
                      <View style={styles.slotDisc} accessible accessibilityLabel={`展示位 ${i + 1}，空的`} />
                    )}
                  </View>
                  <Text style={styles.slotText} numberOfLines={1}>
                    {a ? a.title : '空位'}
                  </Text>
                </View>
              );
            })}
          </View>
          <Text style={styles.shelfNote}>在下方已解鎖的成就點「展示」，照順序放上展示櫃。</Text>
          {!sameOrder(picked, saved) ? (
            <Button
              label="儲存展示櫃"
              compact
              onPress={() => void save()}
              busy={saving}
              accessibilityHint="把目前選的成就設為個人頁展示"
            />
          ) : null}
        </View>
      )}
      {near.length > 0 && (
        <View style={styles.near} accessible accessibilityLabel="快完成的成就">
          <Text style={styles.nearHead}>差一點就到手</Text>
          {near.map((a) => (
            <View key={a.id} style={styles.nearRow}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.nearTitle}>{a.title}</Text>
                <ProgressBar fraction={a.pct / 100} label={`${a.title} ${a.pct}%`} tone="chalk" />
              </View>
              <Text style={styles.nearLeft}>{remainingText(a)}</Text>
            </View>
          ))}
        </View>
      )}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.cats}
        accessibilityLabel="成就分類"
      >
        {filters.map((c) => {
          const on = c.category === category;
          const art = c.category ? ACHIEVEMENT_BADGE[c.category] : null;
          return (
            <Pressable
              key={c.category ?? 'all'}
              onPress={() => setCategory(c.category)}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${c.label}，${c.unlocked} / ${c.total}`}
              style={[styles.cat, on && styles.catOn]}
            >
              {art ? (
                <Image source={art} style={styles.catArt} contentFit="contain" accessible={false} />
              ) : (
                <Icon name="grid" size={20} color={on ? '#271D0A' : palette.chalk} />
              )}
              <Text style={[styles.catText, on && styles.catTextOn]}>{c.label}</Text>
              <Text style={[styles.catCount, on && styles.catTextOn]}>{`${c.unlocked}/${c.total}`}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {visible.length === 0 ? (
        <EmptyView text="這個分類還沒有成就。" />
      ) : (
        <View style={styles.grid}>
          {visible.map((a) => {
            const on = picked.includes(a.id);
            const full = !on && picked.length >= slots;
            const hiddenLocked = a.hidden && a.state !== 'UNLOCKED';
            const unlocked = a.state === 'UNLOCKED';
            const reward = !hiddenLocked && a.reward ? rewardText(a.reward, names, itemNames) : '';
            return (
              <View
                key={a.id}
                style={[styles.tile, unlocked && styles.tileOn, a.claimable && styles.tileReady]}
                accessible={!a.claimable}
                accessibilityLabel={`${hiddenLocked ? '隱藏成就' : a.title}，${STATE_LABEL[a.state]}`}
              >
                <View style={styles.tileTop}>
                  <View style={[styles.badgeStage, unlocked && styles.badgeStageOn]}>
                    <Badge a={a} size={64} bare />
                  </View>
                  {unlocked && slots > 0 ? (
                    <Pressable
                      onPress={() => setPicked((p) => toggleShowcase(p, a.id, slots))}
                      disabled={full}
                      hitSlop={8}
                      accessibilityRole="switch"
                      accessibilityState={{ checked: on, disabled: full }}
                      accessibilityLabel={`${on ? '取消展示' : full ? '展示櫃已滿' : '展示'} ${a.title}`}
                      style={[styles.pin, on && styles.pinOn, full && { opacity: 0.4 }]}
                    >
                      <Icon name="pin" size={14} color={on ? '#271D0A' : palette.chalk} />
                      <Text style={[styles.pinText, on && { color: '#271D0A' }]}>{on ? '展示中' : '展示'}</Text>
                    </Pressable>
                  ) : null}
                </View>
                <Text style={[styles.title, !unlocked && { color: palette.inkSoft }]} numberOfLines={1}>
                  {hiddenLocked ? '隱藏成就' : a.title}
                </Text>
                <Tag text={RARITY_LABEL[a.rarity]} tone={RARITY_TONE[a.rarity]} />
                <Text style={styles.desc} numberOfLines={2}>
                  {hiddenLocked ? '達成後才會揭曉。' : a.description}
                </Text>
                {a.progress && !unlocked ? (
                  <>
                    <ProgressBar
                      fraction={Math.min(1, a.progress.value / Math.max(1, a.progress.target))}
                      label={`${a.title} 進度`}
                      tone="chalk"
                    />
                    <Text style={styles.meta}>
                      {a.progress.value.toLocaleString('zh-TW')} / {a.progress.target.toLocaleString('zh-TW')}
                    </Text>
                  </>
                ) : null}
                {reward ? <Text style={styles.reward} numberOfLines={2}>{`獎勵 ${reward}`}</Text> : null}
                {a.claimable && needsLink(a) ? (
                  <Text style={styles.meta}>綁定帳號後就能領含汪鑽的獎勵。</Text>
                ) : a.claimable ? (
                  <Button
                    label="領取"
                    compact
                    onPress={() => void claim(a)}
                    busy={claiming === a.id}
                    disabled={claiming !== null}
                    accessibilityHint={`領取「${a.title}」的獎勵`}
                  />
                ) : unlocked ? (
                  <Text style={styles.meta}>
                    {a.claimedAt ? '獎勵已領取' : a.reward ? '這份獎勵目前不能領，紀錄會保留' : '已解鎖'}
                    {a.unlockedAt ? `・${new Date(a.unlockedAt).toLocaleDateString('zh-TW')}` : ''}
                  </Text>
                ) : null}
              </View>
            );
          })}
        </View>
      )}
    </Screen>
  );
}

const RARITY_TONE: Record<AchievementView['rarity'], 'navy' | 'green' | 'red' | 'gold'> = {
  common: 'navy',
  rare: 'green',
  epic: 'red',
  legendary: 'gold',
};

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    hero: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      padding: space.md,
      borderRadius: radius.lg,
      backgroundColor: palette.board,
      borderWidth: 1,
      borderTopWidth: 2,
      borderTopColor: 'rgba(245,196,81,0.6)',
      borderColor: palette.boardDeep,
      borderBottomWidth: 4,
      borderBottomColor: '#050B1C',
    },
    heroArt: { width: 84, height: 84 },
    heroKicker: { color: palette.chalk, fontFamily: DISPLAY_FONT, fontSize: font.body, letterSpacing: 2 },
    heroCount: { color: palette.boardText, fontFamily: DISPLAY_FONT, fontSize: font.hero },
    heroTotal: { color: '#AEB8CE', fontSize: font.lead },
    claimBar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      padding: space.md,
      borderRadius: radius.tile,
      backgroundColor: palette.goldSoft,
      borderWidth: 2,
      borderColor: palette.chalk,
    },
    claimBarText: { flex: 1, color: palette.ink, fontFamily: DISPLAY_FONT, fontSize: font.lead },
    shelf: {
      backgroundColor: palette.plaster,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: palette.line,
      borderTopWidth: 2,
      borderTopColor: 'rgba(245,196,81,0.55)',
      borderBottomWidth: 4,
      borderBottomColor: '#050B1C',
      padding: space.md,
      gap: space.sm,
    },
    shelfHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
    shelfTitle: { fontFamily: DISPLAY_FONT, fontSize: font.lead, color: palette.chalk },
    shelfCount: { fontFamily: DISPLAY_FONT, fontSize: font.body, color: palette.chalk },
    slots: { flexDirection: 'row', justifyContent: 'space-between', gap: space.sm },
    slot: { flex: 1, alignItems: 'center', gap: 6 },
    pedestal: {
      width: 84,
      height: 84,
      borderRadius: 42,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'rgba(245,196,81,0.08)',
      borderWidth: 2,
      borderColor: 'rgba(245,196,81,0.35)',
    },
    slotDisc: {
      width: 56,
      height: 56,
      borderRadius: 28,
      borderWidth: 2,
      borderStyle: 'dashed',
      borderColor: 'rgba(245,196,81,0.45)',
    },
    slotText: { color: palette.ink, fontSize: font.caption, fontWeight: '700' },
    shelfNote: { color: palette.inkSoft, fontSize: font.small },
    near: {
      gap: space.sm,
      padding: space.md,
      borderRadius: radius.tile,
      backgroundColor: palette.wainscot,
      borderWidth: 1,
      borderColor: palette.line,
    },
    nearHead: { fontFamily: DISPLAY_FONT, fontSize: font.lead, color: palette.chalk },
    nearRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    nearTitle: { color: palette.ink, fontSize: font.body, fontWeight: '700' },
    nearLeft: { color: palette.inkSoft, fontSize: font.caption, fontWeight: '600' },
    cats: { gap: space.sm, paddingVertical: space.xs },
    cat: {
      alignItems: 'center',
      gap: 2,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      borderRadius: radius.tile,
      backgroundColor: palette.plaster,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 3,
      minWidth: 72,
    },
    catOn: { backgroundColor: palette.chalk, borderColor: '#B98A1E' },
    catArt: { width: 34, height: 34 },
    catText: { color: palette.ink, fontSize: font.small, fontWeight: '800' },
    catCount: { color: palette.inkSoft, fontSize: font.caption, fontFamily: DISPLAY_FONT },
    catTextOn: { color: '#271D0A' },
    grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: space.md },
    tile: {
      width: '48.5%',
      padding: space.md,
      gap: 6,
      borderRadius: radius.tile,
      backgroundColor: palette.plaster,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 4,
      borderBottomColor: '#050B1C',
    },
    tileOn: { borderTopWidth: 2, borderTopColor: 'rgba(245,196,81,0.6)' },
    tileReady: { borderColor: palette.chalk, borderWidth: 2, borderBottomWidth: 4 },
    tileTop: { alignItems: 'center', justifyContent: 'center', minHeight: 92 },
    badgeStage: {
      width: 88,
      height: 88,
      borderRadius: 44,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'rgba(255,255,255,0.04)',
    },
    badgeStageOn: { backgroundColor: 'rgba(245,196,81,0.12)' },
    title: { color: palette.ink, fontSize: font.body, fontWeight: '800' },
    desc: { color: palette.inkSoft, fontSize: font.small, lineHeight: font.small * 1.45 },
    meta: { color: palette.inkSoft, fontSize: font.caption, fontWeight: '700' },
    reward: { color: palette.chalk, fontSize: font.caption, fontWeight: '800' },
    pin: {
      position: 'absolute',
      top: 0,
      right: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
      paddingHorizontal: 6,
      paddingVertical: 3,
      borderRadius: radius.pill,
      borderWidth: 1,
      borderColor: palette.chalk,
    },
    pinOn: { backgroundColor: palette.chalk },
    pinText: { color: palette.chalk, fontSize: font.caption, fontWeight: '800' },
  }),
);
