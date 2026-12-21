/**
 * 造型館 (docs/UI_REBRAND_GUIDE.md §造型館): cosmetics only, never affects winning. Editorial layout: a clean header
 * with the wallet, two quiet rewarded-ad tiles (daily 汪鑽, free 柯基幣), the 儲值與禮包 entry, then the shelf by
 * category (頭像 / 頭像框 / 個人名牌 / 稱號 / 表情包 / 組合包 first). Item prices come from a server quote and are
 * confirmed before charging. Platform purchases live on the store page (app/store.tsx).
 *
 * V7 §8/§11: tapping a price first asks 購買 or 預覽. 預覽 shows the item on the player's current look without
 * changing what is equipped; after a purchase the player is offered to wear it straight away. The rotating shelves
 * at the top only choose which catalog items to feature; prices, availability and ownership stay the catalog's.
 */
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Hero } from '../../src/components/lobby';
import { HomePaletteContext } from '../../src/theme';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { CosmeticAvatar, CosmeticImage, CosmeticNameplate, hasNameplate } from '../../src/components/cosmetics';
import { BannerPreview } from '../../src/components/BannerPreview';
import { EmptyView, ErrorView, SectionTitle, SkeletonRows } from '../../src/components/campus';
import { CostLine, Dialog, Sheet, Tag } from '../../src/components/game';
import { Icon, ResourceIcon, type IconName } from '../../src/components/icons';
import { LinkAccountButtons } from '../../src/components/LinkAccountButtons';
import { AdRewardButton } from '../../src/components/liveops';
import { Banner, Body, Button, Card, Screen } from '../../src/components/ui';
import {
  prefetchListArt,
  useCosmeticEquipment,
  useHomeThemes,
  useItemArt,
  usePrefetchSettings,
} from '../../src/lib/cosmetics';
import { homeThemePalette } from '../../src/lib/theme.logic';
import { isArtType, pickArt } from '../../src/lib/cosmetics.logic';
import { bundledArt } from '../../src/lib/cosmetics-bundled';
import { cue } from '../../src/lib/feedback';
import { endsInText, rotationShelves, type Rotation } from '../../src/lib/experience';
import { api, ApiError, errorText, newKey } from '../../src/lib/api';
import { PURCHASE_OUTCOME_UNKNOWN_TEXT, purchaseOutcomeUnknown } from '../../src/lib/errors.logic';
import { useLiveOps } from '../../src/lib/liveops';
import { applyShopPurchase, catalogPath, shopCatalogOptions, type Shop } from '../../src/lib/shop-catalog-query';
import { LINK_TO_BUY } from '../../src/lib/link-reminder.logic';
import { SceneBackdrop } from '../../src/components/cosmetic-scenes';
import { PlaySprite } from '../../src/components/play-feedback';
import { packStickers, previewUri, spriteOf, WHERE_SHOWN } from '../../src/lib/cosmetic-scenes.logic';
import {
  acquisitionText,
  catalogSections,
  lowBalanceRoute,
  priceState,
  shortfall,
} from '../../src/lib/shop-sections.logic';
import { Image } from 'expo-image';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import { DISPLAY_FONT, font, usePalette, makeThemedStyles, radius, space } from '../../src/theme';

/** Cosmetic slots (DB item_type) → zh-TW label and a placeholder mark until licensed art ships (T06-04). */
const TYPES: Record<string, { label: string; icon: IconName }> = {
  home_theme: { label: '首頁主題', icon: 'grid' },
  avatar: { label: '頭像', icon: 'idcard' },
  frame: { label: '頭像框', icon: 'grid' },
  nameplate: { label: '個人名牌', icon: 'pin' },
  profile_background: { label: '個人背景', icon: 'grid' },
  battle_background: { label: '對戰背景', icon: 'flag' },
  vs_banner: { label: 'VS 橫幅', icon: 'flag' },
  answer_effect: { label: '答題演出', icon: 'sparkle' },
  victory_animation: { label: '勝利動畫', icon: 'trophy' },
  emote_pack: { label: '表情包', icon: 'chat' },
  title: { label: '稱號', icon: 'medal' },
  bundle: { label: '組合包', icon: 'star' },
};
/** The six 造型館 categories come first, in this order; other slots follow. */
const CATEGORY_ORDER = ['avatar', 'frame', 'nameplate', 'title', 'emote_pack', 'bundle', 'home_theme'];
const byCategory = (a: string, b: string) => {
  const ia = CATEGORY_ORDER.indexOf(a);
  const ib = CATEGORY_ORDER.indexOf(b);
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
};
const RARITY: Record<string, { label: string; tone: 'navy' | 'corgi' | 'green' | 'red' | 'gold' }> = {
  common: { label: '一般', tone: 'navy' },
  rare: { label: '稀有', tone: 'green' },
  epic: { label: '史詩', tone: 'red' },
  legendary: { label: '傳說', tone: 'gold' },
};

