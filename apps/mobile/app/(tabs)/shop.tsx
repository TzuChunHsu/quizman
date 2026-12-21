/**
 * 造型館 (docs/UI_REBRAND_GUIDE.md §造型館): cosmetics only, never affects winning. Editorial layout: a clean header
 * with the wallet, currently redeemable rewards, 儲值與禮包, then the shelf by
 * category (頭像 / 頭像框 / 個人名牌 / 稱號 / 表情包 / 組合包 first). Item prices come from a server quote and are
 * confirmed before charging. Platform purchases live on the store page (app/store.tsx).
 *
 * V7 §8/§11: tapping a price first asks 購買 or 預覽. 預覽 shows the item on the player's current look without
 * changing what is equipped; after a purchase the player is offered to wear it straight away. The rotating shelves
 * at the top only choose which catalog items to feature; prices, availability and ownership stay the catalog's.
 */
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Hero } from '../../src/components/lobby';
import { HomePaletteContext } from '../../src/theme';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { CosmeticAvatar, CosmeticImage, CosmeticNameplate, hasNameplate } from '../../src/components/cosmetics';
import { BannerPreview } from '../../src/components/BannerPreview';
import { CostLine, Dialog, Sheet, Tag } from '../../src/components/game';
import { ResourceIcon } from '../../src/components/icons';
import { LinkAccountButtons } from '../../src/components/LinkAccountButtons';
import { AdRewardButton } from '../../src/components/liveops';
import { Banner, TransientNotice, Body, Button, Screen } from '../../src/components/ui';
import {
  prefetchListArt,
  useCosmeticEquipment,
  useHomeThemes,
  useItemArt,
  usePrefetchSettings,
} from '../../src/lib/cosmetics';
import { homeThemePalette } from '../../src/lib/theme.logic';
import { isArtType, pickArt } from '../../src/lib/cosmetics.logic';
import { AVATAR_DEFAULT } from '../../src/lib/brand-art';
import { stageChrome as ink } from '../../src/lib/stage-chrome';
import { bundledArt } from '../../src/lib/cosmetics-bundled';
import { cue } from '../../src/lib/feedback';
import { endsInText, rotationShelves, type Rotation } from '../../src/lib/experience';
import { api, ApiError, errorText, newKey } from '../../src/lib/api';
import { PURCHASE_OUTCOME_UNKNOWN_TEXT, purchaseOutcomeUnknown } from '../../src/lib/errors.logic';
import { useLiveOps, usePendingAd } from '../../src/lib/liveops';
import { adButton, canPlayAd, placement } from '../../src/lib/liveops.logic';
import { rewardUnit } from '../../src/lib/rewarded';
import { applyShopPurchase, catalogPath, shopCatalogOptions, type Shop } from '../../src/lib/shop-catalog-query';
import { LINK_TO_BUY } from '../../src/lib/link-reminder.logic';
import { SceneBackdrop } from '../../src/components/cosmetic-scenes';
import { PlaySprite, Pop, useGameplayReduceMotion } from '../../src/components/play-feedback';
import { packStickers, previewUri, spriteOf, WHERE_SHOWN } from '../../src/lib/cosmetic-scenes.logic';
import {
  acquisitionText,
  artworkForPreview,
  catalogSections,
  currencyShelf,
  lowBalanceRoute,
  priceState,
  rotationShelfItems,
  shortfall,
} from '../../src/lib/shop-sections.logic';
import { Image } from 'expo-image';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import { DISPLAY_FONT, font, makeThemedStyles, radius, space } from '../../src/theme';

