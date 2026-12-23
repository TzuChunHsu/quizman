/**
 * 衣櫃 (V7 §10–§12). Opens from the avatar on the home HUD, the student ID and 編輯個人資料. Laid out like a game's
 * dressing room: the stage stays put at the top, the categories are one swipeable row, and only the shelf scrolls. Tap
 * an item to try it on; the stage changes at once and nothing is sent until 穿上. Items not owned yet can be tried on
 * too and link to the 造型館; the wardrobe itself never sells. Presets save the current look by item id, and the
 * server checks ownership again whenever one is applied.
 */
import { Image } from 'expo-image';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ErrorView, SkeletonRows } from '../src/components/campus';
import { CosmeticImage } from '../src/components/cosmetics';
import { FittingRoomPreview, fittingColors as c } from '../src/components/FittingRoomPreview';
import { Sheet } from '../src/components/game';
import { Icon } from '../src/components/icons';
import { Button, TransientNotice, Screen } from '../src/components/ui';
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
import { AVATAR_DEFAULT } from '../src/lib/brand-art';
import { TitlePlate } from '../src/components/title-plate';
import { PET_STILL_CORGI } from '../src/lib/tug-pets';
import { DISPLAY_FONT } from '../src/theme';
import { cue } from '../src/lib/feedback';
import { useSession } from '../src/state/session';

const SLOT_LABEL: Record<string, string> = {
  avatar: '頭像',
  frame: '頭像框',
  nameplate: '個人名牌',
  title: '稱號',
  tug_pet: '拔河動物',
  emote_pack: '表情包',
  profile_background: '個人頁背景',
  battle_background: '對戰背景',
  vs_banner: 'VS 橫幅',
  answer_effect: '答題特效',
  victory_animation: '勝利動畫',
};

