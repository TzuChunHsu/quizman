/**
 * 衣櫃 (V7 §10–§12). Opens from the avatar on the home HUD, the student ID and 編輯個人資料. Tap an item to try it
 * on; the preview at the top changes at once and nothing is sent until 套用. Items not owned yet can be tried on
 * too and link to the 造型館; the wardrobe itself never sells. Presets save the current look by item id, and the
 * server checks ownership again whenever one is applied.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { EmptyView, ErrorView, SkeletonRows } from '../src/components/campus';
import { CosmeticImage } from '../src/components/cosmetics';
import { FittingRoomPreview, fittingColors as c } from '../src/components/FittingRoomPreview';
import { Sheet } from '../src/components/game';
import { Icon, type IconName } from '../src/components/icons';
import { TransientNotice, Screen } from '../src/components/ui';
import { api, errorText } from '../src/lib/api';
import { useItemArt } from '../src/lib/cosmetics';
import { isArtType, type EquipmentArt } from '../src/lib/cosmetics.logic';
import { artworkForPreview } from '../src/lib/shop-sections.logic';
import { setFittingItem, stageSelection } from '../src/lib/fitting-room';
import {
  outfitChanges,
  slotItems,
  tryOnOutfit,
  unownedTried,
  type Wardrobe,
  type WardrobeItem,
} from '../src/lib/experience';
import { cue } from '../src/lib/feedback';
import { useSession } from '../src/state/session';

const SLOT_LABEL: Record<string, string> = {
  avatar: '頭像',
  frame: '頭像框',
  nameplate: '個人名牌',
  title: '稱號',
  home_theme: '首頁主題',
  emote_pack: '表情包',
  profile_background: '個人頁背景',
  battle_background: '對戰背景',
  vs_banner: 'VS 橫幅',
  answer_effect: '答題特效',
  victory_animation: '勝利動畫',
};

export default function WardrobeScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const me = useSession((s) => s.me);
  const wardrobe = useQuery({
    queryKey: ['wardrobe', me?.userId],
    queryFn: ({ signal }) => api<Wardrobe>('/v1/me/wardrobe', { signal }),
    enabled: !!me?.userId,
    staleTime: 0,
  });
  const w = wardrobe.data;
  const { category } = useLocalSearchParams<{ category?: string }>();
  const [choosing, choose] = useState(false);
  const [ownedOnly, only] = useState(false);
  const [slot, setSlot] = useState<string | null>(null);
  const [trying, setTrying] = useState<Record<string, string | null>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success' | 'info'; text: string } | null>(null);
  const current =
    (slot && w?.slots.includes(slot) ? slot : null) ??
    (typeof category === 'string' && w?.slots.includes(category) ? category : w?.slots[0]) ??
    'avatar';

  const look = useMemo(() => (w ? tryOnOutfit(w.equipped, trying) : {}), [w, trying]);
  const selection = w ? stageSelection(w, current, trying) : undefined;
  const detail = useItemArt(selection?.item?.itemId, isArtType(current));
  const art: EquipmentArt = useMemo(() => {
    const out: EquipmentArt = { cdn: detail.data?.cdn ?? w?.cdn };
    if (!w) return out;
    for (const [s, id] of Object.entries(look)) {
      const item = id ? w.items.find((i) => i.itemId === id && i.type === s) : undefined;
      if (!item || (s !== 'home_theme' && !isArtType(s)) || s === 'bundle') continue;
      const worn = w.equipped[s] === id ? w.equippedArt?.[s] : undefined;
      const fallback = artworkForPreview(worn, item.art);
      const full = s === current && detail.data?.itemId === id ? (detail.data.art ?? undefined) : undefined;
      out[s] = { itemId: item.itemId, assetId: item.assetId, name: item.name, art: artworkForPreview(full, fallback) };
    }
    return out;
  }, [look, w, current, detail.data]);
  const changes = w ? outfitChanges(w, trying) : {};
  const toBuy = w ? unownedTried(w, trying) : [];
  const dirty = Object.keys(trying).length > 0;

  const refresh = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['wardrobe', me?.userId] }),
      qc.invalidateQueries({ queryKey: ['equipment', me?.userId], exact: true }),
    ]);
  };

  const apply = async () => {
    if (busy || !Object.keys(changes).length) return;
    setBusy('apply');
    setMsg(null);
    try {
      await api('/v1/me/wardrobe/outfit', { method: 'POST', body: { items: changes } });
      cue('equip'); // only after the server confirmed the change
      setTrying({});
      setMsg({ kind: 'success', text: '新造型套用好了。' });
      await refresh();
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };

  const savePreset = async (presetNo: number) => {
    if (!w || busy) return;
    const items = Object.fromEntries(Object.entries(look).filter(([, id]) => !!id)) as Record<string, string>;
    const owned = Object.fromEntries(
      Object.entries(items).filter(([, id]) => w.items.find((i) => i.itemId === id)?.owned),
    );
    if (!Object.keys(owned).length) return setMsg({ kind: 'info', text: '先穿上一件自己的造型再存。' });
    setBusy(`save:${presetNo}`);
    try {
      await api(`/v1/me/wardrobe/presets/${presetNo}`, {
        method: 'PUT',
        body: { name: `造型 ${presetNo}`, items: owned },
      });
      setMsg({ kind: 'success', text: `存到「造型 ${presetNo}」了。` });
      await refresh();
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };

  const applyPreset = async (presetNo: number) => {
    if (busy) return;
    setBusy(`apply:${presetNo}`);
    setMsg(null);
    try {
      const r = await api<{ skipped: string[] }>(`/v1/me/wardrobe/presets/${presetNo}/apply`, { method: 'POST' });
      cue('equip');
      setTrying({});
      setMsg(
        r.skipped.length
          ? { kind: 'info', text: `套用了，但${r.skipped.map((s) => SLOT_LABEL[s] ?? s).join('、')}已經不是你的了。` }
          : { kind: 'success', text: '整套造型換好了。' },
      );
      await refresh();
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };

  const deletePreset = async (presetNo: number) => {
    if (busy) return;
    setBusy(`del:${presetNo}`);
    try {
      await api(`/v1/me/wardrobe/presets/${presetNo}`, { method: 'DELETE' });
      await refresh();
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };

  if (wardrobe.isLoading)
    return (
      <Screen>
        <SkeletonRows rows={4} />
      </Screen>
    );
  if (wardrobe.error || !w)
    return (
      <Screen>
        <ErrorView text={errorText(wardrobe.error)} onRetry={() => void wardrobe.refetch()} />
      </Screen>
    );

  const items = slotItems(w, current).filter((i) => !ownedOnly || i.owned);
  const lockedSelection = toBuy.find((i) => i.type === current && !!i.price) ?? toBuy.find((i) => !!i.price);
  const canApply = Object.keys(changes).length > 0;
  const selectItem = (id: string | null) => {
    setMsg(null);
    setTrying((currentLook) => setFittingItem(w, currentLook, current, id));
  };

  return (
    <Screen
      backdrop={<View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.backdrop]} />}
      footer={
        canApply || lockedSelection ? (
          <View style={styles.actions}>
            {lockedSelection && (
              <StudioAction
                label="前往造型館"
                icon="store"
                onPress={() =>
                  router.push({
                    pathname: '/shop',
                    params: { item: lockedSelection.itemId, category: lockedSelection.type },
                  })
                }
              />
            )}
            {canApply && (
              <StudioAction
                label={busy === 'apply' ? '套用中…' : toBuy.length ? '只套用已擁有造型' : '套用這套造型'}
                icon="check"
                primary
                disabled={!!busy}
                onPress={() => void apply()}
              />
            )}
          </View>
        ) : undefined
      }
    >
      <TransientNotice notice={msg} />
      <FittingRoomPreview
        key={current + ':' + (selection?.item?.itemId ?? 'default')}
        slot={current}
        name={me?.nickname ?? '玩家'}
        label={SLOT_LABEL[current] ?? current}
        itemName={selection?.item?.name}
        outfit={art}
        state={selection?.state ?? 'default'}
        loading={detail.isFetching}
        onReset={dirty ? () => setTrying({}) : undefined}
      />

      <View style={styles.toolbar}>
        <StudioAction
          label={SLOT_LABEL[current] ?? current}
          icon={slotIcon(current)}
          dropdown
          onPress={() => choose(true)}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: ownedOnly }}
          style={({ pressed }) => [styles.filter, ownedOnly && styles.filterOn, pressed && styles.pressed]}
          onPress={() => only((x) => !x)}
        >
          <Icon name={ownedOnly ? 'check' : 'hanger'} size={16} color={ownedOnly ? c.floor : c.brass} />
          <Text style={[styles.actionText, ownedOnly && styles.actionDark]}>已擁有</Text>
        </Pressable>
      </View>
      <Sheet visible={choosing} title="選擇造型部位" onClose={() => choose(false)}>
        <View style={styles.categoryGrid}>
          {w.slots.map((s) => (
            <Pressable
              key={s}
              accessibilityRole="button"
              accessibilityState={{ selected: s === current }}
              style={({ pressed }) => [styles.category, s === current && styles.selected, pressed && styles.pressed]}
              onPress={() => {
                setSlot(s);
                choose(false);
              }}
            >
              <Icon name={slotIcon(s)} size={18} color={c.brass} />
              <Text style={styles.actionText}>{SLOT_LABEL[s] ?? s}</Text>
            </Pressable>
          ))}
        </View>
      </Sheet>
      {ownedOnly && items.length === 0 ? <EmptyView text="還沒有這類收藏，可以使用預設造型。" /> : null}
      <View style={styles.grid}>
        <FittingTile
          label="預設造型"
          icon="refresh"
          selected={!look[current]}
          badge={!w.equipped[current] ? '穿著中' : undefined}
          onPress={() => selectItem(null)}
        />
        {items.map((i) => (
          <FittingTile
            key={i.itemId}
            label={i.name}
            icon={slotIcon(current)}
            selected={look[current] === i.itemId}
            locked={!i.owned}
            badge={w.equipped[current] === i.itemId ? '穿著中' : !i.owned ? '可試穿' : undefined}
            art={i}
            cdn={w.cdn}
            onPress={() => selectItem(i.itemId)}
          />
        ))}
      </View>
      {w.presetLimit > 0 && (
        <View style={styles.presets}>
          <View style={styles.presetHeading}>
            <Icon name="hanger" color={c.brass} size={21} />
            <Text accessibilityRole="header" style={styles.header}>
              我的造型組合
            </Text>
          </View>
          {Array.from({ length: w.presetLimit }, (_, k) => k + 1).map((n) => {
            const p = w.presets.find((x) => x.presetNo === n);
            return (
              <View key={n} style={styles.preset}>
                <Text style={styles.presetName}>{p ? p.name : `空位 ${n}`}</Text>
                <View style={styles.presetActions}>
                  {p && (
                    <>
                      <StudioAction label="套用" icon="check" disabled={!!busy} onPress={() => void applyPreset(n)} />
                      <StudioAction label="刪除" icon="trash" disabled={!!busy} onPress={() => void deletePreset(n)} />
                    </>
                  )}
                  <StudioAction
                    label={p ? '覆蓋' : '存目前造型'}
                    icon="plus"
                    disabled={!!busy}
                    onPress={() => void savePreset(n)}
                  />
                </View>
              </View>
            );
          })}
        </View>
      )}
    </Screen>
  );
}

const icons: Record<string, IconName> = {
  avatar: 'idcard',
  frame: 'pin',
  nameplate: 'flag',
  title: 'medal',
  home_theme: 'home',
  emote_pack: 'chat',
  profile_background: 'image',
  battle_background: 'buzzer',
  vs_banner: 'users',
  answer_effect: 'sparkle',
  victory_animation: 'trophy',
};
const slotIcon = (slot: string): IconName => icons[slot] ?? 'hanger';

function StudioAction({
  label,
  icon,
  primary,
  disabled,
  dropdown,
  onPress,
}: {
  label: string;
  icon: IconName;
  primary?: boolean;
  disabled?: boolean;
  dropdown?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      style={({ pressed }) => [
        styles.action,
        primary && styles.primary,
        disabled && styles.disabled,
        pressed && styles.pressed,
      ]}
      onPress={onPress}
    >
      <Icon name={icon} size={18} color={primary ? c.floor : c.brass} />
      <Text style={[styles.actionText, primary && styles.actionDark]}>{label}</Text>
      {dropdown && <Icon name="chevron" size={16} color={c.brass} />}
    </Pressable>
  );
}

function FittingTile({
  label,
  icon,
  selected,
  locked,
  badge,
  art,
  cdn,
  onPress,
}: {
  label: string;
  icon: IconName;
  selected: boolean;
  locked?: boolean;
  badge?: string;
  art?: WardrobeItem;
  cdn?: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={`試穿${label}${locked ? '，未擁有' : ''}`}
      style={({ pressed }) => [styles.tile, selected && styles.selected, pressed && styles.pressed]}
      onPress={onPress}
    >
      <View style={styles.art}>
        {art && isArtType(art.type) ? (
          <CosmeticImage type={art.type} assetId={art.assetId} art={art.art} cdn={cdn} />
        ) : (
          <Icon name={icon} size={28} color={c.brass} />
        )}
        {locked && (
          <View style={styles.lock}>
            <Icon name="lock" size={14} color={c.brass} />
          </View>
        )}
      </View>
      <View style={styles.tileCaption}>
        <Text style={styles.tileName} numberOfLines={2}>
          {label}
        </Text>
        {badge && <Text style={[styles.badge, locked && styles.lockBadge]}>{badge}</Text>}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  backdrop: { backgroundColor: c.floor },
  toolbar: { flexDirection: 'row', gap: 9, justifyContent: 'space-between', flexWrap: 'wrap' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' },
  action: {
    minHeight: 46,
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 5,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderBottomWidth: 3,
    borderColor: c.rim,
    backgroundColor: c.raised,
  },
  primary: { backgroundColor: c.brass, borderColor: '#BA884A' },
  actionText: { color: c.text, fontSize: 15, fontWeight: '800', flexShrink: 1 },
  actionDark: { color: c.floor },
  pressed: { opacity: 0.8 },
  disabled: { opacity: 0.62 },
  filter: {
    minHeight: 46,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: c.rim,
    backgroundColor: c.panel,
  },
  filterOn: { backgroundColor: c.brass, borderColor: '#BA884A' },
  categoryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  category: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    width: '48%',
    flexGrow: 1,
    minHeight: 48,
    padding: 7,
    borderWidth: 1,
    borderColor: c.rim,
    borderRadius: 8,
    backgroundColor: c.panel,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  tile: {
    width: '47%',
    flexBasis: '47%',
    minHeight: 152,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: c.rim,
    backgroundColor: c.panel,
    overflow: 'hidden',
  },
  selected: { borderColor: c.brass, backgroundColor: c.raised },
  art: { width: '100%', height: 108, alignItems: 'center', justifyContent: 'center', backgroundColor: c.raised },
  lock: {
    position: 'absolute',
    top: 4,
    right: 4,
    backgroundColor: c.floor,
    borderRadius: 10,
    width: 24,
    height: 24,
    justifyContent: 'center',
    alignItems: 'center',
  },
  tileCaption: { padding: 8, gap: 2 },
  tileName: { color: c.text, fontSize: 15, fontWeight: '800' },
  badge: { color: c.aqua, fontSize: 14, fontWeight: '700' },
  lockBadge: { color: c.brass },
  presets: { backgroundColor: c.panel, borderRadius: 12, borderWidth: 1, borderColor: c.rim, padding: 10, gap: 8 },
  presetHeading: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 5 },
  header: { fontSize: 18, fontWeight: '800', color: c.brass },
  preset: { gap: 6, padding: 7, borderTopWidth: 1, borderTopColor: c.rim },
  presetName: { color: c.text, fontSize: 16, fontWeight: '700' },
  presetActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
});