export default function ShopScreen() {
  const palette = usePalette();
  const styles = useStyles();
  const disp = useDisplay((x) => x.display);
  const names = disp.resources.displayNames;
  const qc = useQueryClient();
  const router = useRouter();
  const liveops = useLiveOps();
  const me = useSession((s) => s.me);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success' | 'info'; text: string } | null>(null);
  const [confirm, setConfirm] = useState<{
    quoteId: string;
    name: string;
    type: string;
    price: number;
    currency: 'coins' | 'gems';
    key: string;
    item: Shop['items'][number];
    /** the last confirm got no definite answer; confirming again reuses `key` */
    unsure?: boolean;
  } | null>(null);
  // V7: the 購買／預覽 choice shown before anything is quoted, and the "wear it now?" offer after a purchase
  const [choice, setChoice] = useState<Shop['items'][number] | null>(null);
  const [bought, setBought] = useState<Shop['items'][number] | null>(null);
  const params = useLocalSearchParams<{ item?: string; category?: string }>();
  const outfit = useCosmeticEquipment();
  const themes = useHomeThemes();
  const [previewId, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [ownedOnly, setOwnedOnly] = useState(false);
  const [choosing, choose] = useState(false);
  const [type, setType] = useState<string | null>(null);
  useEffect(() => {
    if (params.category === 'home_theme') {
      setType('home_theme');
      router.setParams({ category: undefined });
    }
  }, [params.category, router]);
  const [needLink, setNeedLink] = useState(false);
  // Reuse only the next page, including a pending request, for the same player and cursor.
  const ahead = useRef<{ user: string; path: string; expires: number; request: Promise<Shop> } | null>(null);
  const catalogOptions = shopCatalogOptions(me?.userId, type, async (path, signal) => {
    const page = ahead.current;
    if (page && page.user === me?.userId && page.path === path && page.expires > Date.now()) {
      ahead.current = null;
      try {
        return await page.request;
      } catch {
        signal.throwIfAborted?.();
      }
    }
    return api<Shop>(path, { signal });
  });
  const catalogKey = catalogOptions.queryKey;
  const shop = useInfiniteQuery(catalogOptions);
  const firstPage = shop.data?.pages[0];
  const types = [...(firstPage?.types ?? [])].sort(byCategory);
  const items = (shop.data?.pages.flatMap((page) => page.items) ?? []).filter(
    (i) => i.type !== 'home_theme' || (themes.data?.enabled && themes.data.themes.some((t) => t.assetId === i.assetId)),
  );
  const preview = items.find((item) => item.itemId === previewId);
  const rotation = useQuery({
    queryKey: ['shop', 'rotation', me?.userId],
    queryFn: ({ signal }) => api<Rotation>('/v1/shop/rotation', { signal }),
    enabled: !!me?.userId,
    staleTime: 60_000,
  });
  const shelves = rotationShelves(rotation.data, items);
  const permanent = items.filter(
    (i) =>
      i.shopSection !== 'EVENT' &&
      i.shopSection !== 'BUNDLE' &&
      (i.shopSection !== 'ROTATION' || !rotation.data?.enabled || i.owned),
  );

  const shown = ownedOnly ? permanent.filter((i) => i.owned) : permanent;
  const cdn = shop.data?.pages.find((p) => p.cdn)?.cdn;
  // tapped item: its detail and equipped pictures (ASSET-09), loaded only now
  const previewArt = useItemArt(previewId, !!preview && isArtType(preview.type));
  const tapped = previewArt.data?.art ?? undefined;
  // fetch the next page's list pictures ahead only when the server and the player allow it (§6.3)
  const prefetch = usePrefetchSettings();
  const lastPage = shop.data?.pages[shop.data.pages.length - 1];
  const nextCursor = lastPage?.nextCursor ?? null;
  useEffect(() => {
    if (!nextCursor || !lastPage || !me?.userId) return;
    const allow = { serverAllows: lastPage.prefetchNextPage === true, ...prefetch };
    if (!allow.serverAllows || !allow.prefetchArt || allow.lowDataMode) return;
    const ctrl = new AbortController();
    const path = catalogPath(type, nextCursor);
    const request = api<Shop>(path, { signal: ctrl.signal });
    ahead.current = { user: me.userId, path, expires: Date.now() + 30000, request };
    request.then((next) => prefetchListArt(next.items, next.cdn, allow)).catch(() => undefined);
    return () => {
      if (ahead.current?.request === request) ahead.current = null;
      ctrl.abort();
    };
  }, [
    me?.userId,
    nextCursor?.releaseId,
    nextCursor?.sort,
    nextCursor?.itemId,
    lastPage?.prefetchNextPage,
    type,
    prefetch.prefetchArt,
    prefetch.lowDataMode,
  ]); // eslint-disable-line react-hooks/exhaustive-deps
  // opened from the wardrobe with an item: show its preview once the catalog has it
  useEffect(() => {
    if (params.item && items.some((i) => i.itemId === params.item)) setPreview(params.item);
  }, [params.item, items.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = !!firstPage?.purchasesEnabled;
  const isSelectedTheme = (item: Shop['items'][number]) =>
    item.type === 'home_theme' && !!item.assetId && outfit.data?.home_theme?.assetId === item.assetId;

  const refreshChangedOffer = (userId?: string) => {
    setPreview(null);
    if (userId) void qc.invalidateQueries({ queryKey: ['shop', 'catalog', userId] });
    void qc.invalidateQueries({ queryKey: ['home-themes'] });
  };

  const quote = async (i: Shop['items'][number]) => {
    // guests buy with 柯基幣 only; 汪鑽 items need a linked account (Owner guest rules 2 and 6, 2026-12-11)
    if (me?.isGuest && i.currency === 'gems') return setNeedLink(true);
    setBusy(i.itemId);
    try {
      const q = await api<{ quoteId: string; price: number; currency: 'coins' | 'gems' }>('/v1/shop/quotes', {
        method: 'POST',
        body: { itemId: i.itemId, ...(i.type === 'home_theme' && { themeAssetId: i.assetId }) },
      });
      setConfirm({ ...q, name: i.name, type: i.type, key: newKey(), item: i });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'PRICE_CHANGED') refreshChangedOffer(me?.userId);
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };

  const purchase = async () => {
    if (!confirm || !me?.userId) return;
    const buyer = me.userId;
    setBusy('confirm');
    try {
      const result = await api<{ granted: string[] }>('/v1/shop/purchases', {
        method: 'POST',
        body: { quoteId: confirm.quoteId },
        idempotencyKey: confirm.key,
      });
      // charged: the key is spent, so the sheet closes whatever happens next
      setConfirm(null);
      if (useSession.getState().me?.userId !== buyer) return;
      cue('purchase');
      setMsg({ kind: 'success', text: `買到了「${confirm.name}」。` });
      ahead.current = null;
      await applyShopPurchase(qc, buyer, result.granted);
      void qc.invalidateQueries({ queryKey: ['wardrobe', buyer] });
      // a bundle has no slot of its own; anything else can be worn straight away
      if (confirm.type !== 'bundle') setBought({ ...confirm.item, owned: true });
    } catch (e) {
      if (e instanceof ApiError && purchaseOutcomeUnknown(e.code, e.status, e.details)) {
        // keep the quote and its Idempotency-Key: confirming again replays the same purchase, never a second charge
        setConfirm((c) => (c ? { ...c, unsure: true } : c));
        return;
      }
      if (e instanceof ApiError && e.code === 'PRICE_CHANGED') refreshChangedOffer(me?.userId);
      setMsg({ kind: 'error', text: errorText(e) });
      setConfirm(null);
    } finally {
      setBusy(null);
    }
  };

  const equip = async (i: Shop['items'][number] | null) => {
    const buyer = me?.userId;
    if (!buyer) return;
    setBusy(i?.itemId ?? 'clear-home-theme');
    try {
      await api('/v1/me/equipment', {
        method: 'POST',
        body: { slot: i?.type ?? 'home_theme', itemId: i?.itemId ?? null },
      });
      if (useSession.getState().me?.userId !== buyer) return;
      cue('equip');
      await qc.invalidateQueries({ queryKey: ['equipment', buyer], exact: true });
      setMsg({ kind: 'success', text: i ? `已裝備「${i.name}」。` : '已恢復預設首頁主題。' });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };

  const balance = confirm && me?.wallet ? me.wallet[confirm.currency] : undefined;
  const wallet = me?.wallet;

  return (
    <Screen edges={[]}>
      <View style={styles.head}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.sign}>造型館</Text>
          <Text style={styles.signNote}>換上喜歡的造型，帶著它上場。</Text>
        </View>
      </View>
      {wallet ? (
        <View style={styles.walletBar}>
          {(['coins', 'gems'] as const).map((k) => (
            <Pressable
              key={k}
              accessibilityRole="button"
              accessibilityLabel={`${names[k]} ${wallet[k].toLocaleString('zh-TW')}${k === 'gems' ? '，打開儲值' : ''}`}
              onPress={k === 'gems' ? () => router.push('/store') : undefined}
              style={styles.walletCell}
            >
              <ResourceIcon kind={k} size={36} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.walletLabel}>{names[k]}</Text>
                <Text style={styles.walletValue} numberOfLines={1} adjustsFontSizeToFit>
                  {wallet[k].toLocaleString('zh-TW')}
                </Text>
              </View>
              {k === 'gems' ? (
                <View style={styles.walletPlus}>
                  <Icon name="plus" size={14} color="#271D0A" strokeWidth={3} />
                </View>
              ) : null}
            </Pressable>
          ))}
        </View>
      ) : null}
      <View style={styles.bento}>
        <Card style={styles.tile}>
          <Text style={styles.kicker}>每日{names.gems}</Text>
          <AdRewardButton liveops={liveops.data} which="shopDailyGems" onMessage={setMsg} />
        </Card>
        <Card style={styles.tile}>
          <Text style={styles.kicker}>免費{names.coins}</Text>
          <AdRewardButton liveops={liveops.data} which="shopFreeCoins" onMessage={setMsg} />
        </Card>
      </View>
      <Card style={styles.storeEntry} onPress={() => router.push('/store')} label="打開儲值與禮包">
        <ResourceIcon kind="gems" size={28} />
        <View style={{ flex: 1 }}>
          <Text style={styles.itemName}>儲值與禮包</Text>
          <Body muted small>
            破冰首儲包、俱樂部月卡、{names.gems}組合
          </Body>
        </View>
        <Icon name="chevron" size={18} color={palette.inkSoft} />
      </Card>
      {msg && <Banner kind={msg.kind} text={msg.text} />}
      {shop.data && !open && <Banner kind="info" text="購買尚未開放，先逛逛；已擁有的造型可以照常裝備。" />}

      {shelves.map((shelf) => (
        <View key={shelf.key} style={{ gap: space.sm }}>
          <View style={styles.shelfHead}>
            <SectionTitle>{shelf.title}</SectionTitle>
            <Text style={styles.signNote}>{endsInText(shelf.endsAt, Date.now())}</Text>
          </View>
          <View style={styles.shelf}>
            {shelf.items.map((i) => (
              <Pressable
                key={i.itemId}
                style={styles.featured}
                accessibilityRole="button"
                accessibilityLabel={`${i.name}，${i.price ?? ''} ${i.currency ? names[i.currency] : ''}`}
                onPress={() =>
                  i.owned || rotation.data?.owned?.includes(i.itemId) ? setPreview(i.itemId) : setChoice(i)
                }
              >
                <View style={styles.preview}>
                  <Icon name={TYPES[i.type]?.icon ?? 'star'} size={30} color={palette.navy} />
                  {isArtType(i.type) && (
                    <CosmeticImage
                      type={i.type}
                      assetId={i.assetId}
                      art={rotation.data?.art?.[i.itemId] ?? i.art}
                      cdn={rotation.data?.cdn ?? cdn}
                    />
                  )}
                </View>
                <Text style={styles.itemName} numberOfLines={1}>
                  {i.name}
                </Text>
                <ShelfPrice state={priceState(i, rotation.data?.discounts?.[i.itemId], rotation.data?.owned)} />
              </Pressable>
            ))}
          </View>
        </View>
      ))}

      {catalogSections(items)
        .filter((sec) => sec.key === 'event' || sec.key === 'bundle')
        .map((sec) => (
          <View key={sec.key} style={{ gap: space.sm }}>
            <SectionTitle>{sec.title}</SectionTitle>
            <View style={styles.shelf}>
              {sec.items.map((i) => (
                <Pressable
                  key={i.itemId}
                  style={styles.featured}
                  accessibilityRole="button"
                  accessibilityLabel={`${i.name}${i.owned ? '，已擁有' : ''}`}
                  onPress={() => setPreview(i.itemId)}
                >
                  <View style={styles.preview}>
                    <Icon name={TYPES[i.type]?.icon ?? 'star'} size={30} color={palette.navy} />
                    {isArtType(i.type) && <CosmeticImage type={i.type} assetId={i.assetId} art={i.art} cdn={cdn} />}
                  </View>
                  <Text style={styles.itemName} numberOfLines={1}>
                    {i.name}
                  </Text>
                  {i.owned ? (
                    <Tag text="已擁有" tone="green" />
                  ) : i.price && i.currency ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                      <ResourceIcon kind={i.currency} size={16} />
                      <Text style={styles.priceText}>{i.price}</Text>
                    </View>
                  ) : null}
                </Pressable>
              ))}
            </View>
          </View>
        ))}

      {themes.data?.enabled && outfit.data?.home_theme && (
        <Button
          label="恢復預設首頁主題"
          kind="quiet"
          compact
          busy={busy === 'clear-home-theme'}
          onPress={() => void equip(null)}
        />
      )}
      {shop.isLoading ? (
        <SkeletonRows rows={3} />
      ) : shop.error && !firstPage ? (
        <ErrorView text={errorText(shop.error)} onRetry={() => void shop.refetch()} />
      ) : (
        <>
          {
            <>
              <SectionTitle>全部造型</SectionTitle>
              <View style={styles.filterBar}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`造型分類：${type ? (TYPES[type]?.label ?? type) : '全部'}`}
                  onPress={() => choose(true)}
                  style={styles.filterPick}
                >
                  <Icon name={type ? (TYPES[type]?.icon ?? 'grid') : 'grid'} size={18} color={palette.chalk} />
                  <Text style={styles.filterText} numberOfLines={1}>
                    {type ? (TYPES[type]?.label ?? type) : '全部分類'}
                  </Text>
                  <Icon name="chevron" size={14} color={palette.inkSoft} />
                </Pressable>
                <Pressable
                  accessibilityRole="switch"
                  accessibilityState={{ checked: ownedOnly }}
                  accessibilityLabel="只看已擁有"
                  onPress={() => setOwnedOnly((v) => !v)}
                  style={[styles.filterPick, ownedOnly && styles.filterOn]}
                >
                  <Icon name="check" size={16} color={ownedOnly ? '#271D0A' : palette.inkSoft} strokeWidth={3} />
                  <Text style={[styles.filterText, ownedOnly && { color: '#271D0A' }]}>已擁有</Text>
                </Pressable>
              </View>
              <Sheet visible={choosing} title="造型分類" onClose={() => choose(false)}>
                {[null, ...types].map((t) => (
                  <Button
                    key={t ?? '*'}
                    label={t ? (TYPES[t]?.label ?? t) : '全部造型'}
                    kind="quiet"
                    onPress={() => {
                      setType(t);
                      choose(false);
                    }}
                  />
                ))}
              </Sheet>
              {shown.length === 0 && (
                <EmptyView
                  text={ownedOnly ? '這個分類還沒有你擁有的造型。' : '這一格貨架還是空的，之後上架會出現在這裡。'}
                />
              )}
              <View style={styles.shelf}>
                {shown.map((i) => {
                  const t = TYPES[i.type];
                  const r = RARITY[i.rarity];
                  return (
                    <View key={i.itemId} style={styles.item}>
                      <Pressable
                        style={styles.preview}
                        accessibilityRole="button"
                        accessibilityLabel={`試穿${i.name}`}
                        onPress={() => setPreview(i.itemId)}
                      >
                        <Icon name={t?.icon ?? 'star'} size={34} color={palette.navy} />
                        {isArtType(i.type) && <CosmeticImage type={i.type} assetId={i.assetId} art={i.art} cdn={cdn} />}
                        {i.owned ? (
                          <View style={styles.owned}>
                            <Icon name="check" size={12} color={palette.white} strokeWidth={3.5} />
                          </View>
                        ) : null}
                      </Pressable>
                      <Text style={styles.itemName} numberOfLines={2}>
                        {i.name}
                      </Text>
                      <View style={{ flexDirection: 'row', gap: space.xs, flexWrap: 'wrap' }}>
                        <Tag text={t?.label ?? i.type} tone="navy" />
                        {r ? <Tag text={r.label} tone={r.tone} /> : null}
                        {i.owned && !i.isDefault ? <Tag text="已擁有" tone="green" /> : null}
                      </View>
                      <View style={{ flex: 1 }} />
                      {isSelectedTheme(i) ? (
                        <Tag text="使用中" tone="green" />
                      ) : i.owned ? (
                        <Button
                          label="裝備"
                          kind="secondary"
                          compact
                          busy={busy === i.itemId}
                          onPress={() => void equip(i)}
                        />
                      ) : i.price && i.currency ? (
                        <PriceButton
                          kind={i.currency}
                          label={`${i.price}`}
                          a11y={`用 ${i.price} 個${names[i.currency]}購買「${i.name}」`}
                          disabled={!open || busy === i.itemId}
                          onPress={() => setChoice(i)}
                        />
                      ) : i.unlockOnly ? (
                        <Text style={styles.notForSale}>{acquisitionText(i.acquisition) || '非賣品'}</Text>
                      ) : (
                        <Text style={styles.notForSale}>非賣品</Text>
                      )}
                    </View>
                  );
                })}
              </View>
            </>
          }
          {shop.isFetchNextPageError ? (
            <ErrorView
              text={errorText(shop.error)}
              onRetry={() => void qc.resetQueries({ queryKey: catalogKey, exact: true })}
            />
          ) : shop.hasNextPage ? (
            <Button
              label="載入更多造型"
              kind="secondary"
              busy={shop.isFetchingNextPage}
              onPress={() => void shop.fetchNextPage()}
            />
          ) : null}
        </>
      )}

      <Sheet visible={!!preview && !confirm} onClose={() => setPreview(null)} title={preview?.name ?? '試穿'}>
        {preview && (
          <>
            <View style={styles.tryOn}>
              {preview.type === 'home_theme' ? (
                <View style={{ width: '100%', gap: space.sm }}>
                  {themes.data?.themes
                    .filter((t) => t.assetId === preview.assetId)
                    .map((t) => {
                      const colors = homeThemePalette(t.manifest.fallback_theme_id, t.manifest.color_tokens);
                      return (
                        <View
                          key={t.themeId}
                          style={{ padding: space.lg, backgroundColor: colors.floor, borderRadius: radius.md }}
                        >
                          <HomePaletteContext.Provider value={colors}>
                            <Hero night={t.manifest.fallback_theme_id === 'minimal-dark'} preview />
                          </HomePaletteContext.Provider>
                        </View>
                      );
                    })}
                </View>
              ) : preview.type === 'nameplate' ? (
                <>
                  <CosmeticNameplate
                    art={tapped}
                    cdn={previewArt.data?.cdn}
                    name={me?.nickname ?? '玩家'}
                    title={outfit.data?.title?.name}
                  />
                  {!hasNameplate(tapped, previewArt.data?.cdn) && <Text style={styles.itemName}>{me?.nickname}</Text>}
                </>
              ) : preview.type === 'avatar' || preview.type === 'frame' ? (
                <View
                  style={{
                    width: '100%',
                    aspectRatio: 2,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: 14,
                    overflow: 'hidden',
                  }}
                >
                  <Image
                    source={
                      preview.rarity.toLowerCase() === 'legendary'
                        ? require('../../assets/p0/shop-legendary-stage.webp')
                        : require('../../assets/p0/shop-featured-stage.webp')
                    }
                    style={StyleSheet.absoluteFill}
                    accessible={false}
                  />
                  <View style={{ top: '-6%' }}>
                    <CosmeticAvatar
                      size={88}
                      outfit={{
                        ...outfit.data,
                        cdn: outfit.data?.cdn ?? previewArt.data?.cdn,
                        ...(preview.assetId && {
                          [preview.type]: {
                            itemId: preview.itemId,
                            assetId: preview.assetId,
                            name: preview.name,
                            art: tapped ?? preview.art,
                          },
                        }),
                      }}
                      fallback={<Icon name="idcard" size={50} color={palette.navy} />}
                    />
                  </View>
                </View>
              ) : preview.type === 'title' &&
                (preview.assetId || tapped) &&
                (pickArt('title', 'detail', tapped ?? preview.art, previewArt.data?.cdn ?? cdn) ||
                  bundledArt(preview.assetId, ['icon'])) ? (
                // ASSET-15: the title's own icon (detail size) with its name under it
                <View style={{ alignItems: 'center', gap: space.xs }}>
                  <View style={{ width: 96, height: 96 }}>
                    <CosmeticImage
                      type="title"
                      assetId={preview.assetId}
                      art={tapped ?? preview.art}
                      cdn={previewArt.data?.cdn ?? cdn}
                      use="detail"
                    />
                  </View>
                  <Text style={styles.itemName}>{preview.name}</Text>
                </View>
              ) : preview.type === 'profile_background' || preview.type === 'battle_background' ? (
                // combined try-on: the background behind the player's current avatar
                <View style={styles.scenePreview}>
                  <SceneBackdrop
                    uri={previewUri(preview.type, tapped ?? preview.art, previewArt.data?.cdn ?? cdn)}
                    scrim={0.15}
                  />
                  <CosmeticAvatar
                    size={88}
                    outfit={outfit.data}
                    fallback={<Icon name="idcard" size={40} color={palette.navy} />}
                  />
                  <Text style={styles.sceneName}>{me?.nickname ?? '玩家'}</Text>
                </View>
              ) : preview.type === 'answer_effect' || preview.type === 'victory_animation' ? (
                (() => {
                  const sp = spriteOf(
                    preview.type,
                    tapped ? { assetId: preview.assetId ?? '', name: preview.name, art: tapped } : undefined,
                    previewArt.data?.cdn ?? cdn,
                  );
                  return sp ? (
                    <PlaySprite
                      key={sp.sheet}
                      kind={preview.type === 'answer_effect' ? 'spark' : 'victory'}
                      size={160}
                      custom={sp}
                    />
                  ) : (
                    <Icon name={TYPES[preview.type]?.icon ?? 'star'} size={50} color={palette.navy} />
                  );
                })()
              ) : preview.type === 'emote_pack' &&
                Object.keys(
                  packStickers(
                    tapped ? { assetId: '', name: '', art: tapped } : undefined,
                    previewArt.data?.cdn ?? cdn,
                  ),
                ).length ? (
                <View style={styles.stickerGrid}>
                  {Object.entries(
                    packStickers({ assetId: '', name: '', art: tapped! }, previewArt.data?.cdn ?? cdn),
                  ).map(([id, st]) => (
                    <View key={id} style={styles.stickerCell} accessible accessibilityLabel={st.label}>
                      <Image
                        source={{ uri: st.uri, cacheKey: st.uri }}
                        style={{ width: 64, height: 64 }}
                        contentFit="contain"
                      />
                      <Text style={styles.stickerLabel}>{st.label}</Text>
                    </View>
                  ))}
                </View>
              ) : preview.type === 'vs_banner' ? (
                <BannerPreview
                  outfit={outfit.data}
                  name={me?.nickname ?? '玩家'}
                  uri={previewUri(preview.type, tapped ?? preview.art, previewArt.data?.cdn ?? cdn)}
                />
              ) : isArtType(preview.type) &&
                previewUri(preview.type, tapped ?? preview.art, previewArt.data?.cdn ?? cdn) ? (
                <View style={styles.squarePreview}>
                  <CosmeticImage
                    type={preview.type}
                    assetId={preview.assetId}
                    art={tapped ?? preview.art}
                    cdn={previewArt.data?.cdn ?? cdn}
                    use="detail"
                  />
                </View>
              ) : (
                <Icon name={TYPES[preview.type]?.icon ?? 'star'} size={50} color={palette.navy} />
              )}
            </View>
            {WHERE_SHOWN[preview.type as keyof typeof WHERE_SHOWN] ? (
              <Body muted small>{`裝上後出現在：${WHERE_SHOWN[preview.type as keyof typeof WHERE_SHOWN]}`}</Body>
            ) : null}
            {acquisitionText(preview.acquisition) ? (
              <Body muted small>
                {acquisitionText(preview.acquisition)}
              </Body>
            ) : null}
            {preview.owned && !preview.isDefault ? <Tag text="已擁有" tone="green" /> : null}
            {isSelectedTheme(preview) ? (
              <Tag text="使用中" tone="green" />
            ) : preview.owned ? (
              <Button
                label="裝備"
                busy={busy === preview.itemId}
                onPress={() => {
                  void equip(preview);
                  setPreview(null);
                }}
              />
            ) : preview.currency && preview.price && open ? (
              <Button label="購買" icon="store" busy={busy === preview.itemId} onPress={() => void quote(preview)} />
            ) : null}
          </>
        )}
      </Sheet>
      <Sheet visible={!!confirm} onClose={() => setConfirm(null)} title="確定要買？">
        {confirm && (
          <>
            <View style={styles.confirmItem}>
              <View style={styles.preview}>
                <Icon name={TYPES[confirm.type]?.icon ?? 'star'} size={34} color={palette.navy} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.itemName}>{confirm.name}</Text>
                <Body muted small>
                  {TYPES[confirm.type]?.label ?? confirm.type}
                </Body>
              </View>
            </View>
            <CostLine kind={confirm.currency} label={names[confirm.currency]} cost={confirm.price} />
            {confirm.unsure ? <Banner kind="error" text={PURCHASE_OUTCOME_UNKNOWN_TEXT} /> : null}
            {shortfall(balance, confirm.price) > 0 && !confirm.unsure ? (
              <Banner
                kind="warn"
                text={`${names[confirm.currency]}不足`}
                action={{
                  label: lowBalanceRoute(confirm.currency).label,
                  onPress: () => {
                    setConfirm(null);
                    router.push(lowBalanceRoute(confirm.currency).route as never);
                  },
                }}
              />
            ) : null}
            <Button
              label="確認購買"
              busy={busy === 'confirm'}
              disabled={shortfall(balance, confirm.price) > 0 && !confirm.unsure}
              onPress={() => void purchase()}
            />
            <Button label="先不要" kind="quiet" onPress={() => setConfirm(null)} />
          </>
        )}
      </Sheet>

      <Dialog visible={!!choice} onClose={() => setChoice(null)} title={choice?.name ?? ''}>
        {choice && (
          <>
            <Body muted>
              {choice.price} {choice.currency ? names[choice.currency] : ''}・{TYPES[choice.type]?.label ?? choice.type}
            </Body>
            <Button
              label="購買"
              icon="store"
              busy={busy === choice.itemId}
              onPress={() => {
                const i = choice;
                setChoice(null);
                void quote(i);
              }}
            />
            <Button
              label="預覽"
              kind="secondary"
              onPress={() => {
                setPreview(choice.itemId);
                setChoice(null);
              }}
            />
            <Button label="先不要" kind="quiet" onPress={() => setChoice(null)} />
          </>
        )}
      </Dialog>

      <Dialog visible={!!bought} onClose={() => setBought(null)} title="現在穿上嗎？">
        {bought && (
          <>
            <Body>「{bought.name}」已經放進衣櫃了。</Body>
            <Button
              label="穿上"
              icon="check"
              busy={busy === bought.itemId}
              onPress={() => {
                const i = bought;
                setBought(null);
                void equip(i);
              }}
            />
            <Button label="之後再說" kind="quiet" onPress={() => setBought(null)} />
          </>
        )}
      </Dialog>

      <Sheet visible={needLink && !!me?.isGuest} onClose={() => setNeedLink(false)} title="先綁定帳號">
        <Body>{LINK_TO_BUY}</Body>
        <LinkAccountButtons onLinked={() => setNeedLink(false)} />
        <Button label="先不要" kind="quiet" onPress={() => setNeedLink(false)} />
      </Sheet>
    </Screen>
  );
}