/** what other players notice first comes first */
const TAB_ORDER = Object.keys(SLOT_LABEL);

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
  const [presetsOpen, openPresets] = useState(false);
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
      if (!item || !isArtType(s) || s === 'bundle') continue;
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

  // what the player owns comes first, so dressing up never means hunting past locked pieces
  const items = [...slotItems(w, current)].sort((a, b) => Number(b.owned) - Number(a.owned));
  const lockedSelection = toBuy.find((i) => i.type === current && !!i.price) ?? toBuy.find((i) => !!i.price);
  const canApply = Object.keys(changes).length > 0;
  const selectItem = (id: string | null) => {
    setMsg(null);
    setTrying((currentLook) => setFittingItem(w, currentLook, current, id));
  };

  const slots = [...w.slots].sort((a, b) => TAB_ORDER.indexOf(a) - TAB_ORDER.indexOf(b));
  const worn = selection?.state === 'equipped' || (selection?.state === 'default' && !w.equipped[current]);
  const count = Object.keys(changes).length;

  return (
    <Screen
      scroll={false}
      backdrop={<View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.backdrop]} />}
      footer={
        <View style={styles.dock}>
          <View style={styles.dockCopy}>
            <Text style={styles.dockName} numberOfLines={1}>
              {selection?.item?.name ?? '預設造型'}
            </Text>
            <Text style={styles.dockNote} numberOfLines={1}>
              {lockedSelection
                ? '還沒擁有，先試穿看看'
                : count > 1
                  ? `一次換 ${count} 件`
                  : worn
                    ? '正在使用'
                    : '點「穿上」就換好'}
            </Text>
          </View>
          {lockedSelection ? (
            <Button
              label="去造型館"
              compact
              kind={canApply ? 'secondary' : 'primary'}
              onPress={() =>
                router.push({
                  pathname: '/shop',
                  params: { item: lockedSelection.itemId, category: lockedSelection.type },
                })
              }
            />
          ) : null}
          {canApply || !lockedSelection ? (
            <Button
              label={canApply ? '穿上' : '穿著中'}
              compact
              busy={busy === 'apply'}
              disabled={!canApply || !!busy}
              accessibilityHint={toBuy.length ? '只會換上已經擁有的造型' : undefined}
              onPress={() => void apply()}
            />
          ) : null}
        </View>
      }
    >
      <TransientNotice notice={msg} />
      <FittingRoomPreview
        key={current + ':' + (selection?.item?.itemId ?? 'default')}
        slot={current}
        name={me?.nickname ?? '玩家'}
        itemName={selection?.item?.name}
        outfit={art}
        state={selection?.state ?? 'default'}
        loading={detail.isFetching}
      >
        <View style={styles.stageTools}>
          {dirty ? <StageTool label="還原" onPress={() => setTrying({})} /> : null}
          {w.presetLimit > 0 ? <StageTool label="我的套裝" onPress={() => openPresets(true)} /> : null}
        </View>
      </FittingRoomPreview>

      <View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabs}
          accessibilityRole="tablist"
        >
          {slots.map((s) => {
            const on = s === current;
            const owned = w.items.filter((i) => i.type === s && i.owned).length;
            return (
              <Pressable
                key={s}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`${SLOT_LABEL[s] ?? s}，擁有 ${owned} 件`}
                style={({ pressed }) => [styles.tab, on && styles.tabOn, pressed && styles.pressed]}
                onPress={() => {
                  setSlot(s);
                }}
              >
                <Text style={[styles.tabText, on && styles.tabTextOn]}>{SLOT_LABEL[s] ?? s}</Text>
                <Text style={[styles.tabCount, on && styles.tabTextOn]}>{owned}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.grid}>
        <FittingTile
          label="預設"
          selected={!look[current]}
          worn={!w.equipped[current]}
          still={DEFAULT_STILL[current]}
          onPress={() => selectItem(null)}
        />
        {items.map((i) => (
          <FittingTile
            key={i.itemId}
            label={i.name}
            selected={look[current] === i.itemId}
            locked={!i.owned}
            worn={w.equipped[current] === i.itemId}
            art={i}
            cdn={w.cdn}
            onPress={() => selectItem(i.itemId)}
          />
        ))}
      </ScrollView>
      <Sheet visible={presetsOpen} title="我的套裝" onClose={() => openPresets(false)}>
        {Array.from({ length: w.presetLimit }, (_, k) => k + 1).map((n) => {
          const p = w.presets.find((x) => x.presetNo === n);
          return (
            <View key={n} style={styles.preset}>
              <Text style={styles.presetName} numberOfLines={1}>
                {p ? p.name : `第 ${n} 格是空的`}
              </Text>
              {p ? (
                <>
                  <Button
                    label="刪除"
                    kind="quiet"
                    compact
                    style={styles.mid}
                    disabled={!!busy}
                    onPress={() => void deletePreset(n)}
                  />
                  <Button
                    label="覆蓋"
                    kind="secondary"
                    compact
                    style={styles.mid}
                    disabled={!!busy}
                    onPress={() => void savePreset(n)}
                  />
                  <Button
                    label="換上"
                    compact
                    style={styles.mid}
                    disabled={!!busy}
                    onPress={() => {
                      openPresets(false);
                      void applyPreset(n);
                    }}
                  />
                </>
              ) : (
                <Button
                  label="存下現在這套"
                  compact
                  style={styles.mid}
                  disabled={!!busy}
                  onPress={() => void savePreset(n)}
                />
              )}
            </View>
          );
        })}
      </Sheet>
    </Screen>
  );
}

/** what a player wears before choosing anything */
const DEFAULT_STILL: Record<string, number> = { avatar: AVATAR_DEFAULT, tug_pet: PET_STILL_CORGI };

function StageTool({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      hitSlop={6}
      style={({ pressed }) => [styles.stageTool, pressed && styles.pressed]}
      onPress={onPress}
    >
      <Text style={styles.stageToolText}>{label}</Text>
    </Pressable>
  );
}

