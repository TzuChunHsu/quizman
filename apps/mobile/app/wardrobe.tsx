/**
 * 衣櫃 (V7 §10–§12). Opens from the avatar on the home HUD, the student ID and 編輯個人資料. Laid out like a game's
 * dressing room: the stage stays put at the top, the categories are one swipeable row, and only the shelf scrolls. Tap
 * an item to try it on; the stage changes at once and nothing is sent until 保存. Items not owned yet can be tried on
 * too and link to the 造型館; the wardrobe itself never sells. Presets save the current look by item id, and the
 * server checks ownership again whenever one is applied. What I own is shown first; what I do not is one tab away.
 */
import { Image } from 'expo-image';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { memo, useMemo, useState } from 'react';
import { Dimensions, FlatList, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { LeanChip, LeanTabs, LeanTag, SideScroll } from '../src/components/block';
import { ErrorView, SkeletonRows } from '../src/components/campus';
import { Sheet } from '../src/components/game';
import { Icon, ResourceIcon } from '../src/components/icons';
import { ItemScene, ItemShowcase } from '../src/components/item-scene';
import { stickers } from '../src/components/match';
import { ItemArt, ITEM_TYPE as SLOT_LABEL, rarityPlate } from '../src/components/shop-card';
import { Button, Screen, TransientNotice } from '../src/components/ui';
import { api, errorText, privatePage, type PageTag } from '../src/lib/api';
import { AVATAR_DEFAULT } from '../src/lib/brand-art';
import { useItemArt } from '../src/lib/cosmetics';
import { isArtType, type EquipmentArt } from '../src/lib/cosmetics.logic';
import {
  outfitChanges,
  slotItems,
  tryOnOutfit,
  unownedTried,
  type Wardrobe,
  type WardrobeItem,
} from '../src/lib/experience';
import { cue } from '../src/lib/feedback';
import { setFittingItem, stageSelection } from '../src/lib/fitting-room';
import { artworkForPreview, sourceText } from '../src/lib/shop-sections.logic';
import { tapFeedback } from '../src/lib/tap';
import { PET_STILL_CORGI } from '../src/lib/tug-pets';
import { useSession } from '../src/state/session';
import { DISPLAY_FONT, space } from '../src/theme';

/** what other players notice first comes first */
const TAB_ORDER = Object.keys(SLOT_LABEL);

export default function WardrobeScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const me = useSession((s) => s.me);
  const wardrobe = useQuery({
    queryKey: ['wardrobe', me?.userId],
    queryFn: ({ signal }) =>
      privatePage<Wardrobe>('/v1/me/wardrobe', signal, qc.getQueryData<Wardrobe & PageTag>(['wardrobe', me?.userId])),
    enabled: !!me?.userId,
    staleTime: 0,
  });
  const w = wardrobe.data;
  const { category } = useLocalSearchParams<{ category?: string }>();
  const [presetsOpen, openPresets] = useState(false);
  const [showcase, setShowcase] = useState(false);
  const [locked, setLocked] = useState(false);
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

  const inSlot = slotItems(w, current);
  const mine = inSlot.filter((i) => i.owned);
  const missing = inSlot.filter((i) => !i.owned);
  const lockedSelection = toBuy.find((i) => i.type === current) ?? toBuy[0];
  const canApply = Object.keys(changes).length > 0;
  const selectItem = (id: string | null) => {
    setMsg(null);
    setTrying((currentLook) => setFittingItem(w, currentLook, current, id));
  };
  const slots = [...w.slots].sort((a, b) => TAB_ORDER.indexOf(a) - TAB_ORDER.indexOf(b));
  const worn = selection?.state === 'equipped' || (selection?.state === 'default' && !w.equipped[current]);
  const count = Object.keys(changes).length;
  // the default look stands among what I own; a wide item needs a wide tile
  const tiles: (WardrobeItem | null)[] = locked ? missing : [null, ...mine];
  const columns = /title|nameplate|background|banner/.test(current) ? 2 : 3;
  const name = me?.nickname ?? '玩家';
  const itemName = selection?.item?.name ?? '預設造型';
  const outfit = selection?.item || current !== 'avatar' ? art : { ...art, avatar: undefined };

  const tools = (
    <View style={styles.tools}>
      <Button label="看實際畫面" kind="secondary" compact style={{ flex: 1 }} onPress={() => setShowcase(true)} />
      {w.presetLimit > 0 ? (
        <Button label="我的套裝" kind="secondary" compact style={{ flex: 1 }} onPress={() => openPresets(true)} />
      ) : null}
      {dirty ? <Button label="還原" kind="quiet" compact onPress={() => setTrying({})} /> : null}
    </View>
  );

  return (
    <Screen
      scroll={false}
      bleed
      footer={
        <View style={styles.dock}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.dockName} numberOfLines={1}>
              {itemName}
            </Text>
            <Text style={styles.dockNote} numberOfLines={1}>
              {lockedSelection
                ? sourceText(lockedSelection.acquisition) || '還沒擁有，先試穿看看'
                : count > 1
                  ? `一次換 ${count} 件`
                  : worn
                    ? '穿著中'
                    : '按「保存」就換好'}
            </Text>
          </View>
          {lockedSelection?.price ? (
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
              label="保存"
              style={styles.save}
              busy={busy === 'apply'}
              disabled={!canApply || !!busy}
              accessibilityHint={toBuy.length ? '只會換上已經擁有的造型' : undefined}
              onPress={() => void apply()}
            />
          ) : null}
        </View>
      }
    >
      <ItemScene
        key={`${current}:${selection?.item?.itemId ?? 'default'}`}
        slot={current}
        name={name}
        outfit={outfit}
        loading={detail.isLoading}
        height={SCENE}
      />
      {SHORT ? null : tools}
      <View>
        <SideScroll contentContainerStyle={styles.slots} accessibilityRole="tablist">
          {slots.map((x) => (
            <LeanChip key={x} label={SLOT_LABEL[x] ?? x} selected={x === current} onPress={() => setSlot(x)} />
          ))}
        </SideScroll>
      </View>
      <View style={{ paddingHorizontal: 14 }}>
        <LeanTabs
          label="顯示"
          options={[
            { value: 'mine', label: `已擁有 ${mine.length}` },
            { value: 'locked', label: `未解鎖 ${missing.length}` },
          ]}
          value={locked ? 'locked' : 'mine'}
          onChange={(v) => setLocked(v === 'locked')}
        />
      </View>
      <FlatList
        key={`${current}:${columns}:${locked}`}
        style={{ flex: 1 }}
        data={tiles}
        numColumns={columns}
        keyExtractor={(i) => i?.itemId ?? 'default'}
        columnWrapperStyle={{ gap: 10 }}
        contentContainerStyle={styles.grid}
        ListHeaderComponent={SHORT ? tools : undefined}
        initialNumToRender={9}
        maxToRenderPerBatch={9}
        windowSize={5}
        removeClippedSubviews={Platform.OS === 'android'}
        renderItem={({ item: i }) => (
          <FittingTile
            item={i}
            slot={current}
            columns={columns}
            selected={(look[current] ?? null) === (i?.itemId ?? null)}
            worn={(w.equipped[current] ?? null) === (i?.itemId ?? null)}
            cdn={w.cdn}
            onPick={selectItem}
          />
        )}
        ListEmptyComponent={<Text style={styles.empty}>這一類全部都是你的了！</Text>}
      />
      <TransientNotice notice={msg} floating />
      <ItemShowcase
        visible={showcase}
        loading={detail.isLoading}
        slot={current}
        itemName={itemName}
        outfit={outfit}
        onClose={() => setShowcase(false)}
      />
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
/** the scene keeps one height for every kind, so switching never moves the shelf below */
/** a short phone: the two tools scroll away with the pictures, so that the pictures get the room */
const SHORT = Dimensions.get('window').height < 720;
const SCENE = SHORT ? 158 : 214;

const FittingTile = memo(function FittingTile({
  item,
  slot,
  columns,
  selected,
  worn,
  cdn,
  onPick,
}: {
  /** null: the default look */
  item: WardrobeItem | null;
  slot: string;
  columns: number;
  selected: boolean;
  worn: boolean;
  cdn?: string;
  onPick: (id: string | null) => void;
}) {
  const label = item?.name ?? '預設';
  const locked = !!item && !item.owned;
  const size = columns === 3 ? 84 : 92;
  const source = locked ? sourceText(item.acquisition) : '';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={`試穿${label}${locked ? '，未擁有' : ''}${worn ? '，穿著中' : ''}`}
      onPressIn={tapFeedback}
      onPress={() => onPick(item?.itemId ?? null)}
      style={({ pressed }) => [
        styles.tile,
        { maxWidth: columns === 3 ? '31.5%' : '48.5%' },
        pressed && { transform: [{ translateY: 2 }], opacity: 0.92 },
      ]}
    >
      <Image
        source={rarityPlate(item?.rarity ?? 'common')}
        style={StyleSheet.absoluteFill}
        contentFit="fill"
        transition={0}
        accessible={false}
      />
      {selected ? <View style={styles.chosen} /> : null}
      <View style={styles.tileArt}>
        {item ? (
          <ItemArt item={item} cdn={cdn} size={size} />
        ) : slot === 'emote_pack' ? (
          <Image
            source={stickers.clap.image}
            style={{ width: 80, height: 80 }}
            contentFit="contain"
            accessible={false}
          />
        ) : DEFAULT_STILL[slot] ? (
          <Image
            source={DEFAULT_STILL[slot]}
            style={[{ width: 80, height: 80 }, slot === 'avatar' && styles.defaultFace]}
            contentFit="contain"
            accessible={false}
          />
        ) : (
          <Text style={styles.none}>不使用</Text>
        )}
      </View>
      {/* a title already carries its name on the ribbon */}
      {item?.type === 'title' ? null : (
        <Text style={styles.tileName} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
          {label}
        </Text>
      )}
      {locked ? (
        <View style={styles.price}>
          {item.price && item.currency ? (
            <>
              <ResourceIcon kind={item.currency} size={18} />
              <Text style={styles.priceText}>{item.price.toLocaleString('zh-TW')}</Text>
            </>
          ) : (
            <Text style={styles.priceText} numberOfLines={1}>
              {source || '限定'}
            </Text>
          )}
        </View>
      ) : null}
      {worn ? <LeanTag text="穿著中" tone="green" size={13} style={styles.worn} /> : null}
      {locked ? (
        <View style={styles.lock}>
          <Icon name="lock" size={22} color="#FFE27A" />
        </View>
      ) : null}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  mid: { alignSelf: 'center' },
  // a solid shelf over the arena; its foot stays clear of the gold tab that rises out of the bar below
  dock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginHorizontal: -space.lg,
    marginVertical: -space.sm,
    paddingHorizontal: space.lg,
    paddingTop: 12,
    paddingBottom: 26,
    backgroundColor: '#0B1B5E',
    borderTopWidth: 3,
    borderTopColor: '#4A78EC',
  },
  save: { minWidth: 128, alignSelf: 'center' },
  dockName: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 22, lineHeight: 30 },
  dockNote: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 15, lineHeight: 21 },
  tools: { flexDirection: 'row', gap: 8, paddingHorizontal: SHORT ? 0 : 14, paddingTop: SHORT ? 0 : 10 },
  slots: { paddingHorizontal: 10, paddingVertical: 8 },
  grid: { gap: 10, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 20 },
  empty: { color: '#DCE6FF', fontFamily: DISPLAY_FONT, fontSize: 18, textAlign: 'center', paddingTop: 30 },
  tile: { flex: 1, minHeight: 128, paddingTop: 8, paddingBottom: 13, paddingHorizontal: 7, alignItems: 'center' },
  tileArt: { flex: 1, alignSelf: 'stretch', minHeight: 84, alignItems: 'center', justifyContent: 'center' },
  chosen: {
    position: 'absolute',
    left: 3,
    right: 3,
    top: 3,
    bottom: 6,
    borderWidth: 4,
    borderColor: '#FFFFFF',
    borderRadius: 6,
  },
  defaultFace: { borderRadius: 40 },
  none: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 18 },
  tileName: {
    color: '#FFFFFF',
    fontFamily: DISPLAY_FONT,
    fontSize: 15,
    lineHeight: 21,
    textShadowColor: 'rgba(8, 12, 40, 0.75)',
    textShadowRadius: 2,
    textShadowOffset: { width: 0, height: 1 },
  },
  price: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  priceText: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 14, lineHeight: 20 },
  worn: { position: 'absolute', left: 2, top: -5 },
  lock: { position: 'absolute', right: 6, top: 6 },
  preset: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 52 },
  presetName: { flex: 1, color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 18 },
});