/** Cosmetic slots (DB item_type) → zh-TW label. */
const TYPES: Record<string, { label: string }> = {
  home_theme: { label: '首頁主題' },
  avatar: { label: '頭像' },
  frame: { label: '頭像框' },
  nameplate: { label: '個人名牌' },
  profile_background: { label: '個人背景' },
  battle_background: { label: '對戰背景' },
  vs_banner: { label: 'VS 橫幅' },
  answer_effect: { label: '答題演出' },
  victory_animation: { label: '勝利動畫' },
  emote_pack: { label: '表情包' },
  title: { label: '稱號' },
  bundle: { label: '組合包' },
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
  const styles = useStyles();
  const disp = useDisplay((x) => x.display);
  const names = disp.resources.displayNames;
  const qc = useQueryClient();
  const router = useRouter();
  const liveops = useLiveOps();
  const pendingGems = usePendingAd('shopDailyGems');
  const pendingCoins = usePendingAd('shopFreeCoins');
  const ads = (
    [
      { which: 'shopDailyGems', pending: pendingGems.data, currency: 'gems' },
      { which: 'shopFreeCoins', pending: pendingCoins.data, currency: 'coins' },
    ] as const
  ).filter(({ which, pending }) => {
    if (pending) return true; // Preserve recovery even when the placement is now disabled.
    return (
      adButton(
        placement(liveops.data, which),
        { coins: names.coins, gems: names.gems, credits: names.play_credit },
        {
          canPlay: canPlayAd(liveops.data?.ads.provider ?? 'none', __DEV__, rewardUnit(which)),
          now: Date.now(),
        },
      ).kind !== 'off'
    );
  });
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
  const [replay, setReplay] = useState(0);
  const reduceMotion = useGameplayReduceMotion();
  const [busy, setBusy] = useState<string | null>(null);
  const [choosing, choose] = useState(false);
  const [currencyFilter, setCurrencyFilter] = useState<'coins' | 'gems' | null>(null);
  const [type, setType] = useState<string | null>(null);
  useEffect(() => {
    if (params.category && Object.hasOwn(TYPES, params.category)) {
      setType(params.category);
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
  const visibleTheme = (i: Shop['items'][number]) =>
    i.type !== 'home_theme' || (!!themes.data?.enabled && themes.data.themes.some((t) => t.assetId === i.assetId));
  const items = (shop.data?.pages.flatMap((page) => page.items) ?? []).filter(visibleTheme);
  const rotation = useQuery({
    queryKey: ['shop', 'rotation', me?.userId],
    queryFn: ({ signal }) => api<Rotation>('/v1/shop/rotation', { signal }),
    enabled: !!me?.userId,
    staleTime: 60_000,
  });
  const shelfItems = rotationShelfItems(items, rotation.data?.items?.filter(visibleTheme), type);
  const selected = shelfItems.find((item) => item.itemId === previewId);
  const preview =
    selected && !selected.owned && rotation.data?.owned?.includes(selected.itemId)
      ? { ...selected, owned: true }
      : selected;
  const visible = currencyShelf(items, currencyFilter);
  const shelves = rotationShelves(rotation.data, [...currencyShelf(shelfItems, currencyFilter)]);
  const catalog = catalogSections(visible);
  const permanent = visible.filter(
    (i) =>
      i.shopSection !== 'EVENT' &&
      i.shopSection !== 'BUNDLE' &&
      (i.shopSection !== 'ROTATION' || !rotation.data?.enabled || i.owned),
  );

  const cdn = shop.data?.pages.find((p) => p.cdn)?.cdn;
  // tapped item: its detail and equipped pictures (ASSET-09), loaded only now
  const previewArt = useItemArt(previewId, !!preview && isArtType(preview.type));
  const rotationArt = previewId ? rotation.data?.art?.[previewId] : undefined;
  const previewCdn = previewArt.data?.cdn ?? (rotationArt ? rotation.data?.cdn : undefined) ?? cdn;
  const tapped = artworkForPreview(previewArt.data?.art ?? undefined, rotationArt ?? preview?.art);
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
  const deepLinkedItemFound = !!params.item && shelfItems.some((i) => i.itemId === params.item);
  const { fetchNextPage } = shop;
  useEffect(() => {
    if (!params.item || params.category) return;
    if (deepLinkedItemFound) {
      setPreview(params.item);
      router.setParams({ item: undefined });
    } else if (shop.hasNextPage && !shop.isFetching && !shop.error) {
      void fetchNextPage();
    }
  }, [
    params.item,
    params.category,
    deepLinkedItemFound,
    shop.hasNextPage,
    shop.isFetching,
    shop.error,
    fetchNextPage,
    router,
  ]);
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
      setMsg({
        kind: 'error',
        text:
          e instanceof ApiError && e.code === 'INSUFFICIENT_FUNDS' && i.currency
            ? `${names[i.currency]}不足`
            : errorText(e),
      });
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
      const rotationKey = ['shop', 'rotation', buyer] as const;
      qc.setQueryData<Rotation>(rotationKey, (old) => {
        if (!old?.items) return old;
        const granted = new Set(result.granted);
        const shown = old.items.filter((item) => granted.has(item.itemId)).map((item) => item.itemId);
        return {
          ...old,
          owned: [...new Set([...(old.owned ?? []), ...shown])],
          items: old.items.map((item) => (granted.has(item.itemId) ? { ...item, owned: true } : item)),
        };
      });
      void qc.invalidateQueries({ queryKey: rotationKey, exact: true });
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
      setMsg({
        kind: 'error',
        text:
          e instanceof ApiError && e.code === 'INSUFFICIENT_FUNDS' ? `${names[confirm.currency]}不足` : errorText(e),
      });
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

  const wallet = me?.wallet;
  const balance = confirm ? wallet?.[confirm.currency] : undefined;

  return (
    <Screen edges={[]} backdrop={<View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.floor]} />}>
      <View style={styles.wallet}>
        <View style={styles.walletHead}>
          <Text style={styles.walletHeading}>我的資產</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/store')}
            style={({ pressed }) => [styles.storeEntry, pressed && styles.pricePressed]}
          >
            <Text style={styles.storeLabel}>儲值與禮包</Text>
          </Pressable>
        </View>
        {wallet ? (
          <View style={styles.walletBalances}>
            {(['coins', 'gems'] as const).map((kind) => {
              const value = wallet[kind].toLocaleString('zh-TW');
              return (
                <View key={kind} style={styles.walletEntry} accessible accessibilityLabel={`${names[kind]} ${value}`}>
                  <ResourceIcon kind={kind} size={27} />
                  <View style={styles.walletText}>
                    <Text style={styles.walletLabel}>{names[kind]}</Text>
                    <Text style={styles.walletValue} numberOfLines={1} adjustsFontSizeToFit>
                      {value}
                    </Text>
                  </View>
                </View>
              );
            })}
          </View>
        ) : null}
      </View>
      {ads.length ? (
        <View style={styles.bento}>
          {ads.map(({ which, currency }) => (
            <View key={which} style={styles.tile}>
              <Text style={styles.kicker}>{names[currency]}獎勵</Text>
              <AdRewardButton liveops={liveops.data} which={which} onMessage={setMsg} dark />
            </View>
          ))}
        </View>
      ) : null}
      <TransientNotice notice={msg} />
      {shop.data && !open && <Banner kind="info" text="購買尚未開放，先逛逛；已擁有的造型可以照常裝備。" />}

      {!shop.isLoading && firstPage ? (
        <View style={styles.filterBar}>
          <View style={styles.currencyFilters} accessibilityLabel="商品貨幣">
            {([null, 'coins', 'gems'] as const).map((kind) => (
              <Pressable
                key={kind ?? 'all'}
                accessibilityRole="button"
                accessibilityState={{ selected: currencyFilter === kind }}
                onPress={() => setCurrencyFilter(kind)}
                style={[styles.currencyFilter, kind === currencyFilter && styles.selectedCurrency]}
              >
                <Text style={[styles.currencyLabel, kind === currencyFilter && styles.currencyLabelSelected]}>
                  {kind ? names[kind] : '全部'}
                </Text>
              </Pressable>
            ))}
          </View>
          <Pressable
            style={styles.categoryFilter}
            accessibilityRole="button"
            accessibilityLabel="選擇造型分類"
            onPress={() => choose(true)}
          >
            <Text style={styles.storeLabel}>{type ? (TYPES[type]?.label ?? type) : '全部分類'}</Text>
          </Pressable>
        </View>
      ) : null}
      <Sheet visible={choosing} title="造型分類" onClose={() => choose(false)}>
        {[null, ...types].map((t) => (
          <Button
            key={t ?? '*'}
            label={t ? (TYPES[t]?.label ?? t) : '全部分類'}
            kind={t === type ? 'primary' : 'quiet'}
            onPress={() => {
              setType(t);
              choose(false);
            }}
          />
        ))}
      </Sheet>
      {shelves.length > 0 || catalog.some((s) => s.key === 'event') ? <ShelfTitle>限時選品</ShelfTitle> : null}
      {shelves.map((shelf) => (
        <View key={shelf.key} style={{ gap: space.sm }}>
          <View style={styles.shelfHead}>
            <ShelfTitle>{shelf.title}</ShelfTitle>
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
                <View style={[styles.preview, i.type === 'avatar' && styles.avatarPreview]}>
                  <ShelfFallback type={i.type} />
                  {!isArtType(i.type) && <Text style={{ color: ink.soft }}>{TYPES[i.type]?.label ?? i.name}</Text>}
                  {isArtType(i.type) && (
                    <CosmeticImage
                      missing={
                        i.type === 'frame' ? undefined : <Text style={{ color: ink.soft, fontSize: 12 }}>尚無預覽</Text>
                      }
                      type={i.type}
                      assetId={i.assetId}
                      art={rotation.data?.art?.[i.itemId] ?? i.art}
                      cdn={rotation.data?.cdn ?? cdn}
                      fit={i.type === 'avatar' ? 'cover' : 'contain'}
                    />
                  )}
                </View>
                <Text style={styles.shelfItemName}>{i.name}</Text>
                <ShelfPrice state={priceState(i, rotation.data?.discounts?.[i.itemId], rotation.data?.owned)} />
              </Pressable>
            ))}
          </View>
        </View>
      ))}

      {catalog
        .filter((sec) => sec.key !== 'permanent')
        .map((sec) => (
          <View key={sec.key} style={{ gap: space.sm }}>
            <ShelfTitle>{sec.title}</ShelfTitle>
            <View style={styles.shelf}>
              {sec.items.map((i) => (
                <Pressable
                  key={i.itemId}
                  style={styles.featured}
                  accessibilityRole="button"
                  accessibilityLabel={`${i.name}${i.owned ? '，已擁有' : ''}`}
                  onPress={() => setPreview(i.itemId)}
                >
                  <View style={[styles.preview, i.type === 'avatar' && styles.avatarPreview]}>
                    <ShelfFallback type={i.type} />
                    {!isArtType(i.type) && <Text style={{ color: ink.soft }}>{TYPES[i.type]?.label ?? i.name}</Text>}
                    {isArtType(i.type) && (
                      <CosmeticImage
                        missing={
                          i.type === 'frame' ? undefined : (
                            <Text style={{ color: ink.soft, fontSize: 12 }}>尚無預覽</Text>
                          )
                        }
                        type={i.type}
                        assetId={i.assetId}
                        art={i.art ?? rotation.data?.art?.[i.itemId]}
                        cdn={i.art ? cdn : rotation.data?.cdn}
                        fit={i.type === 'avatar' ? 'cover' : 'contain'}
                      />
                    )}
                  </View>
                  <Text style={styles.shelfItemName}>{i.name}</Text>
                  {i.owned ? (
                    <Tag text="已擁有" tone="green" />
                  ) : i.price && i.currency ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                      <ResourceIcon kind={i.currency} size={16} />
                      <Text style={styles.shelfPrice}>
                        {i.price} {names[i.currency]}
                      </Text>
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
        <ShopStatus text="正在更新造型" loading />
      ) : shop.error && !firstPage ? (
        <ShopStatus text={errorText(shop.error)} onRetry={() => void shop.refetch()} />
      ) : (
        <>
          <ShelfTitle>常駐造型</ShelfTitle>
          {permanent.length === 0 && (
            <ShopStatus
              text={
                currencyFilter && shop.hasNextPage ? '這批常駐商品沒有符合的造型，可繼續載入。' : '這一格貨架還是空的。'
              }
            />
          )}
          <View style={styles.shelf}>
            {permanent.map((i) => {
              const t = TYPES[i.type];
              const r = RARITY[i.rarity];
              return (
                <View key={i.itemId} style={styles.item}>
                  <Pressable
                    style={[styles.preview, i.type === 'avatar' && styles.avatarPreview]}
                    accessibilityRole="button"
                    accessibilityLabel={`試穿${i.name}`}
                    onPress={() => setPreview(i.itemId)}
                  >
                    <ShelfFallback type={i.type} />
                    {!isArtType(i.type) && <Text style={{ color: ink.soft }}>{TYPES[i.type]?.label ?? i.name}</Text>}
                    {isArtType(i.type) && (
                      <CosmeticImage
                        missing={
                          i.type === 'frame' ? undefined : (
                            <Text style={{ color: ink.soft, fontSize: 12 }}>尚無預覽</Text>
                          )
                        }
                        type={i.type}
                        assetId={i.assetId}
                        art={i.art ?? rotation.data?.art?.[i.itemId]}
                        cdn={i.art ? cdn : rotation.data?.cdn}
                        fit={i.type === 'avatar' ? 'cover' : 'contain'}
                      />
                    )}
                  </Pressable>
                  <Text style={styles.shelfItemName}>{i.name}</Text>
                  <View style={{ flexDirection: 'row', gap: space.xs, flexWrap: 'wrap' }}>
                    <Text style={styles.itemMeta}>
                      {t?.label ?? i.type}
                      {r && i.type !== 'avatar' ? ` · ${r.label}` : ''}
                    </Text>
                    {i.owned && !i.isDefault ? <Text style={styles.ownedMeta}>已擁有</Text> : null}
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
                      label={`${i.price} ${names[i.currency]}`}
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
          {shop.isFetchNextPageError ? (
            <ShopStatus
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
                    cdn={previewCdn}
                    name={me?.nickname ?? '玩家'}
                    title={outfit.data?.title?.name}
                  />
                  {!hasNameplate(tapped, previewCdn) && <Text style={styles.itemName}>{me?.nickname}</Text>}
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
                  <Pop event={preview.itemId} style={{ top: '-6%' }}>
                    <CosmeticAvatar
                      size={88}
                      outfit={{
                        ...outfit.data,
                        cdn: previewCdn ?? outfit.data?.cdn,
                        ...(preview.assetId && {
                          [preview.type]: {
                            itemId: preview.itemId,
                            assetId: preview.assetId,
                            name: preview.name,
                            art: tapped ?? preview.art,
                          },
                        }),
                      }}
                      fallback={
                        <Image
                          source={AVATAR_DEFAULT}
                          style={{ width: 88, height: 88 }}
                          contentFit="contain"
                          accessible={false}
                        />
                      }
                    />
                  </Pop>
                </View>
              ) : preview.type === 'title' &&
                (preview.assetId || tapped) &&
                (pickArt('title', 'detail', tapped ?? preview.art, previewCdn) ||
                  bundledArt(preview.assetId, ['icon'])) ? (
                // ASSET-15: the title's own icon (detail size) with its name under it
                <View style={{ alignItems: 'center', gap: space.xs }}>
                  <View style={{ width: 96, height: 96 }}>
                    <CosmeticImage
                      type="title"
                      assetId={preview.assetId}
                      art={tapped ?? preview.art}
                      cdn={previewCdn}
                      use="detail"
                    />
                  </View>
                  <Text style={styles.itemName}>{preview.name}</Text>
                </View>
              ) : preview.type === 'profile_background' || preview.type === 'battle_background' ? (
                // combined try-on: the background behind the player's current avatar
                <View style={styles.scenePreview}>
                  <SceneBackdrop uri={previewUri(preview.type, tapped ?? preview.art, previewCdn)} scrim={0.15} />
                  <CosmeticAvatar
                    size={88}
                    outfit={outfit.data}
                    fallback={
                      <Image
                        source={AVATAR_DEFAULT}
                        style={{ width: 88, height: 88 }}
                        contentFit="contain"
                        accessible={false}
                      />
                    }
                  />
                  <Text style={styles.sceneName}>{me?.nickname ?? '玩家'}</Text>
                </View>
              ) : preview.type === 'answer_effect' || preview.type === 'victory_animation' ? (
                (() => {
                  const sp = spriteOf(
                    preview.type,
                    tapped ? { assetId: preview.assetId ?? '', name: preview.name, art: tapped } : undefined,
                    previewCdn,
                  );
                  return sp ? (
                    <View style={styles.motionPreview}>
                      <PlaySprite
                        key={`${sp.sheet}:${replay}`}
                        kind={preview.type === 'answer_effect' ? 'spark' : 'victory'}
                        size={160}
                        custom={sp}
                        holdStill
                      />
                      {!reduceMotion && (
                        <Button label="重播預覽" kind="quiet" compact onPress={() => setReplay((value) => value + 1)} />
                      )}
                    </View>
                  ) : tapped?.f.static ? (
                    <View style={styles.squarePreview}>
                      <CosmeticImage type={preview.type} assetId={preview.assetId} art={tapped} cdn={previewCdn} />
                    </View>
                  ) : (
                    <Body muted small>
                      目前沒有額外的預覽素材。
                    </Body>
                  );
                })()
              ) : preview.type === 'emote_pack' &&
                Object.keys(packStickers(tapped ? { assetId: '', name: '', art: tapped } : undefined, previewCdn))
                  .length ? (
                <View style={styles.stickerGrid}>
                  {Object.entries(packStickers({ assetId: '', name: '', art: tapped! }, previewCdn)).map(([id, st]) => (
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
                  uri={previewUri(preview.type, tapped ?? preview.art, previewCdn)}
                />
              ) : isArtType(preview.type) && previewUri(preview.type, tapped ?? preview.art, previewCdn) ? (
                <View style={styles.squarePreview}>
                  <CosmeticImage
                    type={preview.type}
                    assetId={preview.assetId}
                    art={tapped ?? preview.art}
                    cdn={previewCdn}
                    use="detail"
                  />
                </View>
              ) : (
                <Body muted small>
                  目前沒有額外的預覽素材。
                </Body>
              )}
            </View>
            {previewArt.isLoading ? (
              <Body muted small>
                正在載入完整試穿素材…
              </Body>
            ) : previewArt.isError ? (
              <Banner
                kind="info"
                text="完整素材暫時讀不到，先保留清單預覽。"
                action={{ label: '重試', onPress: () => void previewArt.refetch() }}
              />
            ) : null}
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
              <Button label="購買" busy={busy === preview.itemId} onPress={() => void quote(preview)} />
            ) : null}
          </>
        )}
      </Sheet>
      <Sheet visible={!!confirm} onClose={() => setConfirm(null)} title="確定要買？">
        {confirm && (
          <>
            <View style={styles.confirmItem}>
              {isArtType(confirm.type) && (
                <View style={styles.confirmArt}>
                  <CosmeticImage type={confirm.type} assetId={confirm.item.assetId} art={confirm.item.art} cdn={cdn} />
                </View>
              )}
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

function ShopStatus({ text, loading, onRetry }: { text: string; loading?: boolean; onRetry?: () => void }) {
  const styles = useStyles();
  return (
    <View style={styles.status} accessibilityLiveRegion="polite">
      {loading && <ActivityIndicator color="#E6C991" />}
      <Text style={styles.statusCopy}>{text}</Text>
      {onRetry && (
        <Pressable accessibilityRole="button" style={styles.storeEntry} onPress={onRetry}>
          <Text style={styles.storeLabel}>重新讀取</Text>
        </Pressable>
      )}
    </View>
  );
}

/** A price tag on the shelf: the resource icon and the number, printed on a small buzzer plate. */
function ShelfTitle({ children }: { children: ReactNode }) {
  const styles = useStyles();
  return (
    <Text accessibilityRole="header" style={styles.shelfTitle}>
      {children}
    </Text>
  );
}

function ShelfFallback({ type }: { type: string }) {
  const styles = useStyles();
  if (type === 'frame') {
    // A frame is intentionally transparent in the middle. Give it a neutral subject to frame.
    return <Image source={AVATAR_DEFAULT} style={styles.fitAvatar} contentFit="contain" accessible={false} />;
  }
  return null;
}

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
      <Text style={styles.shelfPrice}>{label}</Text>
    </Pressable>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    floor: { backgroundColor: ink.shell },
    status: {
      alignItems: 'center',
      justifyContent: 'center',
      flexWrap: 'wrap',
      flexDirection: 'row',
      gap: 6,
      padding: 12,
      backgroundColor: ink.panel,
      borderRadius: 8,
    },
    statusCopy: { color: '#E7EEF9', fontSize: font.small, textAlign: 'center', flexShrink: 1 },
    shelfTitle: { fontFamily: DISPLAY_FONT, color: ink.gold, fontSize: 21, flexShrink: 1 },
    filterBar: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'stretch' },
    currencyFilters: {
      flex: 1,
      minWidth: 170,
      flexDirection: 'row',
      alignItems: 'stretch',
      gap: 3,
      backgroundColor: ink.panel,
      padding: 3,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: '#435771',
    },
    currencyFilter: {
      flex: 1,
      minHeight: 44,
      padding: 3,
      borderRadius: 6,
      alignItems: 'center',
      justifyContent: 'center',
    },
    categoryFilter: {
      minHeight: 48,
      justifyContent: 'center',
      paddingHorizontal: 10,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: '#435771',
      backgroundColor: ink.panel,
    },
    selectedCurrency: { backgroundColor: '#E6C991' },
    currencyLabel: { color: '#FFF5E1', fontWeight: '800', fontSize: 13, textAlign: 'center' },
    currencyLabelSelected: { color: '#1A2941' },
    fitAvatar: { width: '52%', height: '66%', maxWidth: 75, borderRadius: 50 },
    shelfItemName: { color: ink.ink, fontSize: 16, fontWeight: '800' },
    shelfPrice: { color: ink.ink, fontSize: 15, fontWeight: '800', flexShrink: 1, textAlign: 'center' },
    wallet: {
      gap: 7,
      paddingHorizontal: 11,
      paddingVertical: 6,
      backgroundColor: ink.panel,
      borderWidth: 1,
      borderColor: '#435771',
      borderRadius: radius.md,
    },
    walletHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 4,
    },
    walletHeading: { color: '#FFF5E1', fontSize: font.body, fontWeight: '800' },
    walletBalances: { flexDirection: 'row', flexWrap: 'wrap', gap: 5, paddingBottom: 3 },
    walletEntry: {
      flex: 1,
      minWidth: 107,
      minHeight: 51,
      alignItems: 'center',
      flexDirection: 'row',
      gap: 5,
      padding: 6,
      borderRadius: 6,
      backgroundColor: ink.panelInset,
    },
    walletText: { flex: 1, gap: 2 },
    walletLabel: { color: '#C8D4E5', fontSize: font.small, fontWeight: '700' },
    walletValue: { color: '#FFF5E1', fontSize: font.title, fontFamily: DISPLAY_FONT, fontVariant: ['tabular-nums'] },
    motionPreview: { alignItems: 'center', gap: space.xs },
    bento: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    tile: { flex: 1, minWidth: 136, gap: space.sm, borderRadius: radius.lg },
    kicker: { color: ink.ink, fontSize: font.caption, fontWeight: '700', letterSpacing: 1 },
    storeEntry: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
    storeLabel: { color: '#F1D7A4', fontSize: font.small, fontWeight: '800', textAlign: 'center' },
    signNote: { color: ink.soft, fontSize: font.small, lineHeight: font.small * 1.5 },
    shelf: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    item: {
      width: '48%',
      flexGrow: 1,
      flexBasis: '47%',
      maxWidth: '49%',
      minHeight: 220,
      backgroundColor: ink.panel,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: ink.seam,
      padding: space.sm + 2,
      gap: space.xs + 2,
    },
    tryOn: { minHeight: 123, justifyContent: 'center', alignItems: 'center', gap: 4 },
    preview: {
      aspectRatio: 1.2,
      minWidth: 0,
      width: '100%',
      borderRadius: radius.md,
      backgroundColor: ink.panelInset,
      overflow: 'hidden',
      alignItems: 'center',
      justifyContent: 'center',
    },
    avatarPreview: {
      aspectRatio: 1,
      width: '78%',
      alignSelf: 'center',
      borderRadius: radius.pill,
      backgroundColor: 'transparent',
    },
    itemMeta: { color: '#C8D4E5', fontSize: font.caption, fontWeight: '700' },
    ownedMeta: { color: '#A8D5BE', fontSize: font.caption, fontWeight: '800' },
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
    strike: { color: ink.soft, fontSize: font.small, textDecorationLine: 'line-through' },
    notForSale: { color: ink.soft, fontSize: font.small, textAlign: 'center', paddingVertical: space.sm },
    price: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: space.xs,
      paddingHorizontal: 6,
      paddingVertical: 6,
      flexWrap: 'wrap',
      minHeight: 44,
      borderRadius: radius.md,
      backgroundColor: ink.panel,
      borderWidth: 1,
      borderColor: '#917B55',
    },
    pricePressed: { opacity: 0.8 },
    confirmArt: { width: 64, height: 64, backgroundColor: ink.panel, borderRadius: 7 },
    confirmItem: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    shelfHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: space.sm },
    featured: {
      width: '48%',
      flexGrow: 1,
      maxWidth: '49%',
      padding: space.sm,
      gap: space.xs,
      alignItems: 'center',
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: ink.seam,
      backgroundColor: ink.panel,
    },
  }),
);

/** The price corner of a rotation tile: 已擁有, a real discount with the old price struck through, or the price. */
function ShelfPrice({ state }: { state: ReturnType<typeof priceState> }) {
  const styles = useStyles();
  const names = useDisplay((x) => x.display.resources.displayNames);
  if (state.kind === 'owned') return <Tag text="已擁有" tone="green" />;
  if (state.kind !== 'price') return null;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
      <ResourceIcon kind={state.currency} size={16} />
      <Text style={styles.shelfPrice}>
        {state.price} {names[state.currency]}
      </Text>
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
