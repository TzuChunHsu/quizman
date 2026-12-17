/**
 * All achievements (NEW-PROF-06): categories, locked / in progress / unlocked, hidden ones masked by the server, and
 * the profile showcase. Only unlocked achievements can be picked; the server checks again (PUT /v1/me/showcase).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Chip, EmptyView, ErrorView, ProgressBar, SkeletonRows } from '../src/components/campus';
import { Tag } from '../src/components/game';
import { Icon } from '../src/components/icons';
import { Badge } from '../src/components/PlayerRecord';
import { Banner, Button, Screen } from '../src/components/ui';
import { api, errorText } from '../src/lib/api';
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
import { DISPLAY_FONT, font, lip, usePalette, makeThemedStyles, radius, space } from '../src/theme';

export default function AchievementsScreen() {
  const palette = usePalette();
  const styles = useStyles();
  const qc = useQueryClient();
  const exp = useExperience();
  const awards = useQuery({ queryKey: ['me', 'achievements'], queryFn: () => api<AwardsView>('/v1/me/achievements') });
  const [category, setCategory] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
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

  return (
    <Screen>
      {msg && <Banner kind={msg.kind} text={msg.text} />}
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

      <View style={styles.chips}>
        <Chip
          label={`全部 ${awards.data.unlockedCount}/${awards.data.total}`}
          selected={category === null}
          onPress={() => setCategory(null)}
        />
        {categorySummaries(list).map((c) => (
          <Chip
            key={c.category}
            label={`${c.label} ${c.unlocked}/${c.total}`}
            selected={category === c.category}
            onPress={() => setCategory(c.category)}
          />
        ))}
      </View>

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
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    list: {
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.sm,
      paddingHorizontal: space.md,
    },
    row: { flexDirection: 'row', gap: space.md, paddingVertical: space.md, alignItems: 'flex-start' },
    rule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs, flexWrap: 'wrap' },
    title: { color: palette.ink, fontSize: font.body, fontWeight: '800' },
    desc: { color: palette.ink, fontSize: font.small, lineHeight: font.small * 1.5 },
    meta: { color: palette.inkSoft, fontSize: font.caption, fontWeight: '700' },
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
