/**
 * 衣櫃 (V7 §10–§12). Opens from the avatar on the home HUD, the student ID and 編輯個人資料. Tap an item to try it
 * on; the preview at the top changes at once and nothing is sent until 套用. Items not owned yet can be tried on
 * too and link to the 造型館; the wardrobe itself never sells. Presets save the current look by item id, and the
 * server checks ownership again whenever one is applied.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BannerPreview } from '../src/components/BannerPreview';
import { previewUri } from '../src/lib/cosmetic-scenes.logic';
import { Image } from 'expo-image';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Chip, EmptyView, ErrorView, SectionTitle, SkeletonRows } from '../src/components/campus';
import {
  CosmeticAvatar,
  CosmeticImage,
  CosmeticNameplate,
  CosmeticTitleIcon,
  hasNameplate,
} from '../src/components/cosmetics';
import { Hero } from '../src/components/lobby';
import { HomePaletteContext, useScheme } from '../src/theme';
import { homeThemePalette } from '../src/lib/theme.logic';
import { useHomeThemes, useItemArt } from '../src/lib/cosmetics';
import { Sheet, Tag } from '../src/components/game';
import { Icon } from '../src/components/icons';
import { Banner, Body, Button, Card, Screen } from '../src/components/ui';
import { api, errorText } from '../src/lib/api';
import { isArtType, type EquipmentArt } from '../src/lib/cosmetics.logic';
import {
  collectionText,
  outfitChanges,
  slotItems,
  tryOnOutfit,
  unownedTried,
  type Wardrobe,
  type WardrobeItem,
} from '../src/lib/experience';
import { AVATAR_DEFAULT } from '../src/lib/brand-art';
import { cue } from '../src/lib/feedback';
import { useSession } from '../src/state/session';
import { font, makeThemedStyles, radius, space, usePalette } from '../src/theme';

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
  const palette = usePalette();
  const styles = useStyles();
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
  const scheme = useScheme();
  const themes = useHomeThemes();
  const [choosing, choose] = useState(false);
  const [ownedOnly, only] = useState(false);
  const [slot, setSlot] = useState<string | null>(null);
  const [trying, setTrying] = useState<Record<string, string | null>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success' | 'info'; text: string } | null>(null);
  const current =
    slot ?? (category === 'home_theme' && w?.slots.includes(category) ? category : w?.slots[0]) ?? 'avatar';

  const look = useMemo(() => (w ? tryOnOutfit(w.equipped, trying) : {}), [w, trying]);
  // a nameplate being tried on needs its slices, which only the item's own art carries
  const triedPlate = w && look.nameplate && look.nameplate !== w.equipped.nameplate ? look.nameplate : null;
  const banner = useItemArt(current === 'vs_banner' ? (look.vs_banner ?? null) : null);
  const plateArt = useItemArt(triedPlate);
  const art: EquipmentArt = useMemo(() => {
    const out: EquipmentArt = { cdn: w?.cdn ?? plateArt.data?.cdn };
    if (!w) return out;
    for (const [s, id] of Object.entries(look)) {
      const item = id ? w.items.find((i) => i.itemId === id) : undefined;
      if (
        item &&
        (s === 'avatar' ||
          s === 'frame' ||
          s === 'nameplate' ||
          s === 'title' ||
          s === 'vs_banner' ||
          s === 'home_theme')
      ) {
        // worn: its equipped pictures; tried on: the tapped item's art, else its list pictures
        const worn = w.equipped[s] === id ? w.equippedArt?.[s] : undefined;
        const tried = s === 'nameplate' && id === triedPlate ? (plateArt.data?.art ?? undefined) : undefined;
        out[s] = { itemId: item.itemId, assetId: item.assetId, name: item.name, art: worn ?? tried ?? item.art };
      }
    }
    return out;
  }, [look, w, triedPlate, plateArt.data]);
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
    if (!Object.keys(changes).length) return;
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
    if (!w) return;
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

  const selection = themes.data?.enabled
    ? themes.data.themes.find((t) => !!t.assetId && t.assetId === art.home_theme?.assetId)
    : undefined;
  const colors = selection
    ? homeThemePalette(selection.manifest.fallback_theme_id, selection.manifest.color_tokens)
    : null;
  const items = slotItems(w, current).filter((i) => !ownedOnly || i.owned);
  const shown = items.length > 0 || ownedOnly;
  const titleName = art.title?.name;

  return (
    <Screen
      footer={
        <View style={{ gap: space.sm }}>
          {toBuy.length > 0 && (
            <Button
              label={`前往造型館（${toBuy.length} 件還沒擁有）`}
              kind="secondary"
              onPress={() =>
                router.push({ pathname: '/shop', params: { item: toBuy[0]!.itemId, category: toBuy[0]!.type } })
              }
            />
          )}
          <Button
            label={
              Object.keys(changes).length ? '套用這套造型' : dirty ? '試穿中（未擁有的不能套用）' : '點下面的造型試穿'
            }
            icon="check"
            busy={busy === 'apply'}
            disabled={!Object.keys(changes).length}
            onPress={() => void apply()}
          />
        </View>
      }
    >
      {msg && <Banner kind={msg.kind} text={msg.text} />}
      {current === 'vs_banner' ? (
        <BannerPreview
          outfit={art}
          uri={previewUri('vs_banner', banner.data?.art ?? art.vs_banner?.art, banner.data?.cdn ?? art.cdn)}
          name={me?.nickname ?? '玩家'}
        />
      ) : current === 'home_theme' ? (
        <HomePaletteContext.Provider value={colors}>
          <View style={{ padding: 12, borderRadius: 16, backgroundColor: colors?.floor ?? palette.floor }}>
            <Hero
              night={selection ? selection.manifest.fallback_theme_id === 'minimal-dark' : scheme === 'dark'}
              preview
            />
          </View>
        </HomePaletteContext.Provider>
      ) : (
        <Card style={styles.stage}>
          <CosmeticAvatar
            size={120}
            outfit={art}
            fallback={
              <Image
                source={AVATAR_DEFAULT}
                style={{ width: 120, height: 120, borderRadius: 60 }}
                contentFit="cover"
                accessible={false}
              />
            }
          />
          <View style={{ width: '100%', gap: space.xs, alignItems: 'center' }}>
            <CosmeticNameplate
              art={art.nameplate?.art}
              cdn={art.cdn}
              name={me?.nickname ?? '玩家'}
              title={titleName}
              titleIcon={<CosmeticTitleIcon slot={art.title} cdn={art.cdn} size={12} />}
            />
            {!hasNameplate(art.nameplate?.art, art.cdn) ? <Text style={styles.name}>{me?.nickname}</Text> : null}
            {titleName ? (
              <Tag text={titleName} tone="gold" icon={<CosmeticTitleIcon slot={art.title} cdn={art.cdn} />} />
            ) : null}
          </View>
          {dirty ? (
            <Button label="不試了，換回原本的" kind="quiet" compact onPress={() => setTrying({})} />
          ) : (
            <Body muted small>
              試穿只有你看得到，按「套用」才會換上。
            </Body>
          )}
        </Card>
      )}

      {w.collection.byType.length > 0 && (
        <View style={styles.progressRow} accessible accessibilityLabel="收藏進度">
          {w.collection.byType.map((c) => (
            <View key={c.type} style={styles.progress}>
              <Text style={styles.progressNum}>{collectionText(c)}</Text>
              <Text style={styles.progressLabel}>{SLOT_LABEL[c.type] ?? c.type}</Text>
            </View>
          ))}
        </View>
      )}

      <View style={styles.chips}>
        <View style={{ flexGrow: 1 }}>
          <Button kind="secondary" label={SLOT_LABEL[current] ?? current} icon="grid" onPress={() => choose(true)} />
        </View>
        <Chip label="已擁有" selected={ownedOnly} onPress={() => only((x) => !x)} />
      </View>
      <Sheet visible={choosing} title="選擇造型部位" onClose={() => choose(false)}>
        {w.slots.map((s) => (
          <Button
            key={s}
            kind={s === current ? 'primary' : 'quiet'}
            label={SLOT_LABEL[s] ?? s}
            onPress={() => {
              setSlot(s);
              choose(false);
            }}
          />
        ))}
      </Sheet>
      {ownedOnly && items.length === 0 ? <EmptyView text="這個部位還沒有收藏，仍可使用預設造型。" /> : null}
      {!shown ? (
        <EmptyView text="這個部位目前沒有其他造型。" />
      ) : (
        <View style={styles.grid}>
          <SlotTile
            label="預設"
            selected={!look[current]}
            onPress={() => setTrying((t) => ({ ...t, [current]: null }))}
          />
          {items.map((i) => (
            <ItemTile
              key={i.itemId}
              item={i}
              selected={look[current] === i.itemId}
              equipped={w.equipped[current] === i.itemId}
              cdn={w.cdn}
              onPress={() => setTrying((t) => ({ ...t, [current]: i.itemId }))}
            />
          ))}
        </View>
      )}

      {w.collection.sets.length > 0 && (
        <>
          <SectionTitle>系列收藏</SectionTitle>
          {w.collection.sets.map((c) => (
            <View key={c.setId} style={styles.setRow}>
              <Text style={styles.setName} numberOfLines={1}>
                {c.name}
              </Text>
              <Text style={styles.progressNum}>{collectionText(c)}</Text>
            </View>
          ))}
        </>
      )}

      {w.presetLimit > 0 && (
        <>
          <SectionTitle>我的造型組合</SectionTitle>
          {Array.from({ length: w.presetLimit }, (_, k) => k + 1).map((n) => {
            const p = w.presets.find((x) => x.presetNo === n);
            return (
              <View key={n} style={styles.setRow}>
                <Text style={styles.setName}>{p ? p.name : `空位 ${n}`}</Text>
                {p ? (
                  <>
                    <Button
                      label="套用"
                      kind="secondary"
                      compact
                      busy={busy === `apply:${n}`}
                      onPress={() => void applyPreset(n)}
                    />
                    <Button
                      label="刪除"
                      kind="quiet"
                      compact
                      busy={busy === `del:${n}`}
                      onPress={() => void deletePreset(n)}
                    />
                  </>
                ) : null}
                <Button
                  label={p ? '覆蓋' : '存目前造型'}
                  kind="quiet"
                  compact
                  busy={busy === `save:${n}`}
                  onPress={() => void savePreset(n)}
                />
              </View>
            );
          })}
        </>
      )}
    </Screen>
  );
}

function SlotTile({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  const styles = useStyles();
  const palette = usePalette();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={`試穿${label}`}
      style={[styles.tile, selected && styles.tileOn]}
    >
      <Icon name="refresh" size={28} color={palette.inkSoft} />
      <Text style={styles.tileName}>{label}</Text>
    </Pressable>
  );
}

function ItemTile({
  item,
  selected,
  equipped,
  cdn,
  onPress,
}: {
  item: WardrobeItem;
  selected: boolean;
  equipped: boolean;
  cdn?: string;
  onPress: () => void;
}) {
  const styles = useStyles();
  const palette = usePalette();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={`試穿${item.name}${item.owned ? '' : '，還沒擁有'}`}
      style={[styles.tile, selected && styles.tileOn, !item.owned && styles.tileLocked]}
    >
      <View style={styles.art}>
        <Icon name="star" size={24} color={palette.navy} />
        {isArtType(item.type) && <CosmeticImage type={item.type} assetId={item.assetId} art={item.art} cdn={cdn} />}
      </View>
      <Text style={styles.tileName} numberOfLines={2}>
        {item.name}
      </Text>
      {equipped ? (
        <Tag text="穿著中" tone="green" />
      ) : !item.owned ? (
        <Tag text={item.price ? '於造型館購買取得' : '未擁有'} tone="navy" />
      ) : null}
    </Pressable>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    stage: { alignItems: 'center', gap: space.md, paddingVertical: space.lg, borderRadius: radius.lg },
    name: { color: palette.ink, fontSize: font.title, fontWeight: '800' },
    progressRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    progress: {
      flexGrow: 1,
      minWidth: 72,
      alignItems: 'center',
      paddingVertical: space.sm,
      borderRadius: radius.md,
      backgroundColor: palette.navySoft,
    },
    progressNum: { color: palette.ink, fontWeight: '800', fontSize: font.body, fontVariant: ['tabular-nums'] },
    progressLabel: { color: palette.inkSoft, fontSize: font.caption },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    tile: {
      width: '31%',
      flexGrow: 1,
      maxWidth: '33%',
      minHeight: 132,
      padding: space.sm,
      gap: space.xs,
      alignItems: 'center',
      borderRadius: radius.tile,
      borderWidth: 2,
      borderColor: palette.line,
      backgroundColor: palette.plaster,
    },
    tileOn: { borderColor: palette.buzzer },
    tileLocked: { opacity: 0.75 },
    art: {
      width: 64,
      height: 64,
      borderRadius: radius.md,
      backgroundColor: palette.navySoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    tileName: { color: palette.ink, fontSize: font.small, fontWeight: '700', textAlign: 'center' },
    setRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.xs },
    setName: { flex: 1, color: palette.ink, fontSize: font.body },
  }),
);