/** A price tag on the shelf: the resource icon and the number, printed on a small buzzer plate. */
function PriceButton({
  kind,
  label,
  a11y,
  disabled,
  onPress,
}: {
  kind: 'coins' | 'gems';
  label: string;
  a11y: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  const styles = useStyles();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={{ disabled }}
      style={({ pressed }) => [styles.price, disabled && { opacity: 0.5 }, pressed && styles.pricePressed]}
    >
      <ResourceIcon kind={kind} size={20} />
      <Text style={styles.priceText}>{label}</Text>
    </Pressable>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    walletBar: { flexDirection: 'row', gap: 10 },
    walletCell: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 12,
      paddingHorizontal: 14,
      borderRadius: 18,
      backgroundColor: palette.board,
      borderTopWidth: 2,
      borderTopColor: 'rgba(245,196,81,0.55)',
      borderBottomWidth: 4,
      borderBottomColor: palette.boardDeep,
    },
    walletLabel: { color: palette.boardText, opacity: 0.8, fontSize: font.caption, fontWeight: '800' },
    walletValue: { color: '#FFE7A6', fontFamily: DISPLAY_FONT, fontSize: 24, fontVariant: ['tabular-nums'] },
    walletPlus: {
      width: 24,
      height: 24,
      borderRadius: 12,
      backgroundColor: '#F5C451',
      alignItems: 'center',
      justifyContent: 'center',
    },
    filterBar: { flexDirection: 'row', gap: 10 },
    filterPick: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingVertical: 10,
      paddingHorizontal: 14,
      borderRadius: 14,
      backgroundColor: palette.plaster,
      borderWidth: 1.5,
      borderColor: palette.line,
      borderBottomWidth: 4,
    },
    filterOn: { backgroundColor: '#F5C451', borderColor: '#C8962E' },
    filterText: { color: palette.ink, fontWeight: '800', fontSize: font.body, flexShrink: 1 },
    head: { gap: space.md, paddingVertical: space.sm },
    bento: { flexDirection: 'row', gap: space.sm },
    tile: { flex: 1, gap: space.sm, borderRadius: radius.lg },
    kicker: { color: palette.inkSoft, fontSize: font.caption, fontWeight: '700', letterSpacing: 1 },
    storeEntry: { flexDirection: 'row', alignItems: 'center', gap: space.md, borderRadius: radius.lg },
    sign: { fontSize: font.display, fontWeight: '800', color: palette.ink, letterSpacing: 2 },
    signNote: { color: palette.inkSoft, fontSize: font.small, lineHeight: font.small * 1.5 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    shelf: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    item: {
      width: '48%',
      flexGrow: 1,
      flexBasis: '47%',
      maxWidth: '49%',
      minHeight: 220,
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      padding: space.sm + 2,
      gap: space.xs + 2,
    },
    tryOn: { minHeight: 123, justifyContent: 'center', alignItems: 'center', gap: 4 },
    preview: {
      height: 84,
      minWidth: 84,
      borderRadius: radius.md,
      backgroundColor: palette.navySoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    owned: {
      position: 'absolute',
      top: 6,
      right: 6,
      width: 22,
      height: 22,
      borderRadius: 11,
      backgroundColor: palette.correctFill,
      alignItems: 'center',
      justifyContent: 'center',
    },
    itemName: { color: palette.ink, fontSize: font.body, fontWeight: '800' },
    scenePreview: {
      width: '100%',
      height: 220,
      borderRadius: radius.md,
      overflow: 'hidden',
      alignItems: 'center',
      justifyContent: 'center',
      gap: space.sm,
      backgroundColor: palette.wainscot,
    },
    sceneName: { color: palette.ink, fontSize: font.body, fontWeight: '800' },
    bannerPreview: { width: '100%', aspectRatio: 1200 / 480 },
    squarePreview: { width: 160, height: 160 },
    stickerGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, justifyContent: 'center' },
    stickerCell: { alignItems: 'center', gap: 2, width: 76 },
    stickerLabel: { color: palette.inkSoft, fontSize: font.caption },
    strike: { color: palette.inkSoft, fontSize: font.small, textDecorationLine: 'line-through' },
    notForSale: { color: palette.inkSoft, fontSize: font.small, textAlign: 'center', paddingVertical: space.sm },
    price: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: space.xs,
      minHeight: 44,
      borderRadius: radius.md,
      backgroundColor: palette.plaster,
      borderWidth: 2,
      borderColor: palette.buzzer,
    },
    pricePressed: { opacity: 0.8 },
    priceText: { fontSize: font.lead, fontWeight: '800', color: palette.buzzerDeep },
    confirmItem: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    shelfHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: space.sm },
    featured: {
      width: '31%',
      flexGrow: 1,
      maxWidth: '33%',
      padding: space.sm,
      gap: space.xs,
      alignItems: 'center',
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: palette.plaster,
    },
  }),
);

/** The price corner of a rotation tile: 已擁有, a real discount with the old price struck through, or the price. */
function ShelfPrice({ state }: { state: ReturnType<typeof priceState> }) {
  const styles = useStyles();
  if (state.kind === 'owned') return <Tag text="已擁有" tone="green" />;
  if (state.kind !== 'price') return null;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
      <ResourceIcon kind={state.currency} size={16} />
      <Text style={styles.priceText}>{state.price}</Text>
      {state.originalPrice ? (
        <>
          <Text style={styles.strike} accessibilityLabel={`原價 ${state.originalPrice}`}>
            {state.originalPrice}
          </Text>
          <Tag text={`今日 -${state.pct}%`} tone="red" />
        </>
      ) : null}
    </View>
  );
}
