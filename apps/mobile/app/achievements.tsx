/**
 * All achievements (NEW-PROF-06): categories, locked / in progress / unlocked, hidden ones masked by the server, and
 * the profile showcase. Only unlocked achievements can be picked; the server checks again (PUT /v1/me/showcase).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { EmptyView, ErrorView, ProgressBar, SkeletonRows } from '../src/components/campus';
import { Sheet, Tag } from '../src/components/game';
import { Icon } from '../src/components/icons';
import { Badge } from '../src/components/PlayerRecord';
import { Banner, Button, Screen } from '../src/components/ui';
import { ApiError, api, errorText, newKey } from '../src/lib/api';
import {
  categorySummaries,
  inCategory,
  sameOrder,
  showcaseItems,
  STATE_LABEL,
  toggleShowcase,
} from '../src/lib/achievements.logic';
import { nearCompletion, remainingText } from '../src/lib/experience';
import { useExperience } from '../src/lib/experience-query';
import { RARITY_LABEL, sortAchievements, type AchievementView, type AwardsView } from '../src/lib/record.logic';
import { claimedText, claimRefusedText, rewardText, type RewardPaidView } from '../src/lib/rewards.logic';
import { announceGain } from '../src/state/feedback';
import { useDisplay } from '../src/state/display';
import { useSession } from '../src/state/session';
import { DISPLAY_FONT, font, lip, usePalette, makeThemedStyles, radius, space } from '../src/theme';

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
  const [choosing, choose] = useState(false);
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
  const selected = filters.find((c) => c.category === category) ?? filters[0]!;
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

  const refreshAfterClaim = async (gear: boolean) => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['me'], exact: true }),
      qc.invalidateQueries({ queryKey: ['me', 'achievements'], exact: true }),
      qc.invalidateQueries({ queryKey: ['credits'] }),
      ...(gear
        ? [qc.invalidateQueries({ queryKey: ['wardrobe'] }), qc.invalidateQueries({ queryKey: ['shop', 'catalog'] })]
        : []),
    ]);
  };

  const announce = (txId: string, p: RewardPaidView) => {
    const userId = useSession.getState().me?.userId;
    if (!userId || p.alreadyClaimed) return;
    if (p.coins > 0) announceGain({ txId: `${txId}:coins`, userId, kind: 'coins', amount: p.coins });
    if (p.gems > 0) announceGain({ txId: `${txId}:gems`, userId, kind: 'gems', amount: p.gems });
    if (p.credits > 0) announceGain({ txId: `${txId}:credits`, userId, kind: 'credits', amount: p.credits });
  };

  const claim = async (a: AchievementView) => {
    const key = keys.current.get(a.id) ?? newKey();
    keys.current.set(a.id, key);
    setClaiming(a.id);
    setMsg(null);
    try {
      const r = await api<RewardPaidView>(`/v1/me/achievements/${a.id}/claim`, { method: 'POST', idempotencyKey: key });
      announce(`achievement:${a.id}`, r);
      setMsg({ kind: 'success', text: claimedText(r, names, itemNames) });
      await refreshAfterClaim(r.items.granted.length > 0);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'INVALID_STATE')
        void qc.invalidateQueries({ queryKey: ['me', 'achievements'] });
      setMsg({ kind: 'error', text: claimRefusedText(e instanceof ApiError ? e.code : undefined, errorText(e)) });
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
      keys.current.delete('*'); // the next "全部領取" is a new request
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
        text: `${r.claimed.length ? claimedText(total, names, itemNames) : ''}${waiting}` || '沒有可以領的獎勵。',
      });
      await refreshAfterClaim(total.items.granted.length > 0);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'INVALID_STATE')
        void qc.invalidateQueries({ queryKey: ['me', 'achievements'] });
      setMsg({ kind: 'error', text: claimRefusedText(e instanceof ApiError ? e.code : undefined, errorText(e)) });
    } finally {
      setClaiming(null);
    }
  };

  return (
    <Screen>
      {msg && <Banner kind={msg.kind} text={msg.text} />}
      {claimable.length > 0 && (
        <View style={styles.claimBar} accessible accessibilityLabel={`有 ${claimable.length} 份成就獎勵可以領`}>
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
      {near.length > 0 && (
        <View style={styles.near} accessible accessibilityLabel="快完成的成就">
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
      {slots > 0 && (
        <View style={styles.shelf}>
          <View style={styles.shelfHead}>
            <Text style={styles.shelfTitle}>個人頁展示</Text>
            <Text style={styles.shelfCount}>{`${shown.length} / ${slots}`}</Text>
          </View>
          <View style={styles.slots}>
            {Array.from({ length: slots }, (_, i) => {
              const a = shown[i];
              return a ? (
                <Badge key={a.id} a={a} size={52} />
              ) : (
                <View key={`empty-${i}`} style={styles.slot} accessible accessibilityLabel={`展示位 ${i + 1}，空的`}>
                  <View style={styles.slotDisc} />
                  <Text style={styles.slotText}>空位</Text>
                </View>
              );
            })}
          </View>
          <Text style={styles.shelfNote}>點下面已解鎖成就的「展示」，會照你點的順序出現在個人頁。</Text>
          <Button
            label="儲存展示"
            kind="secondary"
            compact
            onPress={() => void save()}
            busy={saving}
            disabled={sameOrder(picked, saved)}
            accessibilityHint="把目前選的成就設為個人頁展示"
          />
        </View>
      )}

      <Button
        icon="grid"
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
              choose(false);
            }}
          />
        ))}
      </Sheet>

      {inCategory(list, category).length === 0 ? (
        <EmptyView text="這個分類還沒有成就。" />
      ) : (
        <View style={styles.list}>
          {sortAchievements(inCategory(list, category)).map((a, i) => {
            const on = picked.includes(a.id);
            const full = !on && picked.length >= slots;
            const hiddenLocked = a.hidden && a.state !== 'UNLOCKED';
            return (
              <View key={a.id} style={[styles.row, i > 0 && styles.rule]}>
                <Badge a={a} size={48} bare />
                <View style={{ flex: 1, gap: 3 }}>
                  <View style={styles.titleRow}>
                    <Text style={[styles.title, a.state !== 'UNLOCKED' && { color: palette.inkSoft }]}>
                      {hiddenLocked ? '隱藏成就' : a.title}
                    </Text>
                    <Tag text={RARITY_LABEL[a.rarity]} tone={RARITY_TONE[a.rarity]} />
                  </View>
                  <Text style={styles.desc}>{hiddenLocked ? '達成後才會揭曉。' : a.description}</Text>
                  {!hiddenLocked && a.reward && rewardText(a.reward, names, itemNames) ? (
                    <Text style={styles.reward}>
                      {`獎勵：${rewardText(a.reward, names, itemNames)}`}
                      {a.claimedAt ? '・已領取' : ''}
                    </Text>
                  ) : null}
                  {a.state === 'UNLOCKED' && a.reward && !a.claimedAt && !a.claimable ? (
                    <Text style={styles.desc}>這份獎勵目前無法領取，解鎖紀錄會保留。</Text>
                  ) : null}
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
                    disabled={full}
                    accessibilityRole="switch"
                    accessibilityState={{ checked: on, disabled: full }}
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
    near: {
      gap: space.sm,
      padding: space.md,
      borderRadius: radius.tile,
      backgroundColor: palette.wainscot,
      borderWidth: 1,
      borderColor: palette.wainscotDeep,
    },
    nearRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    nearTitle: { color: palette.ink, fontSize: font.body, fontWeight: '700' },
    nearLeft: { color: palette.inkSoft, fontSize: font.caption, fontWeight: '600' },
    shelf: {
      backgroundColor: palette.wainscot,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.wainscotDeep,
      borderBottomWidth: 1 + lip.sm,
      padding: space.md,
      gap: space.sm,
    },
    shelfHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
    shelfTitle: { fontFamily: DISPLAY_FONT, fontSize: font.lead, color: palette.wainscotDeep },
    shelfCount: { fontFamily: DISPLAY_FONT, fontSize: font.body, color: palette.wainscotDeep },
    slots: { flexDirection: 'row', justifyContent: 'space-around' },
    slot: { flex: 1, alignItems: 'center', gap: 4 },
    slotDisc: {
      width: 52,
      height: 52,
      borderRadius: 26,
      borderWidth: 2,
      borderStyle: 'dashed',
      borderColor: palette.wainscotDeep,
    },
    slotText: { color: palette.wainscotDeep, fontSize: font.caption, fontWeight: '700' },
    shelfNote: { color: palette.wainscotDeep, fontSize: font.small },

    list: {
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.sm,
      paddingHorizontal: space.md,
    },
    row: {
      paddingHorizontal: 6,
      flexDirection: 'row',
      gap: space.md,
      paddingVertical: space.md,
      alignItems: 'flex-start',
    },
    rule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs, flexWrap: 'wrap' },
    title: { color: palette.ink, fontSize: font.body, fontWeight: '800' },
    desc: { color: palette.ink, fontSize: font.small, lineHeight: font.small * 1.5 },
    meta: { color: palette.inkSoft, fontSize: font.caption, fontWeight: '700' },
    reward: { color: palette.navy, fontSize: font.caption, fontWeight: '700' },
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