function FittingTile({
  label,
  selected,
  locked,
  worn,
  art,
  cdn,
  still,
  onPress,
}: {
  label: string;
  selected: boolean;
  locked?: boolean;
  worn?: boolean;
  art?: WardrobeItem;
  cdn?: string;
  still?: number;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={`試穿${label}${locked ? '，未擁有' : ''}${worn ? '，穿著中' : ''}`}
      style={({ pressed }) => [styles.tile, selected && styles.selected, pressed && styles.pressed]}
      onPress={onPress}
    >
      <View style={[styles.art, locked && { opacity: 0.6 }]}>
        {art?.type === 'title' ? (
          <TitlePlate assetId={art.assetId} name={art.name} height={18} maxWidth={104} />
        ) : art && isArtType(art.type) ? (
          <CosmeticImage
            type={art.type}
            assetId={art.assetId}
            art={art.art}
            cdn={cdn}
            fit={/background|banner/.test(art.type) ? 'cover' : 'contain'}
          />
        ) : still ? (
          <Image source={still} style={{ width: 72, height: 72 }} contentFit="contain" accessible={false} />
        ) : (
          <Text style={styles.none}>不使用</Text>
        )}
      </View>
      <Text style={styles.tileName} numberOfLines={1}>
        {label}
      </Text>
      {worn ? <Text style={styles.worn}>穿著中</Text> : null}
      {locked ? (
        <View style={styles.lock}>
          <Icon name="lock" size={20} color={c.brass} />
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  mid: { alignSelf: 'center' },
  backdrop: { backgroundColor: c.floor },
  pressed: { opacity: 0.8 },
  dock: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dockCopy: { flex: 1, minWidth: 0 },
  dockName: { color: c.text, fontFamily: DISPLAY_FONT, fontSize: 18 },
  dockNote: { color: c.sub, fontSize: 13 },
  stageTools: { position: 'absolute', right: 10, top: 8, flexDirection: 'row', gap: 6 },
  stageTool: {
    minHeight: 30,
    justifyContent: 'center',
    paddingHorizontal: 11,
    borderRadius: 15,
    backgroundColor: '#0D182BD9',
    borderWidth: 1,
    borderColor: '#6E88B4',
  },
  stageToolText: { color: '#FFFFFF', fontWeight: '800', fontSize: 13 },
  tabs: { gap: 7, paddingVertical: 2 },
  tab: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    borderRadius: 14,
    backgroundColor: c.panel,
  },
  tabOn: { backgroundColor: '#FFC93C' },
  tabText: { color: '#C9D6EC', fontFamily: DISPLAY_FONT, fontSize: 15 },
  tabCount: { color: '#8CA2C6', fontWeight: '800', fontSize: 12 },
  tabTextOn: { color: '#3E2100' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingBottom: 12 },
  tile: {
    width: '31.6%',
    borderRadius: 14,
    borderWidth: 2,
    borderColor: 'transparent',
    backgroundColor: c.panel,
    overflow: 'hidden',
    paddingBottom: 7,
  },
  selected: { borderColor: '#FFC93C', backgroundColor: c.raised },
  art: { width: '100%', height: 88, alignItems: 'center', justifyContent: 'center' },
  none: { color: '#8CA2C6', fontFamily: DISPLAY_FONT, fontSize: 15 },
  lock: { position: 'absolute', top: 5, right: 5 },
  worn: {
    position: 'absolute',
    top: 5,
    left: 5,
    color: '#0B2130',
    backgroundColor: c.aqua,
    fontSize: 11,
    fontWeight: '800',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 7,
    overflow: 'hidden',
  },
  tileName: { color: c.text, fontSize: 13, fontWeight: '800', textAlign: 'center', paddingHorizontal: 4 },
  preset: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 60,
    paddingHorizontal: 12,
    borderRadius: 14,
    backgroundColor: c.floor,
  },
  presetName: { flex: 1, color: c.text, fontSize: 16, fontFamily: DISPLAY_FONT },
});
